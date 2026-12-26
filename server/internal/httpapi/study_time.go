package httpapi

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/jackc/pgx/v5"
)

// The student lock makes subtraction atomic even across devices. Keep only
// previously uncovered wall time. Retries cannot move time between tasks.
func (s *Server) RecordStudyTime(ctx context.Context, req api.RecordStudyTimeRequestObject) (api.RecordStudyTimeResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	b := req.Body
	now := s.now()
	if !b.Start.Before(b.End) || b.End.Sub(b.Start) > 20*time.Second || b.End.After(now.Add(time.Minute)) {
		return nil, errBadRequest("学习时间无效。")
	}
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT id FROM students WHERE id=$1 FOR UPDATE", st.ID); err != nil {
			return err
		}
		if b.TaskId != nil {
			var assigned time.Time
			var cancelled *time.Time
			var timed bool
			err := tx.QueryRow(ctx, `SELECT r.assigned_at,t.cancelled_at,t.timed FROM task_recipients r JOIN learning_tasks t ON r.task_id=t.id
 WHERE t.id=$1 AND r.student_id=$2 AND t.teacher_id=$3 AND ((t.weak_word_count IS NOT NULL AND $4='dictate') OR EXISTS(SELECT 1 FROM task_modules WHERE task_id=t.id AND module=$4))`, b.TaskId, st.ID, st.TeacherID, b.Part).Scan(&assigned, &cancelled, &timed)
			if err != nil {
				return notFoundIfNoRows(err, "任务")
			}
			if !timed {
				return nil
			}
			if b.Start.Before(assigned) {
				b.Start = assigned
			}
			if cancelled != nil && b.End.After(*cancelled) {
				b.End = *cancelled
			}
		}
		if !st.CreatedAt.After(now) && b.Start.Before(st.CreatedAt) {
			b.Start = st.CreatedAt
		}
		if b.End.After(now) {
			b.End = now
		}
		if !b.Start.Before(b.End) {
			return nil
		}
		_, err := tx.Exec(ctx, `WITH gaps AS (
 SELECT unnest(tstzmultirange(tstzrange($2,$3,'[)')) - coalesce(range_agg(tstzrange(start_at,end_at,'[)')),'{}')) span
 FROM study_intervals WHERE student_id=$1 AND start_at>=$2::timestamptz-interval '20 seconds' AND start_at<$3 AND end_at>$2)
 INSERT INTO study_intervals(student_id,start_at,end_at,task_id,part)
 SELECT $1,lower(span),upper(span),$4,$5 FROM gaps`, st.ID, b.Start, b.End, b.TaskId, b.Part)
		return err
	})
	return api.RecordStudyTime200JSONResponse{Accepted: true}, err
}
func (s *Server) durations(ctx context.Context, id uuid.UUID) ([]api.StudyDuration, error) {
	rows, err := s.pool.Query(ctx, `SELECT to_char(d,'YYYY-MM-DD'),part,task_id,
 floor(sum(extract(epoch from least(end_at,(d+interval '1 day') AT TIME ZONE 'Asia/Shanghai')-greatest(start_at,d AT TIME ZONE 'Asia/Shanghai'))))::int
 FROM study_intervals CROSS JOIN LATERAL generate_series(date_trunc('day',start_at AT TIME ZONE 'Asia/Shanghai'),date_trunc('day',(end_at-interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai'),interval '1 day') d
 WHERE student_id=$1 GROUP BY d,part,task_id ORDER BY d,part,task_id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []api.StudyDuration{}
	for rows.Next() {
		var d api.StudyDuration
		if err := rows.Scan(&d.Day, &d.Part, &d.TaskId, &d.Seconds); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
