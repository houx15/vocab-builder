package httpapi

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/jackc/pgx/v5"
)

// A tab reports steady-clock lengths and the age of each activity. The server
// supplies the wall clock. Legacy clients have no age or durable ID.
func (s *Server) RecordStudyTime(ctx context.Context, req api.RecordStudyTimeRequestObject) (api.RecordStudyTimeResponseObject, error) {
	b := req.Body
	d := b.End.Sub(b.Start)
	if d <= 0 || d > 20*time.Second {
		return nil, errBadRequest("学习时间无效。")
	}
	raw, _ := json.Marshal(b)
	age := s.now().Sub(b.End)
	if age < 0 || age > 90*time.Second {
		age = 0
	}
	x := api.TimedActivity{Id: uuid.NewSHA1(uuid.NameSpaceOID, raw), Part: string(b.Part), TaskId: b.TaskId, UnitId: b.UnitId, DurationMs: int(d.Milliseconds()), AgeMs: int(age.Milliseconds())}
	err := s.receiveTime(ctx, []api.TimedActivity{x}, true)
	return api.RecordStudyTime200JSONResponse{Accepted: err == nil}, err
}

func (s *Server) RecordActivity(ctx context.Context, req api.RecordActivityRequestObject) (api.RecordActivityResponseObject, error) {
	err := s.receiveTime(ctx, req.Body.Slices, false)
	return api.RecordActivity200JSONResponse{Accepted: err == nil}, err
}

func (s *Server) receiveTime(ctx context.Context, items []api.TimedActivity, legacy bool) error {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT id FROM students WHERE id=$1 FOR UPDATE", st.ID); err != nil {
			return err
		}
		now := s.now()
		var available time.Time
		err := tx.QueryRow(ctx, `INSERT INTO study_clock(student_id,available_from) VALUES($1,$2)
   ON CONFLICT(student_id) DO UPDATE SET student_id=excluded.student_id RETURNING available_from`, st.ID, now.Add(-20*time.Second)).Scan(&available)
		if err != nil {
			return err
		}
		// Allow only elapsed wall time. A long offline batch spends this allowance
		// across requests, never once per slice. Online clients cannot bank idle time.
		budget := now.Sub(available)
		accepted := time.Duration(0)
		oldest := time.Duration(0)
		var latest time.Time
		aligned := true
		for _, x := range items {
			switch x.Part {
			case "read", "learn", "dictate", "test", "review":
			default:
				continue
			}
			tag, err := tx.Exec(ctx, "INSERT INTO study_receipts VALUES($1,$2) ON CONFLICT DO NOTHING", st.ID, x.Id)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				continue
			}
			age := time.Duration(x.AgeMs) * time.Millisecond
			end := now.Add(-age)
			// Preserve adjacent boundaries across varying network delays. A skewed
			// device falls back to relative ages and cannot move work into the future.
			if x.EndedAt != nil && x.EndedAt.Sub(end).Abs() <= 5*time.Second {
				end = *x.EndedAt
				if end.After(now) {
					end = now
				}
			} else {
				aligned = false
			}
			if end.After(latest) {
				latest = end
			}
			start := end.Add(-time.Duration(x.DurationMs) * time.Millisecond)
			if x.TaskId != nil {
				var assigned time.Time
				var cancelled *time.Time
				var timed bool
				err := tx.QueryRow(ctx, `SELECT r.assigned_at,t.cancelled_at,t.timed FROM task_recipients r JOIN learning_tasks t ON r.task_id=t.id
 WHERE t.id=$1 AND r.student_id=$2 AND t.teacher_id=$3 AND (($4='dictate' AND EXISTS(SELECT FROM task_papers p WHERE p.task_id=t.id AND p.student_id=$2 AND ($5::text IS NULL OR p.dictation_id::text=$5))) OR
 ($4<>'dictate' AND EXISTS(SELECT 1 FROM task_modules WHERE task_id=t.id AND module=$4 AND ($5::text IS NULL OR unit_id=$5))))`, x.TaskId, st.ID, st.TeacherID, x.Part, x.UnitId).Scan(&assigned, &cancelled, &timed)
				if err == pgx.ErrNoRows && !legacy {
					continue
				}
				if err != nil {
					return notFoundIfNoRows(err, "任务")
				}
				if !timed {
					continue
				}
				if start.Before(assigned) {
					start = assigned
				}
				if cancelled != nil && end.After(*cancelled) {
					end = *cancelled
				}
			}
			if !st.CreatedAt.After(now) && start.Before(st.CreatedAt) {
				start = st.CreatedAt
			}
			if end.Sub(start) > budget-accepted {
				start = end.Add(accepted - budget)
			}
			if !start.Before(end) {
				continue
			}
			var us int64
			err = tx.QueryRow(ctx, `WITH gaps AS (
 SELECT unnest(tstzmultirange(tstzrange($2,$3,'[)')) - coalesce(range_agg(tstzrange(start_at,end_at,'[)')),'{}')) span
 FROM study_intervals WHERE student_id=$1 AND start_at>=$2::timestamptz-interval '20 seconds' AND start_at<$3 AND end_at>$2),
 added AS (INSERT INTO study_intervals(student_id,start_at,end_at,task_id,part,unit_id)
 SELECT $1,lower(span),upper(span),$4,$5,$6 FROM gaps RETURNING end_at-start_at AS duration)
 SELECT coalesce(sum(extract(epoch from duration)*1000000),0)::bigint FROM added`, st.ID, start, end, x.TaskId, x.Part, x.UnitId).Scan(&us)
			if err != nil {
				return err
			}
			accepted += time.Duration(us) * time.Microsecond
			oldest = max(oldest, age)
		}
		if accepted == 0 {
			return nil
		}
		// Only a full batch can have an offline tail waiting for the next request.
		// Otherwise a series of backdated single slices could spend idle time.
		if len(items) < 256 {
			oldest = 0
			// Retain only measured transit lag, never a bank of idle minutes.
			if aligned && now.Sub(latest) <= 5*time.Second {
				oldest = now.Sub(latest)
			}
		}
		next := available.Add(accepted)
		if limit := now.Add(-oldest); next.Before(limit) {
			next = limit
		}
		_, err = tx.Exec(ctx, "UPDATE study_clock SET available_from=$2 WHERE student_id=$1", st.ID, next)
		return err
	})
}

// Split at China midnight. Carry sub-second fractions forward within the
// same unit and part only, so days add to the rounded lifetime of that part.
const dailyStudy = `WITH raw_days AS (
 SELECT d::date AS day,part,task_id,unit_id,
 sum(extract(epoch from least(end_at,(d+interval '1 day') AT TIME ZONE 'Asia/Shanghai')-greatest(start_at,d AT TIME ZONE 'Asia/Shanghai'))) elapsed
 FROM study_intervals CROSS JOIN LATERAL generate_series(date_trunc('day',start_at AT TIME ZONE 'Asia/Shanghai'),date_trunc('day',(end_at-interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai'),interval '1 day') d
 WHERE student_id=$1 GROUP BY d,part,task_id,unit_id),
 running AS (SELECT *,sum(elapsed) OVER(PARTITION BY part,task_id,unit_id ORDER BY day) accumulated FROM raw_days),
 daily AS (SELECT day,part,task_id,unit_id,(round(accumulated)-round(accumulated-elapsed))::int seconds FROM running)`

func (s *Server) durations(ctx context.Context, id uuid.UUID) ([]api.StudyDuration, error) {
	rows, err := s.pool.Query(ctx, dailyStudy+` SELECT to_char(day,'YYYY-MM-DD'),part,task_id,sum(seconds)::int
 FROM daily GROUP BY day,part,task_id ORDER BY day,part,task_id`, id)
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
