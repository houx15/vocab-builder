package httpapi

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
	"github.com/jackc/pgx/v5"
)

type photoGrader interface {
	Grade(context.Context, dictationreader.Reserve, [][]byte, []api.DictationItem) ([]dictationreader.Mark, error)
}

func setting(k, d string) string {
	if v, ok := os.LookupEnv(k); ok {
		return strings.TrimSpace(v)
	}
	return d
}
func photoConfig() photoGrader {
	if os.Getenv("DICTATION_TRANSFER_ALLOWED") != "true" || setting("DICTATION_AUTO_MARK", "true") != "true" {
		return nil
	}
	r, err := dictationreader.NewPhotoReader(setting("DICTATION_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1"), os.Getenv("DASHSCOPE_API_KEY"), [3]string{setting("DICTATION_READER_A", "qwen3.6-plus"), setting("DICTATION_READER_B", "qwen4-35b-a3b"), setting("DICTATION_MEANING_MODEL", "qwen3.5-flash")})
	if err != nil {
		return nil
	}
	return r
}

var exhausted = errors.New("weekly marking allowance exhausted")

func (s *Server) reserve(ctx context.Context, n int64) (func(int64), error) {
	yuan, err := strconv.ParseFloat(setting("DICTATION_WEEKLY_YUAN", "200"), 64)
	if err != nil || !(yuan > 0 && yuan < 1e9) || n > int64(yuan*1e6) {
		return nil, exhausted
	}
	var week time.Time
	err = s.pool.QueryRow(ctx, `INSERT INTO marking_spend(week,micro_yuan) VALUES(date_trunc('week',now() AT TIME ZONE 'Asia/Shanghai')::date,$1)
 ON CONFLICT(week) DO UPDATE SET micro_yuan=marking_spend.micro_yuan+$1 WHERE marking_spend.micro_yuan+$1<=$2 RETURNING week`, n, int64(yuan*1e6)).Scan(&week)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, exhausted
	}
	if err != nil {
		return nil, err
	}
	return func(actual int64) {
		c, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		_, _ = s.pool.Exec(c, "UPDATE marking_spend SET micro_yuan=micro_yuan+$1 WHERE week=$2", actual-n, week)
	}, nil
}

// Lease the row, never a connection, while waiting for the provider. An expired
// lease is reclaimable after a crash. Completion checks the paper revision.
func (s *Server) RunMarking(ctx context.Context) {
	if s.grader == nil {
		return
	}
	var workers sync.WaitGroup
	for range 3 {
		workers.Go(func() { s.markingWorker(ctx) })
	}
	workers.Wait()
}
func (s *Server) markingWorker(ctx context.Context) {
	for ctx.Err() == nil {
		if s.nextPaper(ctx) {
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}
func (s *Server) nextPaper(ctx context.Context) bool {
	var id, teacher uuid.UUID
	var tries int
	err := s.pool.QueryRow(ctx, `UPDATE dictations SET marking_state='working',marking_after=now()+interval '6 minutes',marking_tries=marking_tries+1
 WHERE id=(SELECT id FROM dictations WHERE marking_after<=now() ORDER BY marking_after FOR UPDATE SKIP LOCKED LIMIT 1)
 RETURNING id,teacher_id,marking_tries`).Scan(&id, &teacher, &tries)
	if err != nil {
		return false
	}
	c, cancel := context.WithTimeout(context.WithValue(ctx, principalKey, Principal{Type: "teacher", ID: teacher}), 5*time.Minute)
	defer cancel()
	state := "failed"
	if tries <= 3 {
		state, err = s.gradePhotos(c, id)
	}
	if errors.Is(err, exhausted) {
		state = "waiting"
	} else if err != nil && tries < 3 {
		state = "working"
	} else if err != nil {
		state = "failed"
	}
	_, err = s.pool.Exec(ctx, `UPDATE dictations SET marking_state=$2,marking_after=CASE WHEN $2='waiting' THEN (date_trunc('week',now() AT TIME ZONE 'Asia/Shanghai')+interval '1 week') AT TIME ZONE 'Asia/Shanghai'
 WHEN $2='working' THEN now()+interval '30 seconds' END, marking_tries=marking_tries-CASE WHEN $2='waiting' THEN 1 ELSE 0 END
 WHERE id=$1 AND marking_state='working' AND marking_tries=$3`, id, state, tries)
	return err == nil
}
func (s *Server) gradePhotos(ctx context.Context, id uuid.UUID) (string, error) {
	d, err := s.dictation(ctx, s.q, id)
	if err != nil {
		return "", err
	}
	if d.Status != api.Submitted || len(d.Verdicts) > 0 || d.PhotoCount == 0 {
		return "", nil
	}
	keys, err := s.q.DictationPhotosForTeacher(ctx, db.DictationPhotosForTeacherParams{ID: id, TeacherID: mustTeacher(ctx), Cutoff: s.now().Add(-dictationPhotoRetention)})
	if err != nil || len(keys) != d.PhotoCount {
		return "failed", err
	}
	pages := make([][]byte, len(keys))
	for i, k := range keys {
		pages[i], err = s.photos.Read(ctx, k)
		if err != nil {
			return "", err
		}
	}
	result, err := s.grader.Grade(ctx, s.reserve, pages, d.Words)
	if err != nil {
		return "", err
	}
	grade := api.DictationGrade{Revision: d.Revision}
	evidence := make([]api.DictationSuggestion, len(result))
	readings := make([]api.PaperReading, len(result))
	readable := false
	for i, m := range result {
		grade.Verdicts = append(grade.Verdicts, m.Verdict)
		evidence[i].Box = m.Box
		readings[i] = m.Reading
		if m.Reading.English != nil && strings.TrimSpace(*m.Reading.English) != "" {
			readable = true
		}
	}
	if !readable {
		return "unreadable", nil
	}
	_, err = s.markPaper(ctx, id, grade, evidence, readings)
	return "", err
}
