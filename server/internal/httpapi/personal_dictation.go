package httpapi

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Rank editions before merging them. A recently successful dictation in
// any granted edition puts that spelling and meaning on cooldown.
func (s *Server) weakest(rows []db.DictationCandidatesRow, student db.Student, grants map[string]bool, count int, now time.Time) []api.DictationItem {
	type candidate struct {
		item     api.DictationItem
		key      lexeme
		priority int
		errors   int64
		due      time.Time
	}
	var list []candidate
	seen := map[lexeme]bool{}
	for _, row := range rows {
		st := row.WordState
		u, ok := s.content.PublishedUnit(st.UnitID)
		if !ok || u.TextbookID != student.TextbookID || !grants[u.BookID] {
			continue
		}
		w, ok := u.Word(st.WordID)
		if !ok {
			continue
		}
		k := lexeme{spelling.Normalize(w.Text), w.Zh}
		if row.RecentCorrect > 0 || st.GraduatedAt != nil {
			seen[k] = true
			continue
		}
		rank, _ := dictationRank(row, 0, now, s.mp)
		if rank > 4 {
			continue
		}
		c := candidate{item: api.DictationItem{WordId: w.ID, UnitId: u.ID, Text: w.Text, Zh: w.Zh, Pos: w.Pos}, key: k, priority: rank, errors: row.Mistakes}
		if st.NextReviewAt != nil {
			c.due = *st.NextReviewAt
		}
		list = append(list, c)
	}
	slices.SortFunc(list, func(a, b candidate) int {
		return cmp.Or(a.priority-b.priority, cmp.Compare(b.errors, a.errors), a.due.Compare(b.due), cmp.Compare(a.item.WordId, b.item.WordId))
	})
	out := []api.DictationItem{}
	for _, c := range list {
		if seen[c.key] {
			continue
		}
		seen[c.key] = true
		out = append(out, c.item)
		if len(out) == count {
			break
		}
	}
	return out
}

func personalCandidates(ctx context.Context, q *db.Queries, ids []uuid.UUID, now time.Time) (map[uuid.UUID][]db.DictationCandidatesRow, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := q.DictationCandidates(ctx, db.DictationCandidatesParams{StudentIds: ids, MistakesSince: now.AddDate(0, 0, -30), Cooldown: now.AddDate(0, 0, -7)})
	if err != nil {
		return nil, err
	}
	byStudent := map[uuid.UUID][]db.DictationCandidatesRow{}
	for _, r := range rows {
		id := r.WordState.StudentID
		byStudent[id] = append(byStudent[id], r)
	}
	return byStudent, nil
}

func (s *Server) personalPapers(ctx context.Context, tx pgx.Tx, students []db.Student, b api.PersonalInput, now time.Time) (api.PersonalResult, error) {
	var out api.PersonalResult
	q := db.New(tx)
	grants, err := q.ListBookGrantsForTeacher(ctx, mustTeacher(ctx))
	if err != nil {
		return out, err
	}
	books := map[uuid.UUID]map[string]bool{}
	for _, g := range grants {
		if books[g.StudentID] == nil {
			books[g.StudentID] = map[string]bool{}
		}
		books[g.StudentID][g.BookID] = true
	}
	var ids []uuid.UUID
	for _, st := range students {
		ids = append(ids, st.ID)
	}
	byStudent, err := personalCandidates(ctx, q, ids, now)
	if err != nil {
		return out, err
	}
	slices.SortFunc(students, func(a, b db.Student) int { return bytes.Compare(a.ID[:], b.ID[:]) })
	versions := map[string]string{}
	for _, st := range students {
		words := s.weakest(byStudent[st.ID], st, books[st.ID], b.Count, now)
		if b.Shuffle {
			// The request ID fixes the order across preview, publish and retries.
			key := func(w api.DictationItem) [32]byte {
				return sha256.Sum256([]byte(b.RequestId.String() + st.ID.String() + w.WordId))
			}
			slices.SortFunc(words, func(a, b api.DictationItem) int { x, y := key(a), key(b); return bytes.Compare(x[:], y[:]) })
		}
		for _, w := range words {
			u, _ := s.content.PublishedUnit(w.UnitId)
			versions[u.ID] = u.PackVersion
		}
		out.Items = append(out.Items, api.PersonalPaper{StudentId: st.ID, Name: st.DisplayName, Words: words})
	}
	b.PreviewToken = nil
	raw, err := json.Marshal([]any{b, out.Items, versions})
	if err != nil {
		return out, err
	}
	out.PreviewToken = fmt.Sprintf("%x", sha256.Sum256(raw))
	return out, nil
}

func savePersonal(ctx context.Context, tx pgx.Tx, id uuid.UUID, items []api.PersonalPaper, pace api.DictationPace, now time.Time, due *time.Time) error {
	eligible := false
	for _, item := range items {
		if len(item.Words) == 0 {
			continue
		}
		eligible = true
		tag, err := tx.Exec(ctx, "INSERT INTO task_recipients(task_id,student_id,assigned_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", id, item.StudentId, now)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			continue
		}
		d := api.Dictation{Id: uuid.New(), StudentId: item.StudentId, Title: "个性化听写", Words: item.Words, Pace: pace, CreatedAt: now, DueAt: due}
		if err := saveDictation(ctx, db.New(tx), mustTeacher(ctx), d, nil); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO task_papers(task_id,student_id,unit_id,part,dictation_id)
 SELECT DISTINCT $1::uuid,$2::uuid,w->>'unitId',1,d.id FROM dictations d CROSS JOIN LATERAL jsonb_array_elements(d.words) w WHERE d.id=$3`, id, item.StudentId, d.Id)
		if err != nil {
			return err
		}
	}
	if !eligible {
		return errBadRequest("没有可布置的弱词。")
	}
	return nil
}

func (s *Server) PersonalDictation(ctx context.Context, req api.PersonalDictationRequestObject) (api.PersonalDictationResponseObject, error) {
	b := *req.Body
	if b.RequestId == uuid.Nil {
		return nil, errBadRequest("请提供发布编号。")
	}
	var out api.PersonalResult
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := teacherLock(ctx, tx); err != nil {
			return err
		}
		teacher := mustTeacher(ctx)
		now := s.now()
		id := uuid.New()
		if b.PreviewToken != nil {
			raw, err := json.Marshal(b)
			if err != nil {
				return err
			}
			digest := sha256.Sum256(raw)
			tag, err := tx.Exec(ctx, `INSERT INTO task_publications(teacher_id,request_id,task_id,input_digest) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, teacher, b.RequestId, id, digest[:])
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				var same bool
				if err := tx.QueryRow(ctx, "SELECT task_id,input_digest=$3 FROM task_publications WHERE teacher_id=$1 AND request_id=$2", teacher, b.RequestId, digest[:]).Scan(&id, &same); err != nil {
					return err
				}
				if !same {
					return errConflict("request_changed", "这份任务已经发布过。")
				}
				out = api.PersonalResult{TaskId: &id, PreviewToken: *b.PreviewToken, Items: []api.PersonalPaper{}}
				return nil
			}
		}
		students, name, err := s.previewRoster(ctx, tx, b.GroupId, b.StudentIds)
		if err != nil {
			return err
		}
		day := now.In(china).AddDate(0, 0, 7).Format(time.DateOnly)
		if b.DueDate != nil {
			day = *b.DueDate
		}
		last, err := localDay(day, china)
		if err != nil {
			return err
		}
		due := last.AddDate(0, 0, 1)
		if !due.After(now) {
			return errBadRequest("截止日期不能早于今天。")
		}
		b.DueDate = &day
		out, err = s.personalPapers(ctx, tx, students, b, now)
		if err != nil || b.PreviewToken == nil {
			return err
		}
		if out.PreviewToken != *b.PreviewToken {
			return errConflict("preview_changed", "词单已变化，请重新预览。")
		}
		_, err = tx.Exec(ctx, `INSERT INTO learning_tasks(id,teacher_id,group_id,group_name,assigned_at,due_at,rank_enabled,pace,shuffle,weak_word_count) VALUES($1,$2,$3,$4,$5,$6,false,$7,$8,$9)`, id, teacher, b.GroupId, name, now, due, b.Pace, b.Shuffle, b.Count)
		if err != nil {
			return err
		}
		out.TaskId = &id
		return savePersonal(ctx, tx, id, out.Items, b.Pace, now, &due)
	})
	return api.PersonalDictation200JSONResponse(out), err
}
