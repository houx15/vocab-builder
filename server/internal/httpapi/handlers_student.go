package httpapi

import (
	"context"
	"encoding/json"
	"math"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	openapi_types "github.com/oapi-codegen/runtime/types"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// ---------------------------------------------------------------- state mapping

func toMastery(w db.WordState) mastery.State {
	s := mastery.State{
		WordID: w.WordID, UnitID: w.UnitID, HasMasteredOnce: w.HasMasteredOnce, NextReviewAt: w.NextReviewAt,
		NeedsRelearn: w.NeedsRelearn, LastCorrectAt: w.LastCorrectAt, FirstMasteredAt: w.FirstMasteredAt,
		GraduatedAt: w.GraduatedAt, LapseCount: int(w.LapseCount),
	}
	if w.ReviewStage != nil {
		st := int(*w.ReviewStage)
		s.ReviewStage = &st
	}
	return s
}

func upsertParams(studentID uuid.UUID, s mastery.State) db.UpsertWordStateParams {
	p := db.UpsertWordStateParams{
		StudentID: studentID, WordID: s.WordID, UnitID: s.UnitID, HasMasteredOnce: s.HasMasteredOnce,
		NextReviewAt: s.NextReviewAt, NeedsRelearn: s.NeedsRelearn, LastCorrectAt: s.LastCorrectAt,
		FirstMasteredAt: s.FirstMasteredAt, GraduatedAt: s.GraduatedAt, LapseCount: int32(s.LapseCount),
	}
	if s.ReviewStage != nil {
		st := int32(*s.ReviewStage)
		p.ReviewStage = &st
	}
	return p
}

func (s *Server) wordStateDTO(w *db.WordState, wordID, unitID string, now time.Time) api.WordState {
	if w == nil {
		return api.WordState{WordId: wordID, UnitId: unitID, Status: api.WordStatusNotStarted}
	}
	ms := toMastery(*w)
	updated := w.UpdatedAt
	return api.WordState{
		WordId: w.WordID, UnitId: w.UnitID, Status: api.WordStatus(mastery.StatusOf(&ms, now, s.mp)),
		HasMasteredOnce: w.HasMasteredOnce, ReviewStage: ms.ReviewStage, NextReviewAt: w.NextReviewAt,
		NeedsRelearn: w.NeedsRelearn, LastCorrectAt: w.LastCorrectAt, FirstMasteredAt: w.FirstMasteredAt,
		GraduatedAt: w.GraduatedAt, LapseCount: int(w.LapseCount), UpdatedAt: &updated,
	}
}

func apiDate(d mastery.Date) openapi_types.Date {
	return openapi_types.Date{Time: time.Date(d.Year, time.Month(d.Month), d.Day, 0, 0, 0, 0, time.UTC)}
}

func pgDate(d mastery.Date) pgtype.Date {
	return pgtype.Date{Time: time.Date(d.Year, time.Month(d.Month), d.Day, 0, 0, 0, 0, time.UTC), Valid: true}
}

// studentUnit returns the unit if it belongs to the student's textbook and to a book granted
// to the student (decisions.md #75).
func (s *Server) studentUnit(st db.Student, g grantSet, unitID string) (*content.Unit, bool) {
	u, ok := s.ownedUnit(st, g, unitID)
	return u, ok && !u.Hidden
}

func (s *Server) ownedUnit(st db.Student, g grantSet, unitID string) (*content.Unit, bool) {
	u, ok := s.content.Unit(unitID)
	if !ok || u.TextbookID != st.TextbookID || !g.has(u.BookID) {
		return nil, false
	}
	return u, true
}

// ---------------------------------------------------------------- attempts (SPEC 10.8, 10.10.3)

var validContexts = map[api.AttemptContext]bool{"learn": true, "group_quiz": true, "unit_quiz": true, "review": true, "relearn": true, "practice": true}

func (s *Server) UploadAttemptsBatch(ctx context.Context, req api.UploadAttemptsBatchRequestObject) (api.UploadAttemptsBatchResponseObject, error) {
	if len(req.Body.Attempts) > s.cfg.AttemptsBatchMax {
		return nil, errBadRequest("一次上传的记录太多了。")
	}
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	grants, err := allGrants(ctx, s.q, st.ID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	resp := api.AttemptBatchResponse{
		AcceptedIds: []uuid.UUID{}, DuplicateIds: []uuid.UUID{}, Rejected: []api.RejectedAttempt{}, WordStates: []api.WordState{}, ServerTime: now,
	}
	reject := func(id uuid.UUID, code, msg string) {
		resp.Rejected = append(resp.Rejected, api.RejectedAttempt{Id: id, Code: code, Message: msg})
	}

	type valid struct {
		a    api.Attempt
		unit *content.Unit
	}
	var ok []valid
	touched := map[string]string{} // word id -> unit id (for the response)
	for _, a := range req.Body.Attempts {
		u, inTextbook := s.ownedUnit(st, grants, a.UnitId)
		switch {
		case !inTextbook:
			reject(a.Id, "unit_not_accessible", "这个单元不在你开通的册里。")
			continue
		case a.WordId != nil && !u.KnowsWord(*a.WordId):
			reject(a.Id, "word_not_in_unit", "这个词不属于该单元。")
			continue
		case !validContexts[a.Context]:
			reject(a.Id, "invalid_context", "记录类型不正确。")
			continue
		case a.Activity == api.AttemptActivityBTSpell || a.Activity == api.AttemptActivityDSpell:
			reject(a.Id, "invalid_activity", "听写和毕业测试的作答请在对应的任务中提交。")
			continue
		case a.ClientTs.After(now.Add(10 * time.Minute)):
			reject(a.Id, "invalid_client_ts", "记录时间不正确。")
			continue
		}
		ok = append(ok, valid{a, u})
		if a.WordId != nil {
			touched[*a.WordId] = a.UnitId
		}
	}

	err = s.tx(ctx, func(q *db.Queries) error {
		perWord := map[string][]mastery.Attempt{}
		var reviewDone []mastery.Attempt
		for _, v := range ok {
			a := v.a
			hints := 0
			if a.HintsUsed != nil {
				hints = *a.HintsUsed
			}
			if a.ClientTs.After(now) {
				a.ClientTs = now
			}
			n, err := q.InsertAttempt(ctx, db.InsertAttemptParams{
				ID: a.Id, StudentID: st.ID, WordID: a.WordId, UnitID: a.UnitId, Context: string(a.Context), Activity: string(a.Activity),
				Correct: a.Correct, HintsUsed: int32(hints), ErrorBlockIndex: int32Ptr(a.ErrorBlockIndex), ErrorGrapheme: truncPtr(a.ErrorGrapheme, 32),
				Answer: truncPtr(a.Answer, 200), ResponseMs: int32Ptr(a.ResponseMs), ClientTs: a.ClientTs,
			})
			if err != nil {
				return err
			}
			if n == 0 { // idempotent replay: never re-applied to word state
				resp.DuplicateIds = append(resp.DuplicateIds, a.Id)
				continue
			}
			resp.AcceptedIds = append(resp.AcceptedIds, a.Id)
			// Optional bank practice is history only, even if a daily item is due.
			if a.WordId == nil || a.Context == "practice" {
				continue
			}
			at := a.ClientTs
			ma := mastery.Attempt{WordID: *a.WordId, UnitID: a.UnitId, Context: string(a.Context), Activity: string(a.Activity), Correct: a.Correct, HintsUsed: hints, At: at}
			perWord[*a.WordId] = append(perWord[*a.WordId], ma)
			if a.Context == "review" {
				reviewDone = append(reviewDone, ma)
			}
		}
		if len(perWord) > 0 {
			ids := make([]string, 0, len(perWord))
			for id := range perWord {
				ids = append(ids, id)
			}
			rows, err := q.GetWordStatesForUpdate(ctx, db.GetWordStatesForUpdateParams{StudentID: st.ID, WordIds: ids})
			if err != nil {
				return err
			}
			existing := map[string]db.WordState{}
			for _, r := range rows {
				existing[r.WordID] = r
			}
			for id, atts := range perWord {
				var cur *mastery.State
				if r, has := existing[id]; has {
					m := toMastery(r)
					cur = &m
				}
				next, changed, proof := mastery.ApplyAllWithProof(cur, atts, s.mp)
				if proof != nil {
					if err := s.awardLeaf(ctx, q, st.ID, atts[0].UnitID, id, *proof, false); err != nil {
						return err
					}
				}
				if !changed {
					continue
				}
				if next.UnitID == "" {
					next.UnitID = atts[0].UnitID
				}
				if _, err := q.UpsertWordState(ctx, upsertParams(st.ID, next)); err != nil {
					return err
				}
			}
		}
		for _, ra := range reviewDone {
			d := mastery.LocalDate(ra.At, s.mp.Location)
			if err := q.CompleteDailyReviewItem(ctx, db.CompleteDailyReviewItemParams{StudentID: st.ID, ReviewDate: pgDate(d), WordID: ra.WordID, CompletedAt: &ra.At}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	// latest state of every word mentioned in the batch (server is the source of truth)
	if len(touched) > 0 {
		ids := make([]string, 0, len(touched))
		for id := range touched {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		all, err := s.q.ListWordStatesForStudent(ctx, st.ID)
		if err != nil {
			return nil, err
		}
		byID := map[string]*db.WordState{}
		for i := range all {
			byID[all[i].WordID] = &all[i]
		}
		for _, id := range ids {
			resp.WordStates = append(resp.WordStates, s.wordStateDTO(byID[id], id, touched[id], now))
		}
	}
	return api.UploadAttemptsBatch200JSONResponse(resp), nil
}

func int32Ptr(p *int) *int32 {
	if p == nil {
		return nil
	}
	v := int32(max(math.MinInt32, min(math.MaxInt32, *p)))
	return &v
}

func truncPtr(p *string, n int) *string {
	if p == nil {
		return nil
	}
	v := *p
	if len([]rune(v)) > n {
		v = string([]rune(v)[:n])
	}
	return &v
}

// ---------------------------------------------------------------- daily review (SPEC 7.3)

// ensureDailyReview returns today's fixed review list, generating it on first request.
func (s *Server) ensureDailyReview(ctx context.Context, studentID uuid.UUID, now time.Time) ([]db.DailyReview, mastery.Date, error) {
	today := mastery.LocalDate(now, s.mp.Location)
	rows, err := s.q.ListDailyReview(ctx, db.ListDailyReviewParams{StudentID: studentID, ReviewDate: pgDate(today)})
	if err != nil || len(rows) > 0 {
		rows = slices.DeleteFunc(rows, func(r db.DailyReview) bool {
			u, ok := s.content.Unit(r.UnitID)
			return ok && (u.Hidden || !u.HasWord(r.WordID))
		})
		return rows, today, err
	}
	states, err := s.q.ListWordStatesForStudent(ctx, studentID)
	if err != nil {
		return nil, today, err
	}
	ms := make([]mastery.State, 0, len(states))
	for _, w := range states {
		if u, ok := s.content.Unit(w.UnitID); ok && (u.Hidden || !u.HasWord(w.WordID)) {
			continue
		}
		ms = append(ms, toMastery(w))
	}
	items, total := mastery.BuildDailyReview(ms, now, s.mp)
	if len(items) == 0 {
		return nil, today, nil
	}
	err = s.tx(ctx, func(q *db.Queries) error {
		for i, it := range items {
			if err := q.InsertDailyReviewItem(ctx, db.InsertDailyReviewItemParams{
				StudentID: studentID, ReviewDate: pgDate(today), WordID: it.WordID, UnitID: it.UnitID,
				Position: int32(i), ReviewStage: int32(it.Stage), DueAt: it.DueAt, TotalDue: int32(total),
			}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, today, err
	}
	rows, err = s.q.ListDailyReview(ctx, db.ListDailyReviewParams{StudentID: studentID, ReviewDate: pgDate(today)})
	return rows, today, err
}

func (s *Server) estimatedMinutes(n int) int {
	if n == 0 {
		return 0
	}
	return int(math.Ceil(float64(n*s.cfg.AvgSecondsPerReviewQuestion) / 60))
}

func (s *Server) GetTodayReview(ctx context.Context, _ api.GetTodayReviewRequestObject) (api.GetTodayReviewResponseObject, error) {
	studentID := mustStudent(ctx)
	now := s.now()
	rows, today, err := s.ensureDailyReview(ctx, studentID, now)
	if err != nil {
		return nil, err
	}
	states, err := s.q.ListWordStatesForStudent(ctx, studentID)
	if err != nil {
		return nil, err
	}
	byID := map[string]*db.WordState{}
	for i := range states {
		byID[states[i].WordID] = &states[i]
	}
	out := api.TodayReview{Date: apiDate(today), Items: []api.ReviewItem{}, DailyLimit: s.mp.DailyCap, GeneratedAt: now}
	for _, r := range rows {
		item := api.ReviewItem{WordId: r.WordID, UnitId: r.UnitID, Position: int(r.Position), ReviewStage: int(r.ReviewStage), NextReviewAt: r.DueAt, Completed: r.CompletedAt != nil}
		if w := byID[r.WordID]; w != nil {
			st := s.wordStateDTO(w, r.WordID, r.UnitID, now).Status
			item.Status = &st
		}
		if item.Completed {
			out.CompletedCount++
		}
		out.TotalDue = int(r.TotalDue)
		out.GeneratedAt = r.GeneratedAt
		out.Items = append(out.Items, item)
	}
	out.RemainingCount = len(out.Items) - out.CompletedCount
	out.EstimatedMinutes = s.estimatedMinutes(out.RemainingCount)
	return api.GetTodayReview200JSONResponse(out), nil
}

func (s *Server) relearnStages() []api.LearnStage {
	out := make([]api.LearnStage, len(s.cfg.RelearnStages))
	for i, st := range s.cfg.RelearnStages {
		out[i] = api.LearnStage(st)
	}
	return out
}

func (s *Server) GetRelearnList(ctx context.Context, _ api.GetRelearnListRequestObject) (api.GetRelearnListResponseObject, error) {
	states, err := s.q.ListWordStatesForStudent(ctx, mustStudent(ctx))
	if err != nil {
		return nil, err
	}
	ms := make([]mastery.State, 0, len(states))
	for _, w := range states {
		if u, ok := s.content.Unit(w.UnitID); ok && (u.Hidden || !u.HasWord(w.WordID)) {
			continue
		}
		ms = append(ms, toMastery(w))
	}
	out := api.RelearnList{Items: []api.RelearnItem{}, Stages: s.relearnStages()}
	for _, m := range mastery.RelearnList(ms) {
		out.Items = append(out.Items, api.RelearnItem{WordId: m.WordID, UnitId: m.UnitID, ReviewStage: m.ReviewStage, LapseCount: m.LapseCount})
	}
	return api.GetRelearnList200JSONResponse(out), nil
}

// ---------------------------------------------------------------- home (SPEC 7.6, 12)

func (s *Server) GetStudentHome(ctx context.Context, _ api.GetStudentHomeRequestObject) (api.GetStudentHomeResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	defaults, err := s.q.GetDailyDefaults(ctx, st.TeacherID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	rows, today, err := s.ensureDailyReview(ctx, st.ID, now)
	if err != nil {
		return nil, err
	}
	rev := api.ReviewSummary{DueCount: len(rows)}
	for _, r := range rows {
		if r.CompletedAt != nil {
			rev.CompletedCount++
		}
	}
	rev.RemainingCount = rev.DueCount - rev.CompletedCount
	rev.AllDone = rev.DueCount > 0 && rev.RemainingCount == 0
	rev.EstimatedMinutes = s.estimatedMinutes(rev.RemainingCount)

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
	// A task receipt is also an accomplishment, never a self-study cursor.
	var readUnits []string
	if err := s.pool.QueryRow(ctx, "SELECT array_agg(DISTINCT unit_id) FROM reading_receipts WHERE student_id=$1", st.ID).Scan(&readUnits); err != nil {
		return nil, err
	}
	for i := range units {
		if slices.Contains(readUnits, units[i].UnitId) {
			if units[i].Position == nil || *units[i].Position == nil {
				units[i].Position = &api.UnitPosition{}
			}
			(*units[i].Position)["readCompleted"] = true
		}
	}
	assignments, err := s.studentAssignments(ctx, st.ID, units)
	if err != nil {
		return nil, err
	}
	byWord := wordStateIndex(states)
	books := []api.StudentBook{}
	for _, b := range s.grantedBooks(st.TextbookID, grants) {
		bu, _, _ := s.bookUnits(st.TextbookID, b.ID)
		books = append(books, api.StudentBook{BookId: b.ID, BookName: b.Name, GrantedAt: grants[b.ID].GrantedAt, WordCounts: s.wordCounts(bu, byWord, now, view)})
	}
	tests, err := s.studentTestSummaries(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	relearn := 0
	for _, w := range states {
		if u, ok := s.content.Unit(w.UnitID); ok && (u.Hidden || !u.HasWord(w.WordID)) {
			continue
		}
		if w.NeedsRelearn && w.GraduatedAt == nil {
			relearn++
		}
	}
	stats, err := s.errorStats(ctx, st.ID, st.TextbookID, now)
	if err != nil {
		return nil, err
	}
	return api.GetStudentHome200JSONResponse(api.StudentHome{
		PreviewFirst: defaults.PreviewFirst,
		ServerTime:   now, Today: apiDate(today), CurrentBookId: s.effectiveBook(st, grants), Books: books, BookTests: tests,
		Assignments: assignments, Review: rev, RelearnCount: relearn, Units: units,
		LearningConfig: api.LearningConfig{
			GroupSize: s.cfg.GroupSize, BlankRounds: s.cfg.BlankRounds, PersonalBlankThreshold: s.cfg.PersonalBlankThreshold,
			PersonalBlankMinAttempts: s.cfg.PersonalBlankMinAttempts, AssembleExtraBlocks: s.cfg.AssembleExtraBlocks,
			RelearnStages: s.relearnStages(), AttemptsFlushCount: s.cfg.AttemptsFlushCount, AttemptsBatchMax: s.cfg.AttemptsBatchMax,
			Timezone: s.mp.Location.String(), ErrorStats: stats,
		},
	}), nil
}

// studentAssignments lists the student's assignments with their progress status.
func (s *Server) studentAssignments(ctx context.Context, studentID uuid.UUID, units []api.UnitProgress) ([]api.StudentAssignment, error) {
	statusOf := map[string]api.UnitProgressStatus{}
	for _, u := range units {
		statusOf[u.UnitId] = u.Status
	}
	asg, err := s.q.ListAssignmentsForStudent(ctx, studentID)
	if err != nil {
		return nil, err
	}
	out := []api.StudentAssignment{}
	for _, a := range asg {
		sa := api.StudentAssignment{Id: a.ID, UnitId: a.UnitID, DueAt: a.DueAt, CreatedAt: a.CreatedAt, ProgressStatus: api.UnitProgressStatusNotStarted}
		if ps, ok := statusOf[a.UnitID]; ok {
			sa.ProgressStatus = ps
		}
		if u, ok := s.content.Unit(a.UnitID); ok {
			sa.UnitTitle = &u.Title
		}
		out = append(out, sa)
	}
	return out, nil
}

// unitProgressList builds per-unit progress + word status counts for the granted books of a textbook.
func (s *Server) unitProgressList(textbookID string, g grantSet, states []db.WordState, progress []db.UnitProgress, now time.Time, view bankView) ([]api.UnitProgress, error) {
	tb, ok := s.content.Textbook(textbookID)
	if !ok {
		return []api.UnitProgress{}, nil
	}
	byWord := map[string]*db.WordState{}
	for i := range states {
		byWord[states[i].WordID] = &states[i]
	}
	byUnit := map[string]db.UnitProgress{}
	for _, p := range progress {
		byUnit[p.UnitID] = p
	}
	out := []api.UnitProgress{}
	for _, u := range tb.Units {
		if !g.has(u.BookID) {
			continue
		}
		up := api.UnitProgress{UnitId: u.ID, UnitTitle: &u.Title, Status: api.UnitProgressStatusNotStarted}
		if p, ok := byUnit[u.ID]; ok {
			up.Status, up.StartedAt, up.CompletedAt, up.TimeSpentMs = api.UnitProgressStatus(p.Status), p.StartedAt, p.CompletedAt, p.TimeSpentMs
			if len(p.Position) > 0 {
				var pos api.UnitPosition
				if json.Unmarshal(p.Position, &pos) == nil {
					up.Position = &pos
				}
			}
		}
		counts := api.WordStatusCounts{Total: len(u.Words)}
		for _, w := range u.Words {
			switch view.display(lexeme{spelling.Normalize(w.Text), w.Zh}, s.wordStateDTO(byWord[w.ID], w.ID, u.ID, now).Status) {
			case api.WordStatusNotStarted:
				counts.NotStarted++
			case api.WordStatusLearning:
				counts.Learning++
			case api.WordStatusMastered:
				counts.Mastered++
			case api.WordStatusDormant:
				counts.Dormant++
			case api.WordStatusGraduated:
				counts.Graduated++
			}
		}
		up.WordCounts = &counts
		out = append(out, up)
	}
	return out, nil
}

// errorStats: recent spelling-type attempts per grapheme / block type (decisions.md #13).
func (s *Server) errorStats(ctx context.Context, studentID uuid.UUID, textbookID string, now time.Time) (api.PersonalErrorStats, error) {
	out := api.PersonalErrorStats{WindowDays: s.cfg.PersonalStatsWindowDays, ByGrapheme: []api.GraphemeErrorStat{}, ByBlockType: []api.BlockTypeErrorStat{}}
	rows, err := s.q.ListSpellingAttemptsSince(ctx, db.ListSpellingAttemptsSinceParams{StudentID: studentID, ClientTs: now.AddDate(0, 0, -s.cfg.PersonalStatsWindowDays)})
	if err != nil {
		return out, err
	}
	type cell struct{ a, e int }
	byG, byT := map[string]*cell{}, map[string]*cell{}
	bump := func(m map[string]*cell, k string, isErr bool) {
		if m[k] == nil {
			m[k] = &cell{}
		}
		m[k].a++
		if isErr {
			m[k].e++
		}
	}
	for _, r := range rows {
		u, ok := s.content.PublishedUnit(r.UnitID)
		if !ok || r.WordID == nil {
			continue
		}
		w, ok := u.HistoryWord(*r.WordID)
		if !ok {
			continue
		}
		errG := ""
		if r.ErrorGrapheme != nil {
			errG = strings.ToLower(*r.ErrorGrapheme)
		}
		seenG, seenT := map[string]bool{}, map[string]bool{}
		for _, b := range w.Phonics {
			g := strings.ToLower(b.Grapheme)
			isErr := !r.Correct && errG == g
			if !seenG[g] {
				bump(byG, g, isErr)
				seenG[g] = true
			}
			if !seenT[b.Type] {
				typeErr := !r.Correct && errG != "" && phonicsTypeOf(w, errG) == b.Type
				bump(byT, b.Type, typeErr)
				seenT[b.Type] = true
			}
		}
	}
	rate := func(c *cell) float64 { return math.Round(float64(c.e)/float64(c.a)*1000) / 1000 }
	for g, c := range byG {
		out.ByGrapheme = append(out.ByGrapheme, api.GraphemeErrorStat{Grapheme: g, Attempts: c.a, Errors: c.e, ErrorRate: rate(c)})
	}
	for t, c := range byT {
		out.ByBlockType = append(out.ByBlockType, api.BlockTypeErrorStat{Type: api.PhonicsBlockType(t), Attempts: c.a, Errors: c.e, ErrorRate: rate(c)})
	}
	sort.Slice(out.ByGrapheme, func(i, j int) bool { return out.ByGrapheme[i].Grapheme < out.ByGrapheme[j].Grapheme })
	sort.Slice(out.ByBlockType, func(i, j int) bool { return out.ByBlockType[i].Type < out.ByBlockType[j].Type })
	return out, nil
}

func phonicsTypeOf(w content.Word, grapheme string) string {
	for _, b := range w.Phonics {
		if strings.ToLower(b.Grapheme) == grapheme {
			return b.Type
		}
	}
	return ""
}

// ---------------------------------------------------------------- progress (SPEC 4.1 断点续学, 5.5)

const maxTimeDelta = 4 * time.Hour // ignore absurd deltas from a device clock jump

func (s *Server) SaveUnitProgress(ctx context.Context, req api.SaveUnitProgressRequestObject) (api.SaveUnitProgressResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	grants, err := allGrants(ctx, s.q, st.ID)
	if err != nil {
		return nil, err
	}
	u, ok := s.ownedUnit(st, grants, req.UnitId)
	if !ok {
		return nil, errNotFound("单元")
	}
	now := s.now()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT id FROM students WHERE id=$1 FOR UPDATE", st.ID); err != nil {
		return nil, err
	}
	q := db.New(tx)
	cur, err := q.GetUnitProgress(ctx, db.GetUnitProgressParams{StudentID: st.ID, UnitID: u.ID})
	exists := err == nil
	if !exists && err != pgx.ErrNoRows {
		return nil, err
	}
	body := req.Body
	prior, stamp := cur.Position, cur.PositionClientTs
	if body.TaskId != nil {
		module := "learn"
		if _, ok := body.Position["reading"]; ok {
			module = "read"
		}
		err = tx.QueryRow(ctx, `SELECT p.position,p.client_ts FROM task_recipients r
        JOIN task_modules m USING(task_id)
        LEFT JOIN task_positions p USING(task_id,student_id,unit_id)
        WHERE r.student_id=$1 AND r.task_id=$2 AND m.unit_id=$3 AND m.module=$4`, st.ID, body.TaskId, u.ID, module).Scan(&prior, &stamp)
		if err == pgx.ErrNoRows {
			return nil, errNotFound("任务")
		}
		if err != nil {
			return nil, err
		}
	}
	fresh := true
	if body.EventId != nil {
		tag, err := tx.Exec(ctx, "INSERT INTO progress_events VALUES($1,$2) ON CONFLICT DO NOTHING", st.ID, body.EventId)
		if err != nil {
			return nil, err
		}
		fresh = tag.RowsAffected() > 0
	}
	pos, at, err := mergePosition(prior, stamp, body)
	if err != nil {
		return nil, err
	}
	if !fresh {
		pos, at = prior, stamp
	}
	p := db.UpsertUnitProgressParams{StudentID: st.ID, UnitID: u.ID, Status: "in_progress", Position: pos, PositionClientTs: at, StartedAt: &now}
	if play := body.PlayedTurn; fresh && play != nil {
		c := cursor(body.Position["reading"])
		manual := play.SelfReported != nil && *play.SelfReported
		if c.Total < play.Total || len(c.Read) == 0 || body.EventId == nil || manual && play.VoiceMs != nil {
			return nil, errBadRequest("点读记录无效。")
		}
		when := body.ClientTs
		if when.After(now) {
			when = now
		}
		var voice, declared *time.Time
		if play.VoiceMs != nil {
			voice = &when
		}
		if manual {
			declared = &when
		}
		if body.TaskId != nil {
			_, err = tx.Exec(ctx, `INSERT INTO task_sentence_plays AS old(task_id,student_id,unit_id,turn_id,page_number,total,played_at,voice_ms,voiced_at,declared_at)
 SELECT r.task_id,r.student_id,$3,$4,$5,$6,$7,$8,$9,$10 FROM task_recipients r JOIN learning_tasks t ON t.id=r.task_id
 WHERE r.task_id=$1 AND r.student_id=$2 AND (t.cancelled_at IS NULL OR $7<t.cancelled_at)
 -- A finished paper keeps the original edition denominator. Replays
 -- of the same turns can still add voice evidence.
 AND NOT EXISTS(SELECT FROM reading_receipts rc WHERE rc.student_id=$2 AND rc.unit_id=$3
   AND rc.occurred_at>=r.assigned_at AND $6>(SELECT max(prior.total) FROM task_sentence_plays prior
    WHERE prior.task_id=$1 AND prior.student_id=$2 AND prior.unit_id=$3)
   AND NOT EXISTS(SELECT FROM task_sentence_plays p WHERE p.task_id=$1 AND p.student_id=$2 AND p.unit_id=$3 AND p.turn_id=$4))
 ON CONFLICT(task_id,student_id,unit_id,turn_id) DO UPDATE SET voice_ms=coalesce(old.voice_ms,excluded.voice_ms),voiced_at=coalesce(old.voiced_at,excluded.voiced_at),declared_at=coalesce(old.declared_at,excluded.declared_at)`, body.TaskId, st.ID, u.ID, play.Id, play.Page, play.Total, when, play.VoiceMs, voice, declared)
		} else {
			_, err = tx.Exec(ctx, `INSERT INTO self_sentence_plays AS old(student_id,day,unit_id,turn_id,total,played_at,voice_ms,voiced_at,declared_at)
 VALUES($1,($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date,$3,$4,$5,$2,$6,$7,$8)
 ON CONFLICT(student_id,day,unit_id,turn_id) DO UPDATE SET voice_ms=coalesce(old.voice_ms,excluded.voice_ms),voiced_at=coalesce(old.voiced_at,excluded.voiced_at),declared_at=coalesce(old.declared_at,excluded.declared_at)`, st.ID, when, u.ID, play.Id, play.Total, play.VoiceMs, voice, declared)
		}
		if err != nil {
			return nil, err
		}
	}
	if body.TaskId != nil {
		if fresh {
			_, err = tx.Exec(ctx, `INSERT INTO task_positions VALUES($1,$2,$3,$4,$5)
            ON CONFLICT(task_id,student_id,unit_id) DO UPDATE SET position=excluded.position,client_ts=excluded.client_ts`, body.TaskId, st.ID, u.ID, pos, at)
			if err != nil {
				return nil, err
			}
		}
		p.Position, p.PositionClientTs = cur.Position, cur.PositionClientTs
	}
	if fresh && body.ReadingComplete != nil && *body.ReadingComplete {
		when := body.ClientTs
		if body.EventId == nil || when.After(now.Add(10*time.Minute)) || !completeReading(body.Position["reading"]) {
			return nil, errBadRequest("点读记录不完整。")
		}
		if when.After(now) {
			when = now
		}
		_, err = tx.Exec(ctx, `INSERT INTO reading_receipts(id,student_id,unit_id,occurred_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, body.EventId, st.ID, u.ID, when)
		if err != nil {
			return nil, err
		}
	}
	if exists {
		p.Status, p.StartedAt, p.CompletedAt, p.TimeSpentMs = cur.Status, cur.StartedAt, cur.CompletedAt, cur.TimeSpentMs
		if p.StartedAt == nil {
			p.StartedAt = &now
		}
		if p.Status == "not_started" {
			p.Status = "in_progress"
		}
	}
	if d := req.Body.TimeSpentDeltaMs; fresh && d != nil && *d > 0 {
		p.TimeSpentMs += min(*d, maxTimeDelta.Milliseconds())
	}
	if fresh && req.Body.Completed != nil && *req.Body.Completed && p.Status != "completed" {
		n, err := q.CountWordsWithS5(ctx, db.CountWordsWithS5Params{StudentID: st.ID, UnitID: u.ID, WordIds: u.WordIDs()})
		if err != nil {
			return nil, err
		}
		if int(n) < len(u.Words) {
			return nil, errConflict("unit_not_complete", "还有单词没有完成拼写练习。")
		}
		p.Status, p.CompletedAt = "completed", &now
	}
	saved, err := q.UpsertUnitProgress(ctx, p)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	saved.Position = pos
	out := api.UnitProgress{UnitId: u.ID, UnitTitle: &u.Title, Status: api.UnitProgressStatus(saved.Status), StartedAt: saved.StartedAt, CompletedAt: saved.CompletedAt, TimeSpentMs: saved.TimeSpentMs}
	var posOut api.UnitPosition
	if json.Unmarshal(saved.Position, &posOut) == nil {
		out.Position = &posOut
	}
	return api.SaveUnitProgress200JSONResponse(out), nil
}

func (s *Server) ListMyWordStates(ctx context.Context, req api.ListMyWordStatesRequestObject) (api.ListMyWordStatesResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	grants, err := allGrants(ctx, s.q, st.ID)
	if err != nil {
		return nil, err
	}
	u, ok := s.ownedUnit(st, grants, req.Params.UnitId)
	if !ok {
		return nil, errNotFound("单元")
	}
	rows, err := s.q.ListWordStatesForUnit(ctx, db.ListWordStatesForUnitParams{StudentID: st.ID, UnitID: u.ID})
	if err != nil {
		return nil, err
	}
	byID := map[string]*db.WordState{}
	for i := range rows {
		byID[rows[i].WordID] = &rows[i]
	}
	now := s.now()
	out := api.WordStateList{UnitId: u.ID, Items: []api.WordState{}}
	for _, w := range u.Words {
		out.Items = append(out.Items, s.wordStateDTO(byID[w.ID], w.ID, u.ID, now))
	}
	return api.ListMyWordStates200JSONResponse(out), nil
}

// SetCompanion stores the child's companion so it follows them to other devices (decisions.md #67).
func (s *Server) SetCompanion(ctx context.Context, req api.SetCompanionRequestObject) (api.SetCompanionResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	if !req.Body.Companion.Valid() {
		return nil, errBadRequest("没有这个伙伴。")
	}
	c := string(req.Body.Companion)
	if err := s.q.SetStudentCompanion(ctx, db.SetStudentCompanionParams{ID: st.ID, Companion: &c}); err != nil {
		return nil, err
	}
	return api.SetCompanion204Response{}, nil
}
