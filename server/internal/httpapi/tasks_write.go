package httpapi

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Resolve the entire selection once, under the same transaction as the write.
// A stable lock order also serializes simultaneous revoke and assign operations.
func roster(ctx context.Context, tx pgx.Tx, group *uuid.UUID, explicit *[]uuid.UUID) ([]db.Student, *string, error) {
	if (group == nil) == (explicit == nil) {
		return nil, nil, errBadRequest("请选择班级或学生。")
	}
	teacher := mustTeacher(ctx)
	var name *string
	var ids []uuid.UUID
	if group != nil {
		if err := tx.QueryRow(ctx, "SELECT name FROM student_groups WHERE id=$1 AND teacher_id=$2 FOR SHARE", *group, teacher).Scan(&name); err != nil {
			return nil, nil, notFoundIfNoRows(err, "班级")
		}
	} else {
		ids = uniqueIDs(*explicit)
	}
	rows, err := tx.Query(ctx, `SELECT s.id FROM students s WHERE s.teacher_id=$1 AND s.deleted_at IS NULL AND
 (s.id=ANY($2::uuid[]) OR EXISTS(SELECT 1 FROM student_group_members m WHERE m.student_id=s.id AND m.group_id=$3))
 ORDER BY s.id FOR UPDATE`, teacher, ids, group)
	if err != nil {
		return nil, nil, err
	}
	selected, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return nil, nil, err
	}
	if explicit != nil && len(selected) != len(ids) {
		return nil, nil, errNotFound("学生")
	}
	if len(selected) == 0 {
		return nil, nil, errBadRequest("请选择至少一名学生。")
	}
	students, err := db.New(tx).ListStudentsForTeacherByIDs(ctx, db.ListStudentsForTeacherByIDsParams{TeacherID: teacher, Ids: selected})
	return students, name, err
}

func localDay(value string, loc *time.Location) (time.Time, error) {
	d, err := time.ParseInLocation(time.DateOnly, value, loc)
	if err != nil {
		return time.Time{}, errBadRequest("日期无效。")
	}
	return d, nil
}

func (s *Server) CreateTask(ctx context.Context, req api.CreateTaskRequestObject) (api.CreateTaskResponseObject, error) {
	b := req.Body
	now := s.now()
	date := now.In(s.mp.Location).AddDate(0, 0, 7).Format(time.DateOnly)
	if b.DueDate != nil {
		date = *b.DueDate
	}
	last, err := localDay(date, s.mp.Location)
	if err != nil {
		return nil, err
	}
	due := last.AddDate(0, 0, 1)
	if !due.After(now) {
		return nil, errBadRequest("截止日期不能早于今天。")
	}
	id := uuid.New()
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		students, name, err := roster(ctx, tx, b.GroupId, b.StudentIds)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO learning_tasks(id,teacher_id,group_id,group_name,assigned_at,due_at,rank_enabled,pace,shuffle) VALUES($1,$2,$3,$4,$5,$6,$7,coalesce($8,'normal'),coalesce($9,false))`, id, mustTeacher(ctx), b.GroupId, name, now, due, b.RankEnabled == nil || *b.RankEnabled, b.Pace, b.Shuffle)
		if err != nil {
			return err
		}
		seen := map[string]bool{}
		ordinal := 0
		for _, unit := range b.Units {
			u, ok := s.content.Unit(unit.UnitId)
			if !ok || seen[unit.UnitId] {
				return errBadRequest("单元无效或重复。")
			}
			seen[unit.UnitId] = true
			for _, m := range unit.Modules {
				if m != "read" && len(u.Words) == 0 {
					return errBadRequest("该单元没有单词。")
				}
				_, err = tx.Exec(ctx, `INSERT INTO task_modules(task_id,unit_id,module,ordinal,version,word_ids) VALUES($1,$2,$3,$4,$5,$6)`, id, u.ID, string(m), ordinal, u.PackVersion, u.WordIDs())
				if err != nil {
					return err
				}
				ordinal++
			}
		}
		return s.enrollTask(ctx, tx, id, students, now, &due)
	})
	if err != nil {
		return nil, err
	}
	result, err := s.teacherTask(ctx, id, nil)
	return api.CreateTask200JSONResponse(result), err
}

type assignedModule struct{ Unit, Module, Version string }

func (s *Server) enrollTask(ctx context.Context, tx pgx.Tx, id uuid.UUID, students []db.Student, now time.Time, due *time.Time) error {
	var pace string
	var shuffle bool
	if err := tx.QueryRow(ctx, "SELECT pace,shuffle FROM learning_tasks WHERE id=$1", id).Scan(&pace, &shuffle); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, "SELECT unit_id,module,version FROM task_modules WHERE task_id=$1 ORDER BY ordinal", id)
	if err != nil {
		return err
	}
	modules, err := pgx.CollectRows(rows, pgx.RowToStructByPos[assignedModule])
	if err != nil {
		return err
	}
	q := db.New(tx)
	teacher := mustTeacher(ctx)
	for _, st := range students {
		tag, err := tx.Exec(ctx, "INSERT INTO task_recipients(task_id,student_id,assigned_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", id, st.ID, now)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			continue
		}
		granted := map[string]bool{}
		for _, m := range modules {
			u, ok := s.content.Unit(m.Unit)
			if !ok || u.TextbookID != st.TextbookID || u.PackVersion != m.Version {
				return errConflict("edition_changed", "请核对学生的教材和单元版本。")
			}
			if !granted[u.BookID] {
				if _, err = s.grantBooks(ctx, q, st.ID, teacher, []string{u.BookID}, "assignment", nil); err != nil {
					return err
				}
				granted[u.BookID] = true
			}
			if m.Module != "dictate" {
				continue
			}
			for start := 0; start < len(u.Words); start += 50 {
				part := start/50 + 1
				title := []rune(u.Title)
				label := fmt.Sprintf("%s · 听写 %d", string(title[:min(len(title), 43)]), part)
				d := api.Dictation{Id: uuid.New(), StudentId: st.ID, Title: label, CreatedAt: now, DueAt: due, Pace: api.DictationPace(pace)}
				for _, w := range u.Words[start:min(start+50, len(u.Words))] {
					d.Words = append(d.Words, api.DictationItem{WordId: w.ID, UnitId: u.ID, Text: w.Text, Zh: w.Zh, Pos: w.Pos})
				}
				if shuffle {
					newRand().Shuffle(len(d.Words), func(i, j int) { d.Words[i], d.Words[j] = d.Words[j], d.Words[i] })
				}
				if err = saveDictation(ctx, q, teacher, d, nil); err != nil {
					return err
				}
				if _, err = tx.Exec(ctx, "INSERT INTO task_papers(task_id,student_id,unit_id,part,dictation_id) VALUES($1,$2,$3,$4,$5)", id, st.ID, u.ID, part, d.Id); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func (s *Server) AddTaskRecipients(ctx context.Context, req api.AddTaskRecipientsRequestObject) (api.AddTaskRecipientsResponseObject, error) {
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var due *time.Time
		now := s.now()
		err := tx.QueryRow(ctx, `SELECT due_at FROM learning_tasks WHERE id=$1 AND teacher_id=$2 AND cancelled_at IS NULL AND NOT legacy AND due_at>$3 FOR UPDATE`, req.Id, mustTeacher(ctx), now).Scan(&due)
		if err != nil {
			return notFoundIfNoRows(err, "有效任务")
		}
		students, _, err := roster(ctx, tx, nil, &req.Body.StudentIds)
		if err != nil {
			return err
		}
		return s.enrollTask(ctx, tx, req.Id, students, now, due)
	})
	if err != nil {
		return nil, err
	}
	result, err := s.teacherTask(ctx, req.Id, nil)
	return api.AddTaskRecipients200JSONResponse(result), err
}

func (s *Server) ChangeTask(ctx context.Context, req api.ChangeTaskRequestObject) (api.ChangeTaskResponseObject, error) {
	b := req.Body
	cancel := b.Cancel != nil && *b.Cancel
	if b.StudentId != nil {
		if b.Note == nil || b.RankEnabled != nil || b.Cancel != nil {
			return nil, errBadRequest("请单独保存学生评语。")
		}
		tag, err := s.pool.Exec(ctx, `UPDATE task_recipients r SET note=$4 FROM learning_tasks t,students s
   WHERE t.id=$1 AND t.teacher_id=$2 AND r.task_id=t.id AND r.student_id=$3 AND s.id=r.student_id AND s.teacher_id=t.teacher_id AND s.deleted_at IS NULL`, req.Id, mustTeacher(ctx), b.StudentId, *b.Note)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() == 0 {
			return nil, errNotFound("任务")
		}
		result, err := s.teacherTask(ctx, req.Id, nil)
		return api.ChangeTask200JSONResponse(result), err
	}
	if !cancel && b.RankEnabled == nil && b.Note == nil {
		return nil, errBadRequest("请选择要修改的项目。")
	}
	tag, err := s.pool.Exec(ctx, `UPDATE learning_tasks SET rank_enabled=coalesce($3,rank_enabled),note=coalesce($6,note),
 cancelled_at=CASE WHEN $4 THEN coalesce(cancelled_at,$5) ELSE cancelled_at END
 WHERE id=$1 AND teacher_id=$2`, req.Id, mustTeacher(ctx), b.RankEnabled, cancel, s.now(), b.Note)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, errNotFound("任务")
	}
	result, err := s.teacherTask(ctx, req.Id, nil)
	return api.ChangeTask200JSONResponse(result), err
}

func (s *Server) RecordReading(ctx context.Context, req api.RecordReadingRequestObject) (api.RecordReadingResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	if _, ok := s.grantedUnit(ctx, st, req.Body.UnitId); !ok {
		return nil, errNotFound("单元")
	}
	at := req.Body.ClientTs
	now := s.now()
	if at.After(now.Add(10 * time.Minute)) {
		return nil, errBadRequest("记录时间不正确。")
	}
	if at.After(now) {
		at = now
	}
	_, err = s.pool.Exec(ctx, `INSERT INTO reading_receipts(id,student_id,unit_id,occurred_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, req.Body.Id, st.ID, req.Body.UnitId, at)
	return api.RecordReading204Response{}, err
}
