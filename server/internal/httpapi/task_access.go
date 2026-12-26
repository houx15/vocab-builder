package httpapi

import (
	"context"
	"reflect"

	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

func (s *Server) accessMatrix(ctx context.Context) (api.AccessMatrix, error) {
	out := api.AccessMatrix{Students: []api.AccessRow{}}
	teacher := mustTeacher(ctx)
	students, err := s.q.ListStudentsForTeacher(ctx, db.ListStudentsForTeacherParams{TeacherID: teacher})
	if err != nil {
		return out, err
	}
	grants, err := s.grantsByStudent(ctx, teacher)
	if err != nil {
		return out, err
	}
	for _, st := range students {
		g := grantSet{}
		ids := []string{}
		for _, r := range grants[st.ID] {
			g[r.BookID] = r
			ids = append(ids, r.BookID)
		}
		out.Students = append(out.Students, api.AccessRow{StudentId: st.ID, BookIds: ids, CurrentBookId: s.effectiveBook(st, g)})
	}
	return out, nil
}

func (s *Server) GetBookAccess(ctx context.Context, _ api.GetBookAccessRequestObject) (api.GetBookAccessResponseObject, error) {
	out, err := s.accessMatrix(ctx)
	return api.GetBookAccess200JSONResponse(out), err
}

func (s *Server) ChangeBookAccess(ctx context.Context, req api.ChangeBookAccessRequestObject) (api.ChangeBookAccessResponseObject, error) {
	b := req.Body
	classRevoke := b.GroupId != nil && b.Action == "revoke"
	preview := b.Preview != nil && *b.Preview
	if !classRevoke && (preview || b.Confirm != nil || b.IncludeShared != nil) {
		return nil, errBadRequest("仅整班收回时可预览。")
	}
	var effects []api.RevocationEffect
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		students, _, err := roster(ctx, tx, b.GroupId, b.StudentIds)
		if err != nil {
			return err
		}
		q := db.New(tx)
		if classRevoke {
			effects, err = s.revocationEffects(ctx, tx, students, *b)
			if err != nil || preview {
				return err
			}
			if b.Confirm == nil || !reflect.DeepEqual(effects, *b.Confirm) {
				return errConflict("preview_changed", "请重新核对收回名单。")
			}
			for _, effect := range effects {
				if effect.Blocked != "" {
					return errConflict(effect.Blocked, effect.DisplayName+" 的教材有学习记录、任务或是最后一册，无法收回。")
				}
				if !effect.LosesAccess {
					if _, err := tx.Exec(ctx, "DELETE FROM book_grant_sources WHERE student_id=$1 AND book_id=$2 AND group_id=$3", effect.StudentId, effect.BookId, b.GroupId); err != nil {
						return err
					}
					continue
				}
				st, err := q.GetActiveStudentByID(ctx, effect.StudentId)
				if err != nil {
					return err
				}
				if err := s.revokeBook(ctx, q, mustTeacher(ctx), st, effect.BookId); err != nil {
					return err
				}
			}
			return nil
		}
		for _, st := range students {
			books, err := s.validBooks(st.TextbookID, b.BookIds)
			if err != nil {
				return err
			}
			if b.Action == "grant" {
				if _, err = s.grantFrom(ctx, q, st.ID, mustTeacher(ctx), books, "teacher", nil, b.GroupId); err != nil {
					return err
				}
				continue
			}
			for _, book := range books {
				granted, err := q.HasBookGrant(ctx, db.HasBookGrantParams{StudentID: st.ID, BookID: book})
				if err != nil {
					return err
				}
				if !granted {
					continue
				}
				if err = s.revokeBook(ctx, q, mustTeacher(ctx), st, book); err != nil {
					return err
				}
				st, err = q.GetActiveStudentByID(ctx, st.ID)
				if err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	out, err := s.accessMatrix(ctx)
	if classRevoke {
		out.Effects = &effects
	}
	return api.ChangeBookAccess200JSONResponse(out), err
}

// Re-evaluate the same preview with student rows locked before applying it.
// A personal or other-class grant survives unless explicitly included.
func (s *Server) revocationEffects(ctx context.Context, tx pgx.Tx, students []db.Student, b api.AccessChange) ([]api.RevocationEffect, error) {
	q := db.New(tx)
	out := []api.RevocationEffect{}
	for _, st := range students {
		books, err := s.validBooks(st.TextbookID, b.BookIds)
		if err != nil {
			return nil, err
		}
		grants, err := s.grantsOf(ctx, q, st.ID)
		if err != nil {
			return nil, err
		}
		used, err := s.booksWithRecords(ctx, q, st.ID, true)
		if err != nil {
			return nil, err
		}
		remaining := len(grants)
		for _, book := range books {
			if _, ok := grants[book]; !ok {
				continue
			}
			effect := api.RevocationEffect{StudentId: st.ID, DisplayName: st.DisplayName, BookId: book}
			var fromClass bool
			err := tx.QueryRow(ctx, `SELECT count(*) FILTER(WHERE group_id=$3)>0,
    count(*) FILTER(WHERE group_id IS NULL)>0 OR count(*)=0,
    coalesce(array_agg(group_id ORDER BY group_id) FILTER(WHERE group_id<>$3),'{}'::uuid[])
    FROM book_grant_sources WHERE student_id=$1 AND book_id=$2`, st.ID, book, b.GroupId).Scan(&fromClass, &effect.Direct, &effect.OtherGroupIds)
			if err != nil {
				return nil, err
			}
			effect.LosesAccess = (fromClass && !effect.Direct && len(effect.OtherGroupIds) == 0) || (b.IncludeShared != nil && *b.IncludeShared)
			if effect.LosesAccess {
				switch {
				case used[book]:
					effect.Blocked = "grant_locked"
				case remaining <= 1:
					effect.Blocked = "last_book"
				default:
					remaining--
				}
				if effect.Blocked != "" {
					effect.LosesAccess = false
				}
			}
			out = append(out, effect)
		}
	}
	return out, nil
}
