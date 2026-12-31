package httpapi

import (
	"context"
	"math"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Only direct task activity is evidence of listening. A completion receipt
// (including self-study credit) says nothing about individual audio turns.
func (s *Server) taskActivity(ctx context.Context, t *api.LearningTask, r *api.TaskRecipient) error {
	x := r.Summary
	rows, err := s.pool.Query(ctx, `WITH pages AS (
 SELECT unit_id,page_number,count(*) heard,max(total) total,count(voice_ms) aloud,count(declared_at) FILTER(WHERE voice_ms IS NULL) manual
 FROM task_sentence_plays WHERE task_id=$1 AND student_id=$2 GROUP BY 1,2)
 SELECT unit_id,sum(heard),max(total),sum(aloud),sum(manual),coalesce(jsonb_agg(jsonb_build_object('number',page_number,'heard',heard)
 ORDER BY page_number) FILTER (WHERE page_number IS NOT NULL),'[]'::jsonb)
 FROM pages GROUP BY unit_id ORDER BY unit_id`, t.Id, r.StudentId)
	if err != nil {
		return err
	}
	defer rows.Close()
	var readings []api.TaskReading
	for rows.Next() {
		var a api.TaskReading
		if err := rows.Scan(&a.UnitId, &a.Heard, &a.Total, &a.Aloud, &a.Manual, &a.Pages); err != nil {
			return err
		}
		readings = append(readings, a)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(readings) > 0 {
		x.Readings = &readings
	}

	// Learn and dictate can still receive completion credit via self-study.
	// Match each such interval at most once. Reading time requires a direct task.
	rows, err = s.pool.Query(ctx, `WITH slices AS (
 SELECT i.part,CASE WHEN i.part='dictate' THEN
 (SELECT min(p.unit_id) FROM task_papers p WHERE p.task_id=i.task_id AND p.student_id=i.student_id AND p.dictation_id::text=i.unit_id HAVING count(*)=1)
 ELSE i.unit_id END AS unit_id, i.end_at-i.start_at AS elapsed
 FROM study_intervals i WHERE i.task_id=$1 AND i.student_id=$2
 UNION ALL
 SELECT i.part,m.unit_id,least(i.end_at,m.done)-greatest(i.start_at,$3::timestamptz)
 FROM study_intervals i JOIN learning_tasks t ON t.id=$1 AND t.timed
 CROSS JOIN LATERAL (
 SELECT v->>'unitId' AS unit_id,(v->>'completedAt')::timestamptz AS done
 FROM jsonb_array_elements($4::jsonb) v
 WHERE v->>'module'=i.part AND (v->>'completedAt')::timestamptz>i.start_at
 AND ((i.part='learn' AND v->>'unitId'=i.unit_id) OR (i.part='dictate' AND (v->'dictationIds') ? i.unit_id))
 ORDER BY 2,1 LIMIT 1) m
 WHERE i.student_id=$2 AND i.task_id IS NULL AND i.end_at>$3 AND i.part IN ('learn','dictate'))
 SELECT part,unit_id,sum(extract(epoch from elapsed))::float8 FROM slices
 WHERE elapsed>interval '0' GROUP BY 1,2 ORDER BY 1,2`, t.Id, r.StudentId, r.AssignedAt, r.Items)
	if err != nil {
		return err
	}
	defer rows.Close()
	var activity []api.TaskActivity
	var total int
	for rows.Next() {
		var a api.TaskActivity
		var duration float64
		if err := rows.Scan(&a.Part, &a.UnitId, &duration); err != nil {
			return err
		}
		// An unrelated part must never change the seconds already displayed.
		a.Seconds = int(math.Round(duration))
		total += a.Seconds
		if a.Seconds == 0 {
			continue
		}
		activity = append(activity, a)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(activity) > 0 {
		sec := total
		x.Seconds = &sec
		x.Activity = &activity
	}

	// Include submitted redos, never a different pupil's or a practice paper.
	var ids []uuid.UUID
	err = s.pool.QueryRow(ctx, `WITH RECURSIVE papers AS (
 SELECT d.id,d.created_at FROM task_papers p JOIN dictations d ON d.id=p.dictation_id
 WHERE p.task_id=$1 AND p.student_id=$2 AND d.student_id=$2 AND d.teacher_id=$3 AND d.submitted_at IS NOT NULL
 UNION SELECT d.id,d.created_at FROM dictations d JOIN papers p ON p.id=d.redo_of
 WHERE d.student_id=$2 AND d.teacher_id=$3 AND d.submitted_at IS NOT NULL)
 SELECT array_agg(id ORDER BY created_at,id) FROM papers`, t.Id, r.StudentId, mustTeacher(ctx)).Scan(&ids)
	if err != nil {
		return err
	}
	if len(ids) > 0 {
		x.PaperIds = &ids
	}
	return nil
}

// Keep all scored practice attempts for the assigned learn words. The task
// accuracy itself still uses the original first-answer scoring rules.
func (s *Server) taskWords(ctx context.Context, t *api.LearningTask, r *api.TaskRecipient, records []*bankRecord, end time.Time) error {
	rows, err := s.pool.Query(ctx, `SELECT m.unit_id,w.id,count(*) FILTER(WHERE a.correct),count(*) FILTER(WHERE NOT a.correct)
 FROM task_modules m CROSS JOIN LATERAL unnest(m.word_ids) w(id)
 LEFT JOIN attempts a ON a.student_id=$2 AND a.unit_id=m.unit_id AND a.word_id=w.id
 AND a.client_ts>=$3 AND a.client_ts<= $4
 AND a.context IN ('learn','unit_quiz','group_quiz','relearn') AND a.activity NOT IN ('S1_view','T2_view','FLASHCARD_self')
 WHERE m.task_id=$1 AND m.module='learn' GROUP BY 1,2 ORDER BY 1,2`, t.Id, r.StudentId, r.AssignedAt, end)
	if err != nil {
		return err
	}
	defer rows.Close()
	states := map[lexeme]string{}
	for _, record := range records {
		states[lexeme{spelling.Normalize(record.Text), record.Zh}] = string(record.Status)
	}
	words := map[lexeme]*api.TaskWordDetail{}
	for rows.Next() {
		var unit, id string
		var right, wrong int
		if err := rows.Scan(&unit, &id, &right, &wrong); err != nil {
			return err
		}
		u, ok := s.content.Unit(unit)
		if !ok || (right+wrong == 0 && !u.HasWord(id)) {
			continue
		}
		w, ok := u.HistoryWord(id)
		if !ok {
			continue
		}
		k := lexeme{spelling.Normalize(w.Text), w.Zh}
		if words[k] == nil {
			status := states[k]
			if status == "" {
				status = "not_started"
			}
			words[k] = &api.TaskWordDetail{Text: w.Text, Meaning: w.Zh, Status: status}
		}
		words[k].Correct += right
		words[k].Wrong += wrong
	}
	if err := rows.Err(); err != nil {
		return err
	}
	details := make([]api.TaskWordDetail, 0, len(words))
	for _, w := range words {
		details = append(details, *w)
	}
	sort.Slice(details, func(i, j int) bool {
		a, b := details[i], details[j]
		if a.Wrong != b.Wrong {
			return a.Wrong > b.Wrong
		}
		if a.Text != b.Text {
			return a.Text < b.Text
		}
		return a.Meaning < b.Meaning
	})
	r.Summary.WordDetails = &details
	return nil
}
