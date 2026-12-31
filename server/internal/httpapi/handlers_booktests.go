package httpapi

import (
	"context"
	crand "crypto/rand"
	"encoding/binary"
	"math"
	"math/rand/v2"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/booktest"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Graduation test (毕业测试, decisions.md #75): a fixed sample of 30–50 words of a whole book,
// the same for every student it is given to, taken as a typed 听写. Measurement only: answers
// are attempts with context book_test, never applied to word states or the review schedule.

const (
	bookTestMinSize = 30
	bookTestMaxSize = 50
)

func percent(correct, total int) int {
	if total == 0 {
		return 0
	}
	return int(math.Round(float64(correct) * 100 / float64(total)))
}

func newRand() *rand.Rand {
	var b [16]byte
	_, _ = crand.Read(b[:])
	return rand.New(rand.NewPCG(binary.LittleEndian.Uint64(b[:8]), binary.LittleEndian.Uint64(b[8:])))
}

func testStatus(started, completed *time.Time, position int32) api.BookTestStatus {
	switch {
	case completed != nil:
		return api.BookTestStatusCompleted
	case started != nil || position > 0:
		return api.BookTestStatusInProgress
	default:
		return api.BookTestStatusNotStarted
	}
}

func (s *Server) bookName(textbookID, bookID string) string {
	if _, name, ok := s.bookUnits(textbookID, bookID); ok {
		return name
	}
	return bookID
}

// testWord resolves a test word (text, zh) from the content.
func (s *Server) testWord(unitID, wordID string) (content.Word, bool) {
	u, ok := s.content.Unit(unitID)
	if !ok {
		return content.Word{}, false
	}
	return u.HistoryWord(wordID)
}

// ---------------------------------------------------------------- teacher

func (s *Server) CreateBookTest(ctx context.Context, req api.CreateBookTestRequestObject) (api.CreateBookTestResponseObject, error) {
	teacher := mustTeacher(ctx)
	b := req.Body
	if b.Size < bookTestMinSize || b.Size > bookTestMaxSize {
		return nil, errBadRequest("测试的词数需要在 30 到 50 之间。")
	}
	textbookID := s.content.DefaultTextbookID()
	units, bookName, ok := s.bookUnits(textbookID, b.BookId)
	if !ok {
		return nil, errBadRequest("没有这一册。")
	}
	sts, err := s.ownStudents(ctx, b.StudentIds)
	if err != nil {
		return nil, err
	}
	grants, err := s.grantsByStudent(ctx, teacher)
	if err != nil {
		return nil, err
	}
	var missing []string
	for _, st := range sts {
		has := false
		for _, g := range grants[st.ID] {
			has = has || g.BookID == b.BookId
		}
		if !has || st.TextbookID != textbookID {
			missing = append(missing, st.DisplayName)
		}
	}
	if len(missing) > 0 {
		return nil, errBadRequest(strings.Join(missing, "、") + " 未开通" + bookName + "。请到「学生」开通教材。")
	}
	in := make([]booktest.Unit, len(units))
	var versions []string
	for i, u := range units {
		in[i] = booktest.Unit{ID: u.ID}
		for _, w := range u.Words {
			in[i].Words = append(in[i].Words, booktest.Word{ID: w.ID, Text: w.Text})
		}
		versions = append(versions, u.ID+"@"+u.PackVersion)
	}
	items := booktest.Sample(in, b.Size, newRand())
	if len(items) == 0 {
		return nil, errBadRequest("这一册没有可以测试的词。")
	}
	wordIDs, unitIDs := make([]string, len(items)), make([]string, len(items))
	for i, it := range items {
		wordIDs[i], unitIDs[i] = it.WordID, it.UnitID
	}
	var t db.BookTest
	err = s.withBookAccess(ctx, sts, b.BookId, func(q *db.Queries) error {
		var err error
		t, err = q.CreateBookTest(ctx, db.CreateBookTestParams{
			ID: uuid.New(), TeacherID: teacher, TextbookID: textbookID, BookID: b.BookId, WordIds: wordIDs, UnitIds: unitIDs,
			RequestedSize: int32(b.Size), ContentVersion: strings.Join(versions, ","), DueAt: b.DueAt,
		})
		if err != nil {
			return err
		}
		for _, st := range sts {
			if err := q.AddBookTestTaker(ctx, db.AddBookTestTakerParams{TestID: t.ID, StudentID: st.ID}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sum := s.testSummary(t, nil)
	sum.Counts = api.BookTestCounts{Total: len(sts), NotStarted: len(sts)}
	return api.CreateBookTest201JSONResponse(sum), nil
}

func (s *Server) testSummary(t db.BookTest, takers []db.ListBookTestTakersForTeacherRow) api.BookTestSummary {
	out := api.BookTestSummary{
		Id: t.ID, BookId: t.BookID, BookName: s.bookName(t.TextbookID, t.BookID), WordCount: len(t.WordIds),
		RequestedSize: int(t.RequestedSize), DueAt: t.DueAt, CreatedAt: t.CreatedAt,
	}
	correct, total := 0, 0
	for _, k := range takers {
		if k.TestID != t.ID {
			continue
		}
		out.Counts.Total++
		switch testStatus(k.StartedAt, k.CompletedAt, k.Position) {
		case api.BookTestStatusCompleted:
			out.Counts.Completed++
			if k.CorrectCount != nil && k.TotalCount != nil {
				correct += int(*k.CorrectCount)
				total += int(*k.TotalCount)
			}
		case api.BookTestStatusInProgress:
			out.Counts.InProgress++
		default:
			out.Counts.NotStarted++
		}
	}
	// Every taker has the same set of words. Round the class mean only once.
	if total > 0 {
		avg := percent(correct, total)
		out.AveragePercent = &avg
	}
	return out
}

func (s *Server) ListBookTests(ctx context.Context, _ api.ListBookTestsRequestObject) (api.ListBookTestsResponseObject, error) {
	teacher := mustTeacher(ctx)
	tests, err := s.q.ListBookTestsForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	takers, err := s.q.ListBookTestTakersForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	out := api.BookTestList{Items: []api.BookTestSummary{}}
	for _, t := range tests {
		out.Items = append(out.Items, s.testSummary(t, takers))
	}
	return api.ListBookTests200JSONResponse(out), nil
}

func (s *Server) GetBookTest(ctx context.Context, req api.GetBookTestRequestObject) (api.GetBookTestResponseObject, error) {
	teacher := mustTeacher(ctx)
	t, err := s.q.GetBookTestForTeacher(ctx, db.GetBookTestForTeacherParams{ID: req.TestId, TeacherID: teacher})
	if err != nil {
		return nil, notFoundIfNoRows(err, "测试")
	}
	takers, err := s.q.ListBookTestTakersForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	atts, err := s.q.ListBookTestAttempts(ctx, &t.ID)
	if err != nil {
		return nil, err
	}
	type key struct {
		student uuid.UUID
		word    string
	}
	answer := map[key]db.Attempt{}
	for _, a := range atts {
		if a.WordID != nil {
			answer[key{a.StudentID, *a.WordID}] = a
		}
	}
	out := api.BookTestDetail{Test: s.testSummary(t, takers), Words: []api.BookTestWordResult{}, Units: []api.BookTestUnitResult{}, Students: []api.BookTestStudentResult{}}
	wordIdx := map[string]int{}
	unitIdx := map[string]int{}
	for i, wid := range t.WordIds {
		uid := t.UnitIds[i]
		wr := api.BookTestWordResult{WordId: wid, UnitId: uid, Text: wid}
		if w, ok := s.testWord(uid, wid); ok {
			zh := w.Zh
			wr.Text, wr.Zh = w.Text, &zh
		}
		wordIdx[wid] = len(out.Words)
		out.Words = append(out.Words, wr)
		if _, ok := unitIdx[uid]; !ok {
			title := uid
			if u, ok := s.content.Unit(uid); ok {
				title = u.Title
			}
			unitIdx[uid] = len(out.Units)
			out.Units = append(out.Units, api.BookTestUnitResult{UnitId: uid, UnitTitle: title})
		}
		out.Units[unitIdx[uid]].WordCount++
	}
	// units in book order
	if units, _, ok := s.bookUnits(t.TextbookID, t.BookID); ok {
		ordered := make([]api.BookTestUnitResult, 0, len(out.Units))
		for _, u := range units {
			if i, ok := unitIdx[u.ID]; ok {
				ordered = append(ordered, out.Units[i])
			}
		}
		out.Units = ordered
		unitIdx = map[string]int{}
		for i, u := range out.Units {
			unitIdx[u.UnitId] = i
		}
	}
	for _, k := range takers {
		if k.TestID != t.ID {
			continue
		}
		r := api.BookTestStudentResult{
			StudentId: k.StudentID, StudentNumber: k.StudentNumber, DisplayName: k.DisplayName,
			Status: testStatus(k.StartedAt, k.CompletedAt, k.Position), StartedAt: k.StartedAt, CompletedAt: k.CompletedAt,
			TimeSpentMs: k.TimeSpentMs, Answers: []api.BookTestAnswer{},
		}
		for i, wid := range t.WordIds {
			a, ok := answer[key{k.StudentID, wid}]
			if !ok {
				continue
			}
			ans := ""
			if a.Answer != nil {
				ans = *a.Answer
			}
			r.Answers = append(r.Answers, api.BookTestAnswer{WordId: wid, Answer: ans, Correct: a.Correct})
			r.AnsweredCount++
			if k.CompletedAt == nil {
				continue // per-word / per-unit figures: finished tests only
			}
			out.Words[wordIdx[wid]].AnsweredCount++
			out.Units[unitIdx[t.UnitIds[i]]].AnsweredCount++
			if a.Correct {
				out.Words[wordIdx[wid]].CorrectCount++
				out.Units[unitIdx[t.UnitIds[i]]].CorrectCount++
			}
		}
		if k.CompletedAt != nil && k.CorrectCount != nil && k.TotalCount != nil {
			c, tot := int(*k.CorrectCount), int(*k.TotalCount)
			p := percent(c, tot)
			r.CorrectCount, r.TotalCount, r.Percent = &c, &tot, &p
		}
		out.Students = append(out.Students, r)
	}
	return api.GetBookTest200JSONResponse(out), nil
}

// latestTestScores: per student, the most recently completed graduation test of a book.
func (s *Server) latestTestScores(ctx context.Context, teacher uuid.UUID, bookID string) (map[uuid.UUID]api.BookTestScore, error) {
	tests, err := s.q.ListBookTestsForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	ofBook := map[uuid.UUID]bool{}
	for _, t := range tests {
		if t.BookID == bookID {
			ofBook[t.ID] = true
		}
	}
	takers, err := s.q.ListBookTestTakersForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	out := map[uuid.UUID]api.BookTestScore{}
	for _, k := range takers {
		if !ofBook[k.TestID] || k.CompletedAt == nil || k.CorrectCount == nil || k.TotalCount == nil {
			continue
		}
		if prev, ok := out[k.StudentID]; ok && !k.CompletedAt.After(prev.CompletedAt) {
			continue
		}
		out[k.StudentID] = api.BookTestScore{
			TestId: k.TestID, CorrectCount: int(*k.CorrectCount), TotalCount: int(*k.TotalCount),
			Percent: percent(int(*k.CorrectCount), int(*k.TotalCount)), CompletedAt: *k.CompletedAt,
		}
	}
	return out, nil
}

// ---------------------------------------------------------------- student

func (s *Server) studentTestSummaries(ctx context.Context, studentID uuid.UUID) ([]api.StudentBookTestSummary, error) {
	rows, err := s.q.ListBookTestsForStudent(ctx, studentID)
	if err != nil {
		return nil, err
	}
	out := []api.StudentBookTestSummary{}
	for _, r := range rows {
		sum := api.StudentBookTestSummary{
			Id: r.ID, BookId: r.BookID, BookName: s.bookName(r.TextbookID, r.BookID), WordCount: len(r.WordIds),
			Status: testStatus(r.StartedAt, r.CompletedAt, r.Position), Position: int(r.Position), DueAt: r.DueAt,
			CreatedAt: r.AssignedAt, CompletedAt: r.CompletedAt,
		}
		if r.CompletedAt != nil && r.CorrectCount != nil && r.TotalCount != nil {
			p := percent(int(*r.CorrectCount), int(*r.TotalCount))
			sum.Percent = &p
		}
		out = append(out, sum)
	}
	return out, nil
}

// myTest loads the test and the student's taker row (404 if the test is not given to them).
func (s *Server) myTest(ctx context.Context, q *db.Queries, testID, studentID uuid.UUID) (db.BookTest, db.BookTestTaker, error) {
	k, err := q.GetBookTestTakerForUpdate(ctx, db.GetBookTestTakerForUpdateParams{TestID: testID, StudentID: studentID})
	if err != nil {
		return db.BookTest{}, k, notFoundIfNoRows(err, "测试")
	}
	t, err := q.GetBookTestByID(ctx, testID)
	return t, k, notFoundIfNoRows(err, "测试")
}

func (s *Server) studentTestDTO(ctx context.Context, q *db.Queries, t db.BookTest, k db.BookTestTaker) (api.StudentBookTest, error) {
	out := api.StudentBookTest{
		Test: api.StudentBookTestSummary{
			Id: t.ID, BookId: t.BookID, BookName: s.bookName(t.TextbookID, t.BookID), WordCount: len(t.WordIds),
			Status: testStatus(k.StartedAt, k.CompletedAt, k.Position), Position: int(k.Position), DueAt: t.DueAt,
			CreatedAt: k.AssignedAt, CompletedAt: k.CompletedAt,
		},
		Items: make([]api.BookTestItem, len(t.WordIds)),
	}
	for i := range t.WordIds {
		out.Items[i] = api.BookTestItem{WordId: t.WordIds[i], UnitId: t.UnitIds[i]}
	}
	atts, err := q.ListBookTestAttemptsForStudent(ctx, db.ListBookTestAttemptsForStudentParams{BookTestID: &t.ID, StudentID: k.StudentID})
	if err != nil {
		return out, err
	}
	if k.CompletedAt == nil || k.CorrectCount == nil || k.TotalCount == nil {
		// Also recover old sessions whose position counted answers beyond a gap.
		out.Test.Position = resumePosition(t.WordIds, atts)
		return out, nil // no feedback before the end
	}
	byWord := map[string]db.Attempt{}
	for _, a := range atts {
		if a.WordID != nil {
			byWord[*a.WordID] = a
		}
	}
	res := api.BookTestResult{CorrectCount: int(*k.CorrectCount), TotalCount: int(*k.TotalCount), Answers: []api.BookTestAnswer{}}
	res.Percent = percent(res.CorrectCount, res.TotalCount)
	for _, wid := range t.WordIds {
		a := byWord[wid]
		ans := ""
		if a.Answer != nil {
			ans = *a.Answer
		}
		res.Answers = append(res.Answers, api.BookTestAnswer{WordId: wid, Answer: ans, Correct: a.Correct})
	}
	p := res.Percent
	out.Test.Percent = &p
	out.Result = &res
	return out, nil
}

// Clients skip the first position items on resume. When uploads arrive
// out of order, keep the later answers but never skip an unanswered word.
func resumePosition(words []string, attempts []db.Attempt) int {
	answered := make(map[string]bool, len(attempts))
	for _, a := range attempts {
		if a.WordID != nil {
			answered[*a.WordID] = true
		}
	}
	for i, id := range words {
		if !answered[id] {
			return i
		}
	}
	return len(words)
}

func (s *Server) GetMyBookTest(ctx context.Context, req api.GetMyBookTestRequestObject) (api.GetMyBookTestResponseObject, error) {
	studentID := mustStudent(ctx)
	t, k, err := s.myTest(ctx, s.q, req.TestId, studentID)
	if err != nil {
		return nil, err
	}
	out, err := s.studentTestDTO(ctx, s.q, t, k)
	if err != nil {
		return nil, err
	}
	return api.GetMyBookTest200JSONResponse(out), nil
}

func (s *Server) AnswerMyBookTest(ctx context.Context, req api.AnswerMyBookTestRequestObject) (api.AnswerMyBookTestResponseObject, error) {
	studentID := mustStudent(ctx)
	if len(req.Body.Answers) > 60 {
		return nil, errBadRequest("一次上传的记录太多了。")
	}
	now := s.now()
	var out api.BookTestProgress
	err := s.tx(ctx, func(q *db.Queries) error {
		t, k, err := s.myTest(ctx, q, req.TestId, studentID)
		if err != nil {
			return err
		}
		if k.CompletedAt != nil {
			return errConflict("test_completed", "这次测试已经交卷了。")
		}
		unitOf := map[string]string{}
		for i, w := range t.WordIds {
			unitOf[w] = t.UnitIds[i]
		}
		var inserted int64
		for _, a := range req.Body.Answers {
			uid, ok := unitOf[a.WordId]
			if !ok {
				return errBadRequest("这个词不在这次测试里。")
			}
			w, ok := s.testWord(uid, a.WordId)
			if !ok {
				return errBadRequest("这个词不在这次测试里。")
			}
			ans := a.Answer
			if utf8.RuneCountInString(ans) > 100 {
				ans = string([]rune(ans)[:100])
			}
			at := a.ClientTs
			if at.After(now) {
				at = now
			}
			n, err := q.InsertBookTestAttempt(ctx, db.InsertBookTestAttemptParams{
				ID: a.Id, StudentID: studentID, WordID: &w.ID, UnitID: uid, Correct: spelling.Correct(ans, w.Text),
				Answer: &ans, ResponseMs: int32Ptr(a.ResponseMs), ClientTs: at, BookTestID: &t.ID,
			})
			if err != nil {
				return err
			}
			inserted += n
		}
		atts, err := q.ListBookTestAttemptsForStudent(ctx, db.ListBookTestAttemptsForStudentParams{BookTestID: &t.ID, StudentID: studentID})
		if err != nil {
			return err
		}
		started := k.StartedAt
		if started == nil {
			started = &now
		}
		spent := k.TimeSpentMs
		// A replay after a lost response must not count the same time twice.
		if d := req.Body.TimeSpentDeltaMs; d != nil && *d > 0 && (inserted > 0 || len(req.Body.Answers) == 0) {
			spent += min(*d, maxTimeDelta.Milliseconds())
		}
		position := resumePosition(t.WordIds, atts)
		if err := q.UpdateBookTestTaker(ctx, db.UpdateBookTestTakerParams{TestID: t.ID, StudentID: studentID, Position: int32(position), StartedAt: started, TimeSpentMs: spent}); err != nil {
			return err
		}
		out = api.BookTestProgress{Position: position, Total: len(t.WordIds)}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return api.AnswerMyBookTest200JSONResponse(out), nil
}

func (s *Server) CompleteMyBookTest(ctx context.Context, req api.CompleteMyBookTestRequestObject) (api.CompleteMyBookTestResponseObject, error) {
	studentID := mustStudent(ctx)
	now := s.now()
	var out api.StudentBookTest
	err := s.tx(ctx, func(q *db.Queries) error {
		t, k, err := s.myTest(ctx, q, req.TestId, studentID)
		if err != nil {
			return err
		}
		if k.CompletedAt == nil {
			atts, err := q.ListBookTestAttemptsForStudent(ctx, db.ListBookTestAttemptsForStudentParams{BookTestID: &t.ID, StudentID: studentID})
			if err != nil {
				return err
			}
			if len(atts) < len(t.WordIds) {
				return errConflict("test_not_finished", "还有词没有写完。")
			}
			correct := int32(0)
			for _, a := range atts {
				if a.Correct {
					correct++
				}
			}
			total := int32(len(t.WordIds))
			started := k.StartedAt
			if started == nil {
				started = &now
			}
			if err := q.UpdateBookTestTaker(ctx, db.UpdateBookTestTakerParams{
				TestID: t.ID, StudentID: studentID, Position: int32(len(atts)), StartedAt: started, CompletedAt: &now,
				CorrectCount: &correct, TotalCount: &total, TimeSpentMs: k.TimeSpentMs,
			}); err != nil {
				return err
			}
			k.Position, k.StartedAt, k.CompletedAt, k.CorrectCount, k.TotalCount = int32(len(atts)), started, &now, &correct, &total
		}
		out, err = s.studentTestDTO(ctx, q, t, k)
		return err
	})
	if err != nil {
		return nil, err
	}
	return api.CompleteMyBookTest200JSONResponse(out), nil
}
