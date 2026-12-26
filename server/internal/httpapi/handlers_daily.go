package httpapi

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

func (s *Server) UpdateDailyDefaults(ctx context.Context, req api.UpdateDailyDefaultsRequestObject) (api.UpdateDailyDefaultsResponseObject, error) {
	size := req.Body.DictationSize
	if size != 0 && size != 5 && size != 10 {
		return nil, errBadRequest("课后听写推荐可关闭，或选择 5 个词、10 个词。")
	}
	saved, err := s.q.UpdateDailyDefaults(ctx, db.UpdateDailyDefaultsParams{
		ID: mustTeacher(ctx), PreviewFirst: req.Body.PreviewFirst, DictationSize: int32(size),
	})
	if err != nil {
		return nil, err
	}
	return api.UpdateDailyDefaults200JSONResponse{PreviewFirst: saved.PreviewFirst, DictationSize: int(saved.DictationSize)}, nil
}

// A check-in is a teacher's attendance mark, not evidence of an app login.
// Reject a stale dashboard instead of silently marking a different school day.
func (s *Server) SetCheckin(ctx context.Context, req api.SetCheckinRequestObject) (api.SetCheckinResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	now := s.now()
	today := mastery.LocalDate(now, s.mp.Location)
	if _, err := time.Parse(time.DateOnly, req.Body.Day); err != nil {
		return nil, errBadRequest("签到日期格式不正确。")
	}
	if req.Body.Day != today.String() {
		return nil, errConflict("day_changed", "日期已变化，请刷新后再试。")
	}
	if req.Body.CheckedIn {
		err = s.q.CheckInStudent(ctx, db.CheckInStudentParams{TeacherID: st.TeacherID, StudentID: st.ID, LocalDay: pgDate(today), CheckedInAt: now})
	} else {
		err = s.q.UndoStudentCheckin(ctx, db.UndoStudentCheckinParams{TeacherID: st.TeacherID, StudentID: st.ID, LocalDay: pgDate(today)})
	}
	return api.SetCheckin204Response{}, err
}

type dailyStudentRow struct {
	api.DailyStudent
	student    db.Student
	grants     grantSet
	finished   map[string]bool
	hasPending bool
	seen       map[string]bool
}

func (s *Server) GetDaily(ctx context.Context, _ api.GetDailyRequestObject) (api.GetDailyResponseObject, error) {
	teacher := mustTeacher(ctx)
	now := s.now()
	today := mastery.LocalDate(now, s.mp.Location)
	start, end := today.Midnight(s.mp.Location), today.AddDays(1).Midnight(s.mp.Location)
	out := api.DailyDashboard{Day: today.String(), Timezone: s.mp.Location.String(), GeneratedAt: now, Students: []api.DailyStudent{}, WeakWords: []api.WeakWord{}}

	// Keep one snapshot across the fixed number of batch queries. A new
	// assignment or deletion must not change the roster halfway through.
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := s.q.WithTx(tx)
	defaults, err := q.GetDailyDefaults(ctx, teacher)
	if err != nil {
		return nil, err
	}
	out.Defaults = api.DailyDefaults{PreviewFirst: defaults.PreviewFirst, DictationSize: int(defaults.DictationSize)}
	students, err := q.ListStudentsForTeacher(ctx, db.ListStudentsForTeacherParams{TeacherID: teacher})
	if err != nil {
		return nil, err
	}
	rows := make(map[uuid.UUID]*dailyStudentRow, len(students))
	for _, st := range students {
		rows[st.ID] = &dailyStudentRow{
			student: st, grants: grantSet{}, finished: map[string]bool{}, seen: map[string]bool{},
			DailyStudent: api.DailyStudent{StudentId: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName,
				GroupIds: []uuid.UUID{}, CheckinDays: []string{}, Words: []string{}, Tasks: []api.DailyTask{}, LaterTasks: []api.DailyTask{}},
		}
	}
	groups, err := q.ListGroupMembershipsForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	for _, g := range groups {
		if r := rows[g.StudentID]; r != nil {
			r.GroupIds = append(r.GroupIds, g.GroupID)
		}
	}
	marks, err := q.TeacherCheckins(ctx, db.TeacherCheckinsParams{TeacherID: teacher, FirstDay: pgDate(today.AddDays(-29)), Today: pgDate(today)})
	if err != nil {
		return nil, err
	}
	for _, m := range marks {
		if r := rows[m.StudentID]; r != nil {
			day := m.LocalDay.Time.Format(time.DateOnly)
			r.CheckinDays = append(r.CheckinDays, day)
			if day == out.Day {
				r.CheckedInAt = &m.CheckedInAt
			}
		}
	}
	grants, err := q.ListBookGrantsForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	for _, g := range grants {
		if s.content.VisibleBook(g.BookID) {
			rows[g.StudentID].grants[g.BookID] = g
		}
	}
	completed, err := q.CompletedUnitsForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	for _, u := range completed {
		rows[u.StudentID].finished[u.UnitID] = true
	}

	tasks, err := q.TeacherDailyTasks(ctx, teacher)
	if err != nil {
		return nil, err
	}
	for _, task := range tasks {
		r := rows[task.StudentID]
		todayTask := belongsToDay(task, start, end)
		if !todayTask && task.CompletedAt != nil {
			continue
		}
		title := task.Label
		switch task.Kind {
		case "unit":
			if u, ok := s.content.Unit(task.TaskID); ok {
				title = u.Title
			}
		case "test":
			title = s.bookName(r.student.TextbookID, task.Label) + "毕业测试"
		}
		done := task.CompletedAt != nil
		if !done {
			r.hasPending = true
		}
		item := api.DailyTask{Id: task.TaskID, Kind: task.Kind, Title: title, DueAt: task.DueAt,
			Done: done, Started: task.Started || done, PendingReview: task.PendingReview, Overdue: !done && task.DueAt != nil && task.DueAt.Before(now)}
		if todayTask {
			r.Tasks = append(r.Tasks, item)
		} else {
			r.LaterTasks = append(r.LaterTasks, item)
		}
	}
	times, err := q.TeacherStudyTimes(ctx, db.TeacherStudyTimesParams{TeacherID: teacher, Today: start, NextDay: end})
	if err != nil {
		return nil, err
	}
	for _, t := range times {
		rows[t.StudentID].StudyMs = t.StudyMs
	}
	practice, err := q.TeacherDailyPractice(ctx, db.TeacherDailyPracticeParams{TeacherID: teacher, FirstDay: today.AddDays(-6).Midnight(s.mp.Location), Today: start, NextDay: end})
	if err != nil {
		return nil, err
	}
	reviews, err := q.TeacherDailyReviewCounts(ctx, db.TeacherDailyReviewCountsParams{TeacherID: teacher, Today: pgDate(today)})
	if err != nil {
		return nil, err
	}
	states, err := q.TeacherDailyStates(ctx, db.TeacherDailyStatesParams{TeacherID: teacher, Cooldown: now.AddDate(0, 0, -7)})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	out.WeakWords = s.dailyWords(rows, practice)
	s.addDailyReviews(rows, reviews, states, now, out.Day)
	for _, st := range students {
		r := rows[st.ID]
		// A current assignment takes precedence, even if its deadline is later.
		if !r.hasPending {
			book := s.effectiveBook(st, r.grants)
			units, name, _ := s.bookUnits(st.TextbookID, book)
			for _, u := range units {
				if !r.finished[u.ID] {
					r.Recommendation = &api.DailyRecommendation{UnitId: u.ID, Title: u.Title, Reason: "这是《" + name + "》中第一个还没完成的单元。"}
					break
				}
			}
		}
		out.Students = append(out.Students, r.DailyStudent)
	}
	return api.GetDaily200JSONResponse(out), nil
}

// A teacher view must never create or reset the student's review list. Estimate
// it using the student's own scheduler until they have a fixed list for today.
func (s *Server) addDailyReviews(rows map[uuid.UUID]*dailyStudentRow, reviews []db.TeacherDailyReviewCountsRow, states []db.TeacherDailyStatesRow, now time.Time, day string) {
	for _, review := range reviews {
		r := rows[review.StudentID]
		r.ReviewDone = int(review.Done)
		r.ReviewRemaining = int(review.Planned - review.Done)
	}
	// Group by index so we build only one student's selection input at a time.
	byStudent := map[uuid.UUID][]int{}
	for i := range states {
		w := &states[i].WordState
		if w.NeedsRelearn && w.GraduatedAt == nil {
			rows[w.StudentID].RelearnCount++
		}
		byStudent[w.StudentID] = append(byStudent[w.StudentID], i)
	}
	for id, r := range rows {
		if indexes := byStudent[id]; len(indexes) > 0 {
			words := make([]db.DictationCandidatesRow, len(indexes))
			for i, idx := range indexes {
				words[i].WordState = states[idx].WordState
				if states[idx].RecentCorrect {
					words[i].RecentCorrect = 1
				}
			}
			if tb, ok := s.content.Textbook(r.student.TextbookID); ok {
				r.DictationEligible = len(selectDictationWords(tb, slices.Collect(maps.Values(r.grants)), words, 50, now, s.mp))
			}
			if r.ReviewDone+r.ReviewRemaining == 0 {
				ms := make([]mastery.State, len(words))
				for i, w := range words {
					ms[i] = toMastery(w.WordState)
				}
				items, _ := mastery.BuildDailyReview(ms, now, s.mp)
				r.ReviewRemaining = len(items)
			}
		}
		if total := r.ReviewDone + r.ReviewRemaining; total > 0 {
			task := api.DailyTask{Kind: "review", Id: day, Title: fmt.Sprintf("今日复习 · %d 个词", total),
				Started: r.ReviewDone > 0, Done: r.ReviewRemaining == 0}
			r.Tasks = append([]api.DailyTask{task}, r.Tasks...)
			r.hasPending = r.hasPending || !task.Done
		}
	}
}

// Include open tasks without a future deadline, work finished today (even
// early), and already-finished work assigned or due today. A pending teacher
// review is complete from the child's perspective.
func belongsToDay(t db.TeacherDailyTasksRow, start, end time.Time) bool {
	inDay := func(at time.Time) bool { return !at.Before(start) && at.Before(end) }
	if t.CompletedAt != nil && inDay(*t.CompletedAt) {
		return true
	}
	if t.DueAt != nil && !t.DueAt.Before(end) {
		return false
	}
	return t.CompletedAt == nil || inDay(t.AssignedAt) || t.DueAt != nil && inDay(*t.DueAt)
}

// Revision units can repeat the same word under different IDs. A student is
// counted once per spelling and meaning, and at most once as having missed it.
func (s *Server) dailyWords(rows map[uuid.UUID]*dailyStudentRow, practice []db.TeacherDailyPracticeRow) []api.WeakWord {
	type key struct{ spelling, zh string }
	type tally struct {
		api.WeakWord
		students map[uuid.UUID]bool
	}
	totals := map[key]*tally{}
	for _, p := range practice {
		if p.WordID == nil {
			continue
		}
		word, ok := s.testWord(p.UnitID, *p.WordID)
		if !ok {
			continue
		}
		form := spelling.Normalize(word.Text)
		r := rows[p.StudentID]
		if p.SeenToday && !r.seen[form] {
			r.seen[form] = true
			r.Words = append(r.Words, word.Text)
		}
		if !p.Attempted {
			continue
		}
		k := key{form, word.Zh}
		t := totals[k]
		if t == nil {
			t = &tally{WeakWord: api.WeakWord{Text: word.Text, Zh: word.Zh}, students: map[uuid.UUID]bool{}}
			totals[k] = t
		}
		missed, seen := t.students[p.StudentID]
		if !seen {
			t.Attempted++
		}
		if !missed && p.Missed {
			t.Missed++
		}
		t.students[p.StudentID] = missed || p.Missed
	}
	out := []api.WeakWord{}
	for _, t := range totals {
		if t.Missed > 0 {
			out = append(out, t.WeakWord)
		}
	}
	slices.SortFunc(out, func(a, b api.WeakWord) int {
		return cmp.Or(cmp.Compare(b.Missed, a.Missed), cmp.Compare(a.Attempted, b.Attempted), cmp.Compare(a.Text, b.Text), cmp.Compare(a.Zh, b.Zh))
	})
	return out
}
