package httpapi

import (
	"context"
	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/spelling"
	"sort"
	"time"
)

func finishedAt(r api.TaskRecipient) *time.Time {
	var last *time.Time
	for _, m := range r.Items {
		if m.CompletedAt == nil {
			return nil
		}
		if last == nil || m.CompletedAt.After(*last) {
			last = m.CompletedAt
		}
	}
	return last
}

func (s *Server) StudentOverview(ctx context.Context, req api.StudentOverviewRequestObject) (api.StudentOverviewResponseObject, error) {
	st, err := s.ownStudent(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	records, err := s.studentBank(ctx, st, "")
	if err != nil {
		return nil, err
	}
	out := api.StudentOverview200JSONResponse{Words: bankSummary(records), Calendar: []api.CalendarMark{}}
	weak := []api.BankWord{}
	for _, record := range records {
		if record.Status == "tricky" {
			weak = append(weak, record.BankWord)
		}
	}
	sort.Slice(weak, func(i, j int) bool {
		if weak[i].WrongCount != weak[j].WrongCount {
			return weak[i].WrongCount > weak[j].WrongCount
		}
		return weak[i].WordId < weak[j].WordId
	})
	out.WeakWords = &weak
	out.SproutKind, out.SproutStage, err = s.teacherSprout(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	out.Time, err = s.durations(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	self, err := s.selfReadings(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	out.SelfReadings = &self
	marks := map[string]*api.CalendarMark{}
	day := func(d string) *api.CalendarMark {
		if marks[d] == nil {
			marks[d] = &api.CalendarMark{Day: d, Completed: []uuid.UUID{}}
		}
		return marks[d]
	}
	rows, err := s.pool.Query(ctx, learningCalendar+`student_id=$1) SELECT to_char(d,'YYYY-MM-DD') FROM days`, st.ID, s.now())
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var date string
		if err := rows.Scan(&date); err != nil {
			rows.Close()
			return nil, err
		}
		day(date).Learned = true
		out.DaysLearned++
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	view := api.ListTasksParamsView("history")
	limit := 100
	q := api.ListTasksParams{View: &view, StudentId: &st.ID, Limit: &limit}
	out.Tasks = []api.TaskCard{}
	for {
		board, err := s.desk(ctx, q)
		if err != nil {
			return nil, err
		}
		for _, c := range board.Tasks {
			for _, p := range *c.Pupils {
				if p.StudentId != st.ID {
					continue
				}
				c.Own = &p
				if c.CancelledAt == nil && p.CompletedAt != nil {
					m := day(p.CompletedAt.In(china).Format(time.DateOnly))
					m.Completed = append(m.Completed, c.Id)
				}
			}
			out.Tasks = append(out.Tasks, c)
		}
		if board.NextCursor == nil {
			break
		}
		q.Cursor = board.NextCursor
	}
	for _, m := range marks {
		out.Calendar = append(out.Calendar, *m)
	}
	sort.Slice(out.Calendar, func(i, j int) bool { return out.Calendar[i].Day < out.Calendar[j].Day })
	return out, nil
}

// The report window is receipt through completion (or now), including late
// work by event time. A later proof never moves the original leaf date.
func (s *Server) personalSummary(ctx context.Context, t *api.LearningTask) error {
	r := &t.Recipients[0]
	x := &api.PersonalSummary{NewWords: []api.ReportWord{}, CompletedAt: finishedAt(*r)}
	r.Summary = x
	var sproutErr error
	x.SproutKind, x.SproutStage, sproutErr = s.teacherSprout(ctx, r.StudentId)
	if sproutErr != nil {
		return sproutErr
	}
	end := s.now()
	if x.CompletedAt != nil {
		end = *x.CompletedAt
	}
	if t.CancelledAt != nil && !t.CancelledAt.After(end) {
		end = t.CancelledAt.Add(-time.Microsecond)
	}
	for _, m := range r.Items {
		if m.Module == "read" && m.CompletedAt != nil {
			x.ReadUnits++
		}
		if m.Module == "dictate" {
			for _, w := range m.Stats.Words {
				x.DictationTotal += w.Attempts
				x.DictationCorrect += w.Attempts - w.Errors
			}
		}
	}
	if x.DictationTotal > 0 {
		a := 100 * float64(x.DictationCorrect) / float64(x.DictationTotal)
		x.DictationAccuracy = &a
	}
	if err := s.taskActivity(ctx, t, r); err != nil {
		return err
	}
	words := map[lexeme]string{}
	rows, err := s.pool.Query(ctx, reportWordsSQL+`
 UNION SELECT unit_id,unnest(word_ids) FROM task_modules WHERE task_id=$1 AND module<>'learn'
 UNION SELECT w->>'unitId',w->>'wordId' FROM task_papers p JOIN dictations d ON p.dictation_id=d.id
 CROSS JOIN LATERAL jsonb_array_elements(d.words) w WHERE p.task_id=$1 AND p.student_id=$2 AND p.unit_id=w->>'unitId' ORDER BY 1,2`, t.Id, r.StudentId, s.content.RevisedUnits())
	if err != nil {
		return err
	}
	for rows.Next() {
		var unit, id string
		if err := rows.Scan(&unit, &id); err != nil {
			rows.Close()
			return err
		}
		if u, ok := s.content.Unit(unit); ok {
			if w, ok := u.HistoryWord(id); ok {
				words[lexeme{spelling.Normalize(w.Text), w.Zh}] = w.Text
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	st, err := s.ownStudent(ctx, r.StudentId)
	if err != nil {
		return err
	}
	records, err := s.studentBank(ctx, st, "")
	if err != nil {
		return err
	}
	if err := s.taskWords(ctx, t, r, records, end); err != nil {
		return err
	}
	mastered := map[lexeme]api.ReportWord{}
	weak := []api.ReportWord{}
	for _, record := range records {
		k := lexeme{spelling.Normalize(record.Text), record.Zh}
		text, ok := words[k]
		if !ok {
			continue
		}
		switch record.Status {
		case "tricky":
			weak = append(weak, api.ReportWord{Text: text, Meaning: k.meaning})
		case "mastered":
			leaf := lexeme{k.spelling, s.content.LeafMeaning(record.WordId, k.meaning)}
			mastered[leaf] = api.ReportWord{Text: text, Meaning: k.meaning}
		}
	}
	sort.Slice(weak, func(i, j int) bool {
		if weak[i].Text == weak[j].Text {
			return weak[i].Meaning < weak[j].Meaning
		}
		return weak[i].Text < weak[j].Text
	})
	x.WeakWords = &weak
	rows, err = s.pool.Query(ctx, `SELECT spelling,meaning FROM leaf_awards WHERE student_id=$1 AND proven_at BETWEEN $2 AND $3 ORDER BY proven_at,spelling,meaning`, r.StudentId, r.AssignedAt, end)
	if err != nil {
		return err
	}
	for rows.Next() {
		var k lexeme
		if err := rows.Scan(&k.spelling, &k.meaning); err != nil {
			rows.Close()
			return err
		}
		if word, ok := mastered[k]; ok {
			x.NewWords = append(x.NewWords, word)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows, err = s.pool.Query(ctx, `SELECT DISTINCT unit_id,word_id FROM attempts WHERE student_id=$1 AND context='review' AND word_id IS NOT NULL AND activity NOT IN ('S1_view','T2_view','FLASHCARD_self') AND client_ts BETWEEN $2 AND $3`, r.StudentId, r.AssignedAt, end)
	if err != nil {
		return err
	}
	defer rows.Close()
	seen := map[lexeme]bool{}
	for rows.Next() {
		var unit, id string
		if err := rows.Scan(&unit, &id); err != nil {
			return err
		}
		if u, ok := s.content.Unit(unit); ok {
			if w, ok := u.HistoryWord(id); ok {
				k := lexeme{spelling.Normalize(w.Text), w.Zh}
				if _, ok := words[k]; ok {
					seen[k] = true
				}
			}
		}
	}
	x.Reviewed = len(seen)
	return rows.Err()
}

func (s *Server) teacherSprout(ctx context.Context, id uuid.UUID) (*string, *int, error) {
	var kind *string
	var leaves int
	err := s.pool.QueryRow(ctx, `SELECT (SELECT kind FROM student_sprouts WHERE student_id=$1),count(*) FROM leaf_awards WHERE student_id=$1`, id).Scan(&kind, &leaves)
	if kind == nil || err != nil {
		return nil, nil, err
	}
	stage := sproutStage(leaves)
	return kind, &stage, nil
}

func (s *Server) selfReadings(ctx context.Context, id uuid.UUID) ([]api.SelfReading, error) {
	rows, err := s.pool.Query(ctx, dailyStudy+`, played AS (
 SELECT day,unit_id,count(*) heard,max(total) total,count(voice_ms) aloud,count(declared_at) FILTER(WHERE voice_ms IS NULL) manual
 FROM self_sentence_plays WHERE student_id=$1 GROUP BY day,unit_id)
 SELECT to_char(day,'YYYY-MM-DD'),unit_id,heard,total,aloud,manual,
 d.seconds FROM played p LEFT JOIN (SELECT * FROM daily WHERE task_id IS NULL AND part='read') d USING(day,unit_id) ORDER BY day DESC,unit_id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []api.SelfReading{}
	for rows.Next() {
		var v api.SelfReading
		if err = rows.Scan(&v.Day, &v.UnitId, &v.Heard, &v.Total, &v.Aloud, &v.Manual, &v.Seconds); err != nil {
			return nil, err
		}
		result = append(result, v)
	}
	return result, rows.Err()
}
