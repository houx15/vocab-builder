package httpapi

import (
	"context"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
)

// The overview never loads handwriting, answer text, leaf history or detailed
// reports. Keep event IDs only while de-duplicating overlapping assignments.
var overviewSQL = selectedTasks + overviewBody
var pagedOverviewSQL = taskSelection("AND t.id=ANY($10::uuid[])") + overviewBody

const overviewBody = `
SELECT b.id,b.group_id,b.group_name,b.assigned_at,b.due_at,b.cancelled_at,b.rank_enabled,b.weak_word_count,
 b.student_id,b.display_name,b.unit_id,b.module,b.legacy,cardinality(b.word_ids),
 CASE WHEN b.legacy AND (b.until IS NULL OR up.completed_at<b.until) THEN up.completed_at ELSE rr.at END,
 ` + partialEvidence + `,a.ids,a.words,a.correct,a.finished,p.total,p.submitted,p.finished,p.pending,p.answers
FROM selected b
LEFT JOIN unit_progress up ON b.legacy AND up.student_id=b.student_id AND up.unit_id=b.unit_id
LEFT JOIN LATERAL (
 SELECT min(occurred_at) AS at FROM reading_receipts
 WHERE b.module='read' AND student_id=b.student_id AND unit_id=b.unit_id
 AND occurred_at>=b.received AND (b.until IS NULL OR occurred_at<b.until)
) rr ON true
LEFT JOIN LATERAL (
 SELECT array_agg(id) ids,array_agg(word_id) words,array_agg(correct) correct,max(client_ts) finished
 FROM (` + firstAnswers + `) first_answers
) a ON true
LEFT JOIN LATERAL (
 SELECT count(*) total,count(d.submitted_at) submitted,max(d.submitted_at) finished,
 array_agg(d.id) FILTER(WHERE d.submitted_at IS NOT NULL AND d.published_at IS NULL) pending,
 jsonb_agg(d.answers) FILTER(WHERE d.answers IS NOT NULL) answers
` + creditedPapers + `) p ON true
ORDER BY b.assigned_at DESC,b.id,b.student_id,b.ordinal`

func (s *Server) taskOverview(ctx context.Context, f taskFilter) (api.TaskOverview, error) {
	out := api.TaskOverview{RankThreshold: rankThreshold, Timezone: s.mp.Location.String(), Tasks: []api.TaskCard{}, WeakWords: []api.TaskWeakWord{}, CheckedIn: []uuid.UUID{}, Inactive: []api.InactiveStudent{}}
	from, to, err := s.taskDates(f)
	if err != nil {
		return out, err
	}
	query := overviewSQL
	args := []any{f.teacher, nil, f.student, from, to, f.active, s.now(), false, f.group}
	if f.ids != nil {
		query = pagedOverviewSQL
		args = append(args, f.ids)
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var card *api.TaskCard
	var pupil api.TaskAttention
	var progress api.DeskPupil
	wrongWords := make(map[[2]string]struct{})
	var complete, onTime bool
	var attempts, errors, pupilAttempts int
	board := newTotals()

	finishPupil := func() {
		if pupil.StudentId == uuid.Nil {
			return
		}
		if pupilAttempts > 0 {
			v := 100 * float32(pupilAttempts-pupil.Errors) / float32(pupilAttempts)
			progress.Accuracy = &v
		}
		pupilAttempts = 0
		pupil.WrongWordCount = len(wrongWords)
		clear(wrongWords)
		if !complete {
			progress.CompletedAt = nil
		}
		if card.Pupils != nil {
			started := !pupil.NotStarted
			progress.Started = &started
			*card.Pupils = append(*card.Pupils, progress)
		}
		card.Total++
		switch {
		case complete:
			card.Done++
			if onTime {
				card.OnTime++
			}
		case pupil.NotStarted:
			card.NotStarted++
		default:
			card.InProgress++
		}
		if !complete || pupil.Errors > 0 || pupil.PendingMark > 0 {
			card.Attention = append(card.Attention, pupil)
		}
	}
	finishTask := func() {
		if card == nil {
			return
		}
		if attempts > 0 {
			v := 100 * float64(attempts-errors) / float64(attempts)
			card.Accuracy = &v
		}
		sort.SliceStable(card.Attention, func(i, j int) bool {
			a, b := card.Attention[i], card.Attention[j]
			if a.NotStarted != b.NotStarted {
				return a.NotStarted
			}
			if a.Errors != b.Errors {
				return a.Errors > b.Errors
			}
			return a.PendingMark > b.PendingMark
		})
		card.Attention = card.Attention[:min(3, len(card.Attention))]
	}
	for rows.Next() {
		var c api.TaskCard
		var who api.TaskAttention
		var unit, module string
		var legacy bool
		var heard int
		var active bool
		var size, total, submitted int
		var prior, learned, handed *time.Time
		var ids, waiting []uuid.UUID
		var words []string
		var correct []bool
		var papers [][]answerEvent
		err = rows.Scan(&c.Id, &c.GroupId, &c.GroupName, &c.AssignedAt, &c.DueAt, &c.CancelledAt, &c.RankEnabled, &c.WeakWordCount,
			&who.StudentId, &who.Nickname, &unit, &module, &legacy, &size, &prior, &heard, nil, &active, &ids, &words, &correct, &learned, &total, &submitted, &handed, &waiting, &papers)
		if err != nil {
			return out, err
		}
		if card == nil || card.Id != c.Id {
			finishPupil()
			finishTask()
			c.Attention = []api.TaskAttention{}
			if f.ids != nil || f.student != nil {
				c.Pupils = &[]api.DeskPupil{}
			}
			out.Tasks = append(out.Tasks, c)
			card = &out.Tasks[len(out.Tasks)-1]
			attempts, errors = 0, 0
			pupil = api.TaskAttention{}
		}
		if pupil.StudentId != who.StudentId {
			finishPupil()
			pupil = who
			progress = api.DeskPupil{StudentId: who.StudentId, Name: who.Nickname}
			pupil.NotStarted = true
			complete, onTime = true, true
		}
		if card.Total == 0 {
			n := len(card.Units)
			if n == 0 || card.Units[n-1].UnitId != unit {
				card.Units = append(card.Units, api.TaskUnitInput{UnitId: unit})
				n++
			}
			u := &card.Units[n-1]
			u.Modules = append(u.Modules, api.TaskUnitInputModules(module))
		}
		finished := prior
		if !legacy && module == "learn" && size > 0 && len(ids) == 2*size {
			finished = learned
		}
		if module == "dictate" && total > 0 && submitted == total {
			finished = handed
		}
		progress.Total++
		if finished != nil {
			progress.Done++
			if progress.CompletedAt == nil || finished.After(*progress.CompletedAt) {
				progress.CompletedAt = finished
			}
		}
		if finished == nil {
			complete = false
		} else if card.DueAt != nil && !finished.Before(*card.DueAt) {
			onTime = false
		}
		if moduleStarted(finished, submitted, len(ids), heard, active) {
			pupil.NotStarted = false
		}
		pupil.PendingMark += len(waiting)
		card.PendingMark += len(waiting)

		add := func(e answerEvent) {
			attempts++
			pupilAttempts++
			if !e.Correct {
				errors++
				pupil.Errors++
				source := unit
				if e.Unit != "" {
					source = e.Unit
				}
				wrongWords[[2]string{source, e.Word}] = struct{}{}
			}
			board.add(s, unit, pupil.StudentId, e)
		}
		for i, id := range ids {
			add(answerEvent{ID: id.String(), Word: words[i], Correct: correct[i]})
		}
		for _, paper := range papers {
			for _, e := range paper {
				add(e)
			}
		}
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	finishPupil()
	finishTask()
	// The global inbox is independent of the selected task period and class.
	if err := s.pool.QueryRow(ctx, "SELECT count(*)"+teacherPapers+" AND d.published_at IS NULL", f.teacher).Scan(&out.PendingMark); err != nil {
		return out, err
	}
	for _, w := range board.summary().WrongWords {
		out.WeakWords = append(out.WeakWords, api.TaskWeakWord{UnitId: w.UnitId, WordId: w.WordId, Word: w.Word, Meaning: w.Meaning, Attempts: w.Attempts, Errors: w.Errors})
		if len(out.WeakWords) == 10 {
			break
		}
	}
	return out, nil
}
