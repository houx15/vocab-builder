package httpapi

import (
	"context"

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
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		students, _, err := roster(ctx, tx, b.GroupId, b.StudentIds)
		if err != nil {
			return err
		}
		q := db.New(tx)
		for _, st := range students {
			books, err := s.validBooks(st.TextbookID, b.BookIds)
			if err != nil {
				return err
			}
			if b.Action == "grant" {
				if _, err = s.grantBooks(ctx, q, st.ID, mustTeacher(ctx), books, "teacher", nil); err != nil {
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
	return api.ChangeBookAccess200JSONResponse(out), err
}
