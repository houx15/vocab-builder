package httpapi

import (
	"context"
	"math"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

func ratio(n, total int) float64 {
	if total == 0 {
		return 0
	}
	return math.Round(float64(n)/float64(total)*1000) / 1000
}

// countsAsMastered: graduated words are shown as mastered to teachers (SPEC 7.1).
func countsAsMastered(st api.WordStatus) bool {
	return st == api.WordStatusMastered || st == api.WordStatusGraduated
}

// GetClassDashboard: assignment completion + the student × word status grid (SPEC 8.4 P1).
func (s *Server) GetClassDashboard(ctx context.Context, req api.GetClassDashboardRequestObject) (api.GetClassDashboardResponseObject, error) {
	c, err := s.ownClass(ctx, req.ClassId)
	if err != nil {
		return nil, err
	}
	now := s.now()
	students, err := s.q.ListStudentsInClass(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	out := api.ClassDashboard{ClassId: c.ID, GeneratedAt: now, Assignments: []api.AssignmentCompletion{}, UnitId: req.Params.UnitId}

	asg, err := s.q.ListAssignmentsForClass(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	for _, a := range asg {
		dto, err := s.assignmentDTO(ctx, a, len(students))
		if err != nil {
			return nil, err
		}
		prog, err := s.q.ListUnitProgressForClassUnit(ctx, db.ListUnitProgressForClassUnitParams{ClassID: c.ID, UnitID: a.UnitID})
		if err != nil {
			return nil, err
		}
		byStudent := map[[16]byte]db.UnitProgress{}
		for _, p := range prog {
			byStudent[p.StudentID] = p
		}
		ac := api.AssignmentCompletion{Assignment: dto, Students: []api.StudentAssignmentStatus{}}
		for _, st := range students {
			row := api.StudentAssignmentStatus{StudentId: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, Status: api.UnitProgressStatusNotStarted}
			if p, ok := byStudent[st.ID]; ok {
				row.Status, row.StartedAt, row.CompletedAt, row.TimeSpentMs = api.UnitProgressStatus(p.Status), p.StartedAt, p.CompletedAt, p.TimeSpentMs
			}
			ac.Students = append(ac.Students, row)
		}
		out.Assignments = append(out.Assignments, ac)
	}

	if req.Params.UnitId != nil {
		u, ok := s.content.Unit(*req.Params.UnitId)
		if !ok || u.TextbookID != c.TextbookID {
			return nil, errNotFound("单元")
		}
		states, err := s.q.ListWordStatesForClassUnit(ctx, db.ListWordStatesForClassUnitParams{ClassID: c.ID, UnitID: u.ID})
		if err != nil {
			return nil, err
		}
		type key struct {
			student [16]byte
			word    string
		}
		byKey := map[key]*db.WordState{}
		for i := range states {
			byKey[key{states[i].StudentID, states[i].WordID}] = &states[i]
		}
		grid := api.WordGrid{UnitId: u.ID, Words: []api.WordGridColumn{}, Rows: []api.WordGridRow{}}
		colMastered := make([]int, len(u.Words))
		for _, st := range students {
			row := api.WordGridRow{StudentId: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, Cells: []api.WordStatus{}}
			for j, w := range u.Words {
				status := s.wordStateDTO(byKey[key{st.ID, w.ID}], w.ID, u.ID, now).Status
				row.Cells = append(row.Cells, status)
				if countsAsMastered(status) {
					row.MasteredCount++
					colMastered[j]++
				}
			}
			row.MasteryRatio = ratio(row.MasteredCount, len(u.Words))
			grid.Rows = append(grid.Rows, row)
		}
		total := 0
		for j, w := range u.Words {
			zh := w.Zh
			grid.Words = append(grid.Words, api.WordGridColumn{WordId: w.ID, Text: w.Text, Zh: &zh, MasteredCount: colMastered[j], MasteryRatio: ratio(colMastered[j], len(students))})
			total += colMastered[j]
		}
		grid.ClassMasteryRatio = ratio(total, len(students)*len(u.Words))
		out.WordGrid = &grid
	}
	return api.GetClassDashboard200JSONResponse(out), nil
}

// GetStudentProgress: one student's detail page (SPEC 8.4 P1 #3).
func (s *Server) GetStudentProgress(ctx context.Context, req api.GetStudentProgressRequestObject) (api.GetStudentProgressResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	c, err := s.q.GetClassByID(ctx, st.ClassID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	states, err := s.q.ListWordStatesForStudent(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	progress, err := s.q.ListUnitProgressForStudent(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	units, err := s.unitProgressList(c.TextbookID, states, progress, now)
	if err != nil {
		return nil, err
	}
	limit := 50
	if req.Params.RecentAttemptsLimit != nil {
		limit = max(1, min(500, *req.Params.RecentAttemptsLimit))
	}
	recent, err := s.q.ListRecentAttempts(ctx, db.ListRecentAttemptsParams{StudentID: st.ID, Limit: int32(limit)})
	if err != nil {
		return nil, err
	}
	hist, err := s.q.ReviewHistory(ctx, db.ReviewHistoryParams{StudentID: st.ID, Limit: 30})
	if err != nil {
		return nil, err
	}
	out := api.StudentProgressDetail{Student: studentDTO(st), Units: units, WordStates: []api.WordState{}, RecentAttempts: []api.AttemptRecord{}, ReviewHistory: []api.ReviewDay{}}
	for i := range states {
		out.WordStates = append(out.WordStates, s.wordStateDTO(&states[i], states[i].WordID, states[i].UnitID, now))
	}
	for _, p := range progress {
		out.TotalTimeSpentMs += p.TimeSpentMs
	}
	for _, a := range recent {
		hints := int(a.HintsUsed)
		rec := api.AttemptRecord{
			Id: a.ID, WordId: a.WordID, UnitId: a.UnitID, Context: api.AttemptContext(a.Context), Activity: api.AttemptActivity(a.Activity),
			Correct: a.Correct, HintsUsed: &hints, ErrorGrapheme: a.ErrorGrapheme, Answer: a.Answer, ClientTs: a.ClientTs, ServerTs: a.ServerTs,
		}
		if a.ErrorBlockIndex != nil {
			v := int(*a.ErrorBlockIndex)
			rec.ErrorBlockIndex = &v
		}
		if a.ResponseMs != nil {
			v := int(*a.ResponseMs)
			rec.ResponseMs = &v
		}
		out.RecentAttempts = append(out.RecentAttempts, rec)
	}
	for _, h := range hist {
		out.ReviewHistory = append(out.ReviewHistory, api.ReviewDay{Date: apiDateFromTime(h.ReviewDate.Time), PlannedCount: int(h.Planned), CompletedCount: int(h.Completed)})
	}
	return api.GetStudentProgress200JSONResponse(out), nil
}

func apiDateFromTime(t time.Time) api.LocalDate {
	return api.LocalDate{Time: time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)}
}
