package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"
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

// Lock the previewed pupils and their current memberships. Never expand a
// class ID to its latest roster at publish time.
func (s *Server) previewRoster(ctx context.Context, tx pgx.Tx, group *uuid.UUID, ids []uuid.UUID) ([]db.Student, *string, error) {
	students, _, err := roster(ctx, tx, nil, &ids)
	if err != nil || group == nil {
		return students, nil, err
	}
	var name string
	if err := tx.QueryRow(ctx, "SELECT name FROM student_groups WHERE id=$1 AND teacher_id=$2 FOR SHARE", group, mustTeacher(ctx)).Scan(&name); err != nil {
		return nil, nil, notFoundIfNoRows(err, "班级")
	}
	rows, err := tx.Query(ctx, "SELECT student_id FROM student_group_members WHERE group_id=$1 AND student_id=ANY($2::uuid[]) FOR SHARE", group, ids)
	if err != nil {
		return nil, nil, err
	}
	members, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return nil, nil, err
	}
	live := map[uuid.UUID]bool{}
	for _, id := range members {
		live[id] = true
	}
	names := map[uuid.UUID]string{}
	for _, st := range students {
		names[st.ID] = st.DisplayName
	}
	conflict := &HTTPError{Status: 409, Code: "roster_changed"}
	var missing []string
	for i, id := range ids {
		if !live[id] {
			missing = append(missing, names[id])
			conflict.Fields = append(conflict.Fields, api.FieldError{Field: fmt.Sprintf("studentIds[%d]", i), Code: "left_group", Message: names[id] + " 已不在" + name + "。"})
		}
	}
	if len(missing) > 0 {
		conflict.Message = strings.Join(missing, "、") + " 已不在" + name + "，请核对名单。"
		return nil, nil, conflict
	}
	groups, err := s.classBooks(ctx, tx)
	if err != nil {
		return nil, nil, err
	}
	if c := bookSet(groups[*group]); len(c.BookIds) == 0 {
		return nil, nil, s.classGap(c.Missing)
	}
	return students, &name, nil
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
	if b.RequestId == uuid.Nil {
		return nil, errBadRequest("请提供发布编号。")
	}
	input, err := json.Marshal(b)
	if err != nil {
		return nil, err
	}
	// Keep only a fingerprint, not a second permanent copy of the pupil list.
	digest := sha256.Sum256(input)
	id := uuid.New()
	var existingConflictID uuid.UUID
	var existingConflictCode string
	var existingConflictMsg string
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := teacherLock(ctx, tx); err != nil {
			return err
		}
		// The unique key serializes concurrent retries. Failed validations roll back
		// the reservation, so the same form can still be corrected and sent.
		tag, err := tx.Exec(ctx, `INSERT INTO task_publications(teacher_id,request_id,task_id,input_digest)
  VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, mustTeacher(ctx), b.RequestId, id, digest[:])
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			var same bool
			if err := tx.QueryRow(ctx, "SELECT task_id,input_digest=$3 FROM task_publications WHERE teacher_id=$1 AND request_id=$2", mustTeacher(ctx), b.RequestId, digest[:]).Scan(&id, &same); err != nil {
				return err
			}
			if !same {
				existingConflictID = id
				existingConflictCode = "request_changed"
				existingConflictMsg = "这份任务已经发布过，修改后的内容与已发布的任务不同。"
				return errConflict(existingConflictCode, existingConflictMsg)
			}
			return nil
		}
		if !due.After(now) {
			return errBadRequest("截止日期不能早于今天。")
		}
		students, name, err := s.previewRoster(ctx, tx, b.GroupId, b.StudentIds)
		if err != nil {
			return err
		}
		// Gate 3: detect an identical running task created within the last 24 hours (survives page reload/new tab)
		// unless the teacher explicitly sent allowDuplicate: true.
		if b.AllowDuplicate == nil || !*b.AllowDuplicate {
			wantStudents := make([]uuid.UUID, len(students))
			for i, st := range students {
				wantStudents[i] = st.ID
			}
			sort.Slice(wantStudents, func(i, j int) bool { return wantStudents[i].String() < wantStudents[j].String() })
			var wantMods []string
			for _, u := range b.Units {
				for _, m := range u.Modules {
					wantMods = append(wantMods, u.UnitId+":"+string(m))
				}
			}
			sort.Strings(wantMods)
			var dupID uuid.UUID
			dupErr := tx.QueryRow(ctx, `
SELECT lt.id FROM learning_tasks lt
WHERE lt.teacher_id = $1
  AND lt.cancelled_at IS NULL
  AND lt.due_at = $2
  AND lt.assigned_at >= $3
  AND (SELECT coalesce(array_agg(r.student_id ORDER BY r.student_id::text), '{}'::uuid[])
       FROM task_recipients r WHERE r.task_id = lt.id) = $4::uuid[]
  AND (SELECT coalesce(array_agg(tm.unit_id || ':' || tm.module ORDER BY tm.unit_id, tm.module), '{}'::text[])
       FROM task_modules tm WHERE tm.task_id = lt.id) = $5::text[]
ORDER BY lt.assigned_at DESC
LIMIT 1`, mustTeacher(ctx), due, now.Add(-24*time.Hour), wantStudents, wantMods).Scan(&dupID)
			if dupErr == nil {
				existingConflictID = dupID
				existingConflictCode = "duplicate_task"
				existingConflictMsg = "近 24 小时内已经发过一份完全相同的进行中任务。"
				return errConflict(existingConflictCode, existingConflictMsg)
			}
			if dupErr != pgx.ErrNoRows {
				return dupErr
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO learning_tasks(id,teacher_id,group_id,group_name,assigned_at,due_at,rank_enabled,pace,shuffle) VALUES($1,$2,$3,$4,$5,$6,$7,coalesce($8,'normal'),coalesce($9,false))`, id, mustTeacher(ctx), b.GroupId, name, now, due, b.RankEnabled == nil || *b.RankEnabled, b.Pace, b.Shuffle)
		if err != nil {
			return err
		}
		seen := map[string]bool{}
		ordinal := 0
		for _, unit := range b.Units {
			u, ok := s.content.PublishedUnit(unit.UnitId)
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
		if existingConflictID != uuid.Nil {
			if existing, loadErr := s.teacherTask(ctx, existingConflictID, nil); loadErr == nil {
				return nil, &HTTPError{
					Status:       409,
					Code:         existingConflictCode,
					Message:      existingConflictMsg,
					ExistingTask: &existing,
				}
			}
		}
		return nil, err
	}
	result, err := s.teacherTask(ctx, id, nil)
	return api.CreateTask200JSONResponse(result), err
}

type assignedModule struct {
	Unit, Module, Version string
	Words                 []string
}

func (s *Server) enrollTask(ctx context.Context, tx pgx.Tx, id uuid.UUID, students []db.Student, now time.Time, due *time.Time) error {
	var pace string
	var shuffle bool
	var count *int
	if err := tx.QueryRow(ctx, "SELECT pace,shuffle,weak_word_count FROM learning_tasks WHERE id=$1", id).Scan(&pace, &shuffle, &count); err != nil {
		return err
	}
	if count != nil {
		b := api.PersonalInput{Count: *count, RequestId: id, Shuffle: shuffle, Pace: api.DictationPace(pace)}
		papers, err := s.personalPapers(ctx, tx, students, b, now)
		if err != nil {
			return err
		}
		return savePersonal(ctx, tx, id, papers.Items, b.Pace, now, due)
	}
	rows, err := tx.Query(ctx, "SELECT unit_id,module,version,word_ids FROM task_modules WHERE task_id=$1 ORDER BY ordinal", id)
	if err != nil {
		return err
	}
	modules, err := pgx.CollectRows(rows, pgx.RowToStructByPos[assignedModule])
	if err != nil {
		return err
	}
	q := db.New(tx)
	readers, err := s.readBooks(ctx, q, students)
	if err != nil {
		return err
	}
	var books []string
	seen := map[string]bool{}
	for _, m := range modules {
		u, ok := s.content.PublishedUnit(m.Unit)
		if !ok {
			return errNotFound("单元")
		}
		if !seen[u.BookID] {
			books = append(books, u.BookID)
			seen[u.BookID] = true
		}
	}
	if gaps := missingBooks(readers, books); len(gaps) > 0 {
		return s.gapError(gaps)
	}
	for _, st := range students {
		tag, err := tx.Exec(ctx, "INSERT INTO task_recipients(task_id,student_id,assigned_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", id, st.ID, now)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			continue
		}

		for _, m := range modules {
			u, ok := s.content.PublishedUnit(m.Unit)
			if !ok || u.TextbookID != st.TextbookID || (u.PackVersion != m.Version && !slices.Equal(u.WordIDs(), m.Words)) {
				return errConflict("edition_changed", "请核对学生的教材和单元版本。")
			}
			if m.Module != "dictate" {
				continue
			}
			if _, err := s.unitPapers(ctx, tx, st, u, &id, now, due, pace, shuffle); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Server) AddTaskRecipients(ctx context.Context, req api.AddTaskRecipientsRequestObject) (api.AddTaskRecipientsResponseObject, error) {
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := teacherLock(ctx, tx); err != nil {
			return err
		}
		var due *time.Time
		var group *uuid.UUID
		var wasClass bool
		now := s.now()
		err := tx.QueryRow(ctx, `SELECT due_at,group_id,group_name IS NOT NULL FROM learning_tasks WHERE id=$1 AND teacher_id=$2 AND cancelled_at IS NULL AND NOT legacy AND due_at>$3 FOR UPDATE`, req.Id, mustTeacher(ctx), now).Scan(&due, &group, &wasClass)
		if err != nil {
			return notFoundIfNoRows(err, "有效任务")
		}
		students, _, err := s.previewRoster(ctx, tx, group, req.Body.StudentIds)
		if err != nil {
			return err
		}
		if (wasClass && group == nil) || (group == nil) != (req.Body.GroupId == nil) || (group != nil && *group != *req.Body.GroupId) {
			return errConflict("group_changed", "任务班级已变更，请核对名单。")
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
	tag, err := s.pool.Exec(ctx, `WITH changed AS (UPDATE learning_tasks SET rank_enabled=weak_word_count IS NULL AND coalesce($3,rank_enabled),note=coalesce($6,note),
 cancelled_at=CASE WHEN $4 THEN coalesce(cancelled_at,$5) ELSE cancelled_at END
 WHERE id=$1 AND teacher_id=$2 RETURNING id,legacy),
 withdrawn AS (DELETE FROM student_assignments a USING changed c WHERE $4 AND c.legacy AND a.id=c.id)
 SELECT id FROM changed`, req.Id, mustTeacher(ctx), b.RankEnabled, cancel, s.now(), b.Note)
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
