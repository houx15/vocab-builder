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
	out.Time, err = s.durations(ctx, st.ID)
	if err != nil {
		return nil, err
	}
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
	board, err := s.taskOverview(ctx, taskFilter{teacher: mustTeacher(ctx), student: &st.ID})
	if err != nil {
		return nil, err
	}
	out.Tasks = board.Tasks
	for _, c := range out.Tasks {
		if c.Done > 0 && c.CancelledAt == nil && c.Pupils != nil {
			for _, p := range *c.Pupils {
				if p.CompletedAt != nil {
					m := day(p.CompletedAt.In(china).Format(time.DateOnly))
					m.Completed = append(m.Completed, c.Id)
				}
			}
		}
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
	end := s.now()
	if x.CompletedAt != nil {
		end = *x.CompletedAt
	}
	if t.CancelledAt != nil && !t.CancelledAt.After(end) {
		end = t.CancelledAt.Add(-time.Microsecond)
	}
	marked := true
	for _, m := range r.Items {
		if m.Module == "read" && m.CompletedAt != nil {
			x.ReadUnits++
		}
		if m.Module == "dictate" {
			marked = marked && m.Marked
			for _, w := range m.Stats.Words {
				x.DictationTotal += w.Attempts
				x.DictationCorrect += w.Attempts - w.Errors
			}
		}
	}
	if marked && x.DictationTotal > 0 {
		a := 100 * float64(x.DictationCorrect) / float64(x.DictationTotal)
		x.DictationAccuracy = &a
	}
	if err := s.pool.QueryRow(ctx, `SELECT floor(sum(extract(epoch from end_at-start_at)))::int FROM study_intervals i JOIN learning_tasks t ON t.id=i.task_id WHERE t.timed AND i.task_id=$1 AND i.student_id=$2`, t.Id, r.StudentId).Scan(&x.Seconds); err != nil {
		return err
	}
	words := map[lexeme]string{}
	rows, err := s.pool.Query(ctx, `SELECT DISTINCT unit_id,unnest(word_ids) FROM task_modules WHERE task_id=$1
 UNION SELECT w->>'unitId',w->>'wordId' FROM task_papers p JOIN dictations d ON p.dictation_id=d.id
 CROSS JOIN LATERAL jsonb_array_elements(d.words) w WHERE p.task_id=$1 AND p.student_id=$2 AND p.unit_id=w->>'unitId' ORDER BY 1,2`, t.Id, r.StudentId)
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
			if w, ok := u.Word(id); ok {
				words[lexeme{spelling.Normalize(w.Text), w.Zh}] = w.Text
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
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
		if text, ok := words[k]; ok {
			x.NewWords = append(x.NewWords, api.ReportWord{Text: text, Meaning: k.meaning})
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
			if w, ok := u.Word(id); ok {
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
