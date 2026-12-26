package httpapi

import (
	"context"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
	"github.com/houx15/vocab-builder/server/internal/spelling"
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

// GetUnitDashboard: for one unit, every student of the teacher (optionally of one group) who was
// assigned the unit or has started it — completion + the student × word status grid (SPEC 8.4).
func (s *Server) GetUnitDashboard(ctx context.Context, req api.GetUnitDashboardRequestObject) (api.GetUnitDashboardResponseObject, error) {
	teacher := mustTeacher(ctx)
	u, ok := s.content.Unit(req.UnitId)
	if !ok {
		return nil, errNotFound("单元")
	}
	if req.Params.GroupId != nil {
		if _, err := s.ownGroup(ctx, *req.Params.GroupId); err != nil {
			return nil, err
		}
	}
	now := s.now()
	all, err := s.q.ListStudentsForTeacher(ctx, db.ListStudentsForTeacherParams{TeacherID: teacher, GroupID: req.Params.GroupId})
	if err != nil {
		return nil, err
	}
	asg, err := s.q.ListAssignmentsForTeacherUnit(ctx, db.ListAssignmentsForTeacherUnitParams{TeacherID: teacher, UnitID: u.ID})
	if err != nil {
		return nil, err
	}
	assigned := map[uuid.UUID]db.StudentAssignment{}
	for _, a := range asg {
		assigned[a.StudentID] = a
	}
	prog, err := s.q.ListUnitProgressForTeacherUnit(ctx, db.ListUnitProgressForTeacherUnitParams{TeacherID: teacher, UnitID: u.ID})
	if err != nil {
		return nil, err
	}
	progress := map[uuid.UUID]db.UnitProgress{}
	for _, p := range prog {
		progress[p.StudentID] = p
	}
	out := api.UnitDashboard{
		UnitId: u.ID, UnitTitle: &u.Title, BookId: &u.BookID, BookName: &u.BookName, GroupId: req.Params.GroupId,
		GeneratedAt: now, Students: []api.UnitStudentStatus{},
	}
	var students []db.Student
	for _, st := range all {
		a, isAssigned := assigned[st.ID]
		p, hasProgress := progress[st.ID]
		started := hasProgress && p.Status != "not_started"
		if !isAssigned && !started {
			continue
		}
		students = append(students, st)
		row := api.UnitStudentStatus{
			StudentId: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, CurrentBookId: st.CurrentBookID,
			Assigned: isAssigned, Status: api.UnitProgressStatusNotStarted,
		}
		if isAssigned {
			row.AssignedAt, row.DueAt = &a.CreatedAt, a.DueAt
		}
		if hasProgress {
			row.Status, row.StartedAt, row.CompletedAt, row.TimeSpentMs = api.UnitProgressStatus(p.Status), p.StartedAt, p.CompletedAt, p.TimeSpentMs
		}
		addCount(&out.Counts, string(row.Status))
		out.Students = append(out.Students, row)
	}

	grid, err := s.wordGrid(ctx, u, students, now)
	if err != nil {
		return nil, err
	}
	out.WordGrid = grid
	return api.GetUnitDashboard200JSONResponse(out), nil
}

// GetStudentProgress: one student's detail page (SPEC 8.4 P1 #3).
func (s *Server) GetStudentProgress(ctx context.Context, req api.GetStudentProgressRequestObject) (api.GetStudentProgressResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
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
	grants, err := s.grantsOf(ctx, s.q, st.ID)
	if err != nil {
		return nil, err
	}
	view, err := s.displayBank(ctx, st, grants, states, now)
	if err != nil {
		return nil, err
	}
	units, err := s.unitProgressList(st.TextbookID, grants, states, progress, now, view)
	if err != nil {
		return nil, err
	}
	books, err := s.studentBookDetails(ctx, st, grants, states, now, view)
	if err != nil {
		return nil, err
	}
	tests, err := s.studentTestSummaries(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	assignments, err := s.studentAssignments(ctx, st.ID, units)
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
	cal, err := s.reviewCalendar(ctx, st.ID, states, now)
	if err != nil {
		return nil, err
	}
	dto, err := s.studentDTOWithGroups(ctx, st)
	if err != nil {
		return nil, err
	}
	out := api.StudentProgressDetail{Student: dto, Books: books, BookTests: tests, Units: units, Assignments: assignments, WordStates: []api.WordState{}, RecentAttempts: []api.AttemptRecord{}, ReviewHistory: []api.ReviewDay{}}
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
	for _, d := range cal {
		out.ReviewHistory = append(out.ReviewHistory, api.ReviewDay{Date: apiDate(d.Date), PlannedCount: d.Planned, CompletedCount: d.Completed, Status: api.ReviewDayStatus(d.Status)})
	}
	return api.GetStudentProgress200JSONResponse(out), nil
}

func apiDateFromTime(t time.Time) api.LocalDate {
	return api.LocalDate{Time: time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)}
}

// reviewCalendar reconstructs the last 30 calendar days of review work, including days the
// child never opened the app (see mastery.ReviewCalendar).
func (s *Server) reviewCalendar(ctx context.Context, studentID uuid.UUID, states []db.WordState, now time.Time) ([]mastery.ReviewDay, error) {
	const days = 30
	loc := s.mp.Location
	today := mastery.LocalDate(now, loc)
	// lists from before the window still tell us when a gap inside the window started
	rows, err := s.q.ListDailyReviewItemsSince(ctx, db.ListDailyReviewItemsSinceParams{StudentID: studentID, ReviewDate: pgDate(today.AddDays(-2 * days))})
	if err != nil {
		return nil, err
	}
	items := make([]mastery.ReviewListItem, 0, len(rows))
	onToday := map[time.Time]bool{}
	for _, r := range rows {
		t := r.ReviewDate.Time
		d := mastery.Date{Year: t.Year(), Month: t.Month(), Day: t.Day()}
		items = append(items, mastery.ReviewListItem{Date: d, DueAt: r.DueAt, Completed: r.CompletedAt != nil})
		if d == today {
			onToday[r.DueAt] = true
		}
	}
	// words due now that are not on a list yet (today's list not generated)
	var pending []time.Time
	if len(onToday) == 0 {
		for i := range states {
			if mastery.IsDueToday(toMastery(states[i]), now, s.mp) {
				pending = append(pending, *states[i].NextReviewAt)
			}
		}
	}
	return mastery.ReviewCalendar(items, pending, today, days, loc), nil
}

func (s *Server) wordGrid(ctx context.Context, u *content.Unit, students []db.Student, now time.Time) (api.WordGrid, error) {
	readers, err := s.readBooks(ctx, s.q, students)
	if err != nil {
		return api.WordGrid{}, err
	}
	// Keep cross-book evidence for this unit without loading an entire
	// class's lifetime of unrelated answers for each grid.
	wanted := map[lexeme]bool{}
	for _, w := range u.Words {
		wanted[lexeme{spelling.Normalize(w.Text), w.Zh}] = true
	}
	ids := []string{}
	if tb, ok := s.content.Textbook(u.TextbookID); ok {
		for _, edition := range tb.Units {
			for _, w := range edition.Words {
				if wanted[lexeme{spelling.Normalize(w.Text), w.Zh}] {
					ids = append(ids, w.ID)
				}
			}
		}
	}
	banks, err := s.readBanks(ctx, readers, now, bankScope{wordIDs: ids})
	if err != nil {
		return api.WordGrid{}, err
	}
	grid := api.WordGrid{UnitId: u.ID, Words: []api.WordGridColumn{}, Rows: []api.WordGridRow{}}
	colMastered := make([]int, len(u.Words))
	for _, st := range students {
		row := api.WordGridRow{StudentId: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, Cells: []api.WordStatus{}}
		current := make([]api.WordGridRowCurrent, 0, len(u.Words))
		row.Current = &current
		for j, w := range u.Words {
			status := api.WordGridRowCurrent("not_started")
			k := lexeme{spelling.Normalize(w.Text), w.Zh}
			legacy := banks[st.ID].display(k, api.WordStatusNotStarted)
			if r := banks[st.ID][k]; r != nil {
				status = api.WordGridRowCurrent(r.Status)
				if r.Status == "mastered" {
					row.MasteredCount++
					colMastered[j]++
				}
			}
			current = append(current, status)
			row.Cells = append(row.Cells, legacy)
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
	grid.OverallMasteryRatio = ratio(total, len(students)*len(u.Words))

	return grid, nil
}

func (s *Server) TaskWordGrid(ctx context.Context, req api.TaskWordGridRequestObject) (api.TaskWordGridResponseObject, error) {
	teacher := mustTeacher(ctx)
	rows, err := s.pool.Query(ctx, `SELECT r.student_id FROM task_recipients r JOIN learning_tasks t ON t.id=r.task_id
 WHERE t.teacher_id=$1 AND t.id=$2 AND EXISTS(SELECT 1 FROM task_modules m WHERE m.task_id=t.id AND m.unit_id=$3)`, teacher, req.Id, req.UnitId)
	if err != nil {
		return nil, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return nil, err
	}
	u, ok := s.content.Unit(req.UnitId)
	if !ok || len(ids) == 0 {
		return nil, errNotFound("任务单元")
	}
	students, err := s.q.ListStudentsForTeacherByIDs(ctx, db.ListStudentsForTeacherByIDsParams{TeacherID: teacher, Ids: ids})
	if err != nil {
		return nil, err
	}
	if len(students) == 0 {
		return nil, errNotFound("任务")
	}
	grid, err := s.wordGrid(ctx, u, students, s.now())
	return api.TaskWordGrid200JSONResponse(grid), err
}
