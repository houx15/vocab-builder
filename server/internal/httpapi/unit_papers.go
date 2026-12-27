package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Caller locks the student first. A partially completed set resumes at its
// remaining parts. A new assignment needs every part from its own start date.
func (s *Server) unitPapers(ctx context.Context, tx pgx.Tx, st db.Student, u *content.Unit, task *uuid.UUID, now time.Time, due *time.Time, pace string, shuffle bool) ([]uuid.UUID, error) {
	q := db.New(tx)
	rows, err := tx.Query(ctx, `SELECT u.part,d.id,u.practice FROM unit_papers u
 JOIN dictations d ON d.id=u.dictation_id JOIN paper_access a ON a.dictation_id=d.id
 WHERE u.student_id=$1 AND u.unit_id=$2 AND u.version=$3 AND d.submitted_at IS NULL
 AND (a.practice OR a.assigned) ORDER BY u.part FOR UPDATE OF d`, st.ID, u.ID, u.PackVersion)
	if err != nil {
		return nil, err
	}
	type openPaper struct {
		Part     int
		ID       uuid.UUID
		Practice bool
	}
	open, err := pgx.CollectRows(rows, pgx.RowToStructByPos[openPaper])
	if err != nil {
		return nil, err
	}
	byPart := map[int]openPaper{}
	for _, p := range open {
		byPart[p.Part] = p
	}
	var result []uuid.UUID
	for start := 0; start < len(u.Words); start += 50 {
		part := start/50 + 1
		p, exists := byPart[part]
		if !exists {
			if task == nil && len(open) > 0 {
				continue
			}
			title := []rune(u.Title)
			label := fmt.Sprintf("%s · 听写 %d", string(title[:min(len(title), 43)]), part)
			d := api.Dictation{Id: uuid.New(), StudentId: st.ID, Title: label, CreatedAt: now, DueAt: due, Pace: api.DictationPace(pace)}
			for _, w := range u.Words[start:min(start+50, len(u.Words))] {
				d.Words = append(d.Words, api.DictationItem{WordId: w.ID, UnitId: u.ID, Text: w.Text, Zh: w.Zh, Pos: w.Pos})
			}
			if shuffle {
				newRand().Shuffle(len(d.Words), func(i, j int) { d.Words[i], d.Words[j] = d.Words[j], d.Words[i] })
			}
			if err := saveDictation(ctx, q, st.TeacherID, d, nil); err != nil {
				return nil, err
			}
			p.ID = d.Id
			if _, err := tx.Exec(ctx, `INSERT INTO unit_papers(dictation_id,student_id,unit_id,version,part,practice) VALUES($1,$2,$3,$4,$5,$6)`, d.Id, st.ID, u.ID, u.PackVersion, part, task == nil); err != nil {
				return nil, err
			}
		} else if task != nil && p.Practice {
			if _, err := tx.Exec(ctx, "UPDATE unit_papers SET practice=false WHERE dictation_id=$1", p.ID); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(ctx, "UPDATE dictations SET due_at=$2,pace=$3 WHERE id=$1", p.ID, due, pace); err != nil {
				return nil, err
			}
		}
		if task != nil {
			if _, err := tx.Exec(ctx, "INSERT INTO task_papers(task_id,student_id,unit_id,part,dictation_id) VALUES($1,$2,$3,$4,$5)", task, st.ID, u.ID, part, p.ID); err != nil {
				return nil, err
			}
		}
		result = append(result, p.ID)
	}
	return result, nil
}

func (s *Server) StartUnitDictation(ctx context.Context, req api.StartUnitDictationRequestObject) (api.StartUnitDictationResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	out := api.DictationList{Items: []api.Dictation{}}
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := db.New(tx)
		if _, err := tx.Exec(ctx, "SELECT id FROM students WHERE id=$1 FOR UPDATE", st.ID); err != nil {
			return err
		}
		grants, err := s.grantsOf(ctx, q, st.ID)
		if err != nil {
			return err
		}
		u, ok := s.studentUnit(st, grants, req.Body.UnitId)
		if !ok {
			return errNotFound("单元")
		}
		if len(u.Words) == 0 {
			return errBadRequest("该单元没有单词。")
		}
		ids, err := s.unitPapers(ctx, tx, st, u, nil, s.now(), nil, "normal", false)
		if err != nil {
			return err
		}
		for _, id := range ids {
			d, err := s.dictation(ctx, q, id)
			if err != nil {
				return err
			}
			out.Items = append(out.Items, d)
		}
		return nil
	})
	return api.StartUnitDictation200JSONResponse(out), err
}

func (s *Server) CheckUnitDictation(ctx context.Context, req api.CheckUnitDictationRequestObject) (api.CheckUnitDictationResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	var out api.Dictation
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Serialize promotion to teacher marking with the pupil's last self-check.
		var id uuid.UUID
		if err := tx.QueryRow(ctx, "SELECT id FROM students WHERE id=$1 FOR UPDATE", st.ID).Scan(&id); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return errNotFound("学生")
			}
			return err
		}
		q := db.New(tx)
		d, err := s.dictation(ctx, q, req.Id)
		if err != nil {
			return err
		}
		if d.SelfCheck == nil || !*d.SelfCheck {
			return errConflict("teacher_marks", "这份听写由老师批改。")
		}
		if d.Status == api.Published {
			if !slices.Equal(d.Verdicts, req.Body.Verdicts) {
				return errConflict("already_published", "这份已经交过了，用的是先交的那份")
			}
			out = d
			return nil
		}
		for _, v := range req.Body.Verdicts {
			if v.Spelling == "unclear" || v.Meaning == "unclear" || v.Pos == "unclear" {
				return errBadRequest("请逐题核对。")
			}
		}
		if len(req.Body.Verdicts) != len(d.Words) {
			return errBadRequest("请逐题核对。")
		}
		now := s.now()
		d.Verdicts = req.Body.Verdicts
		raw, err := json.Marshal(d.Verdicts)
		if err != nil {
			return err
		}
		if err = q.SubmitDictation(ctx, db.SubmitDictationParams{ID: d.Id, SubmittedAt: &now}); err != nil {
			return err
		}
		if err = s.recordDictation(ctx, q, d, now); err != nil {
			return err
		}
		if err = q.PublishDictation(ctx, db.PublishDictationParams{ID: d.Id, PublishedAt: &now, Verdicts: raw}); err != nil {
			return err
		}
		d.Status = api.Published
		out = d
		return nil
	})
	return api.CheckUnitDictation200JSONResponse(out), err
}
