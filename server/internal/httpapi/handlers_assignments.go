package httpapi

import (
	"context"
	"sort"
	"time"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Assignments are per student (SPEC 8.3, decisions.md #66): the teacher picks a unit and ticks
// students; one row per (student, unit). Students see their own rows on the home page.

func (s *Server) CreateAssignment(ctx context.Context, req api.CreateAssignmentRequestObject) (api.CreateAssignmentResponseObject, error) {
	teacher := mustTeacher(ctx)
	u, ok := s.content.Unit(req.Body.UnitId)
	if !ok {
		return nil, errBadRequest("没有这个单元。")
	}
	sts, err := s.ownStudents(ctx, req.Body.StudentIds)
	if err != nil {
		return nil, err
	}
	for _, st := range sts {
		if st.TextbookID != u.TextbookID {
			return nil, errBadRequest("这个单元不属于“" + st.DisplayName + "”使用的教材。")
		}
	}
	var out api.AssignmentCreateResult
	err = s.tx(ctx, func(q *db.Queries) error {
		for _, st := range sts {
			id := uuid.New()
			n, err := q.CreateStudentAssignment(ctx, db.CreateStudentAssignmentParams{ID: id, StudentID: st.ID, UnitID: u.ID, DueAt: req.Body.DueAt, AssignedBy: teacher})
			if err != nil {
				return err
			}
			if n == 1 {
				out.Created++
			} else {
				out.Skipped++
			}
			// assigning a unit of a book the student doesn't have grants the book (decisions.md #75)
			var asg *uuid.UUID
			if n == 1 {
				asg = &id
			}
			g, err := s.grantBooks(ctx, q, st.ID, teacher, []string{u.BookID}, "assignment", asg)
			if err != nil {
				return err
			}
			out.Granted += g
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return api.CreateAssignment200JSONResponse(out), nil
}

func (s *Server) DeleteStudentAssignment(ctx context.Context, req api.DeleteStudentAssignmentRequestObject) (api.DeleteStudentAssignmentResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	tag, err := s.pool.Exec(ctx, `WITH old AS (
 DELETE FROM student_assignments WHERE student_id=$1 AND unit_id=$2 AND assigned_by=$3 RETURNING id
 ), withdrawn AS (UPDATE learning_tasks t SET cancelled_at=coalesce(t.cancelled_at,$4) FROM old
 WHERE t.id=old.id AND t.legacy AND t.teacher_id=$3)
 SELECT id FROM old`, st.ID, req.UnitId, mustTeacher(ctx), s.now())
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, errNotFound("任务")
	}
	return api.DeleteStudentAssignment204Response{}, nil
}

// ListAssignments summarises the teacher's assignments per unit.
func (s *Server) ListAssignments(ctx context.Context, _ api.ListAssignmentsRequestObject) (api.ListAssignmentsResponseObject, error) {
	rows, err := s.q.ListAssignmentStatusForTeacher(ctx, mustTeacher(ctx))
	if err != nil {
		return nil, err
	}
	byUnit := map[string]*api.Assignment{}
	dues := map[string]map[time.Time]bool{}
	for _, r := range rows {
		a := byUnit[r.UnitID]
		if a == nil {
			a = &api.Assignment{UnitId: r.UnitID, FirstAssignedAt: r.CreatedAt, LastAssignedAt: r.CreatedAt, DueDates: []time.Time{}}
			if u, ok := s.content.Unit(r.UnitID); ok {
				a.UnitTitle, a.BookId, a.BookName = &u.Title, &u.BookID, &u.BookName
			}
			byUnit[r.UnitID] = a
			dues[r.UnitID] = map[time.Time]bool{}
		}
		if r.CreatedAt.Before(a.FirstAssignedAt) {
			a.FirstAssignedAt = r.CreatedAt
		}
		if r.CreatedAt.After(a.LastAssignedAt) {
			a.LastAssignedAt = r.CreatedAt
		}
		if r.DueAt != nil && !dues[r.UnitID][r.DueAt.UTC()] {
			dues[r.UnitID][r.DueAt.UTC()] = true
			a.DueDates = append(a.DueDates, r.DueAt.UTC())
		}
		addCount(&a.Counts, r.Status)
	}
	out := api.AssignmentList{Items: []api.Assignment{}}
	for _, a := range byUnit {
		sort.Slice(a.DueDates, func(i, j int) bool { return a.DueDates[i].Before(a.DueDates[j]) })
		out.Items = append(out.Items, *a)
	}
	sort.Slice(out.Items, func(i, j int) bool {
		if !out.Items[i].LastAssignedAt.Equal(out.Items[j].LastAssignedAt) {
			return out.Items[i].LastAssignedAt.After(out.Items[j].LastAssignedAt)
		}
		return out.Items[i].UnitId < out.Items[j].UnitId
	})
	return api.ListAssignments200JSONResponse(out), nil
}

func addCount(c *api.AssignmentCompletionCounts, status string) {
	c.Total++
	switch status {
	case "completed":
		c.Completed++
	case "in_progress":
		c.InProgress++
	default:
		c.NotStarted++
	}
}
