package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Book access (decisions.md #75, docs/book-access-design.md): a student sees only the books
// (册) granted to them. A grant is permanent once the student has learnt anything in the book
// or has an assignment there; before that the teacher may undo it. Every grant and undo is
// also written to book_grant_events, every 当前册 change to current_book_events.

// ---------------------------------------------------------------- helpers

// grantSet is a student's granted books.
type grantSet map[string]db.BookGrant

func (g grantSet) has(bookID string) bool { _, ok := g[bookID]; return ok }

func (s *Server) grantsOf(ctx context.Context, q *db.Queries, studentID uuid.UUID) (grantSet, error) {
	out, err := allGrants(ctx, q, studentID)
	for book := range out {
		if !s.content.VisibleBook(book) {
			delete(out, book)
		}
	}
	return out, err
}

// Hiding a sample changes discovery, not the right to finish already issued
// work or upload answers queued before the catalog changed.
func allGrants(ctx context.Context, q *db.Queries, studentID uuid.UUID) (grantSet, error) {
	rows, err := q.ListBookGrantsForStudent(ctx, studentID)
	if err != nil {
		return nil, err
	}
	out := grantSet{}
	for _, r := range rows {
		out[r.BookID] = r
	}
	return out, nil
}

// grantsByStudent maps student id -> grants, for all the teacher's students.
func (s *Server) grantsByStudent(ctx context.Context, teacher uuid.UUID) (map[uuid.UUID][]db.BookGrant, error) {
	rows, err := s.q.ListBookGrantsForTeacher(ctx, teacher)
	if err != nil {
		return nil, err
	}
	out := map[uuid.UUID][]db.BookGrant{}
	for _, r := range rows {
		if !s.content.VisibleBook(r.BookID) {
			continue
		}
		out[r.StudentID] = append(out[r.StudentID], r)
	}
	return out, nil
}

func grantDTOs(rows []db.BookGrant) []api.BookGrant {
	out := make([]api.BookGrant, 0, len(rows))
	for _, r := range rows {
		out = append(out, api.BookGrant{BookId: r.BookID, GrantedAt: r.GrantedAt, Source: api.BookGrantSource(r.Source)})
	}
	return out
}

// grantedBooks lists the textbook's books the student has, in textbook order.
func (s *Server) grantedBooks(textbookID string, g grantSet) []content.Book {
	tb, ok := s.content.Textbook(textbookID)
	if !ok {
		return nil
	}
	var out []content.Book
	for _, b := range tb.Books() {
		if g.has(b.ID) {
			out = append(out, b)
		}
	}
	return out
}

// effectiveBook is the student's current book: current_book_id when granted, otherwise the
// first granted book in textbook order ("" when the student has no book at all).
func (s *Server) effectiveBook(st db.Student, g grantSet) string {
	if st.CurrentBookID != nil && g.has(*st.CurrentBookID) {
		return *st.CurrentBookID
	}
	if books := s.grantedBooks(st.TextbookID, g); len(books) > 0 {
		return books[0].ID
	}
	return ""
}

// bookUnits returns the units of a book (in order) and its name; ok=false for an unknown book.
func (s *Server) bookUnits(textbookID, bookID string) ([]*content.Unit, string, bool) {
	tb, ok := s.content.Textbook(textbookID)
	if !ok {
		return nil, "", false
	}
	var units []*content.Unit
	name := ""
	for _, u := range tb.Units {
		if u.BookID == bookID {
			units = append(units, u)
			name = u.BookName
		}
	}
	return units, name, len(units) > 0
}

// grantBooks grants books to a student (skipping books they have) and logs each new grant.
// A new grant never moves the child's home: a student whose 当前册 is not stored yet (it
// follows "the first granted book") gets the book they were on pinned first (changed_by system).
func (s *Server) grantBooks(ctx context.Context, q *db.Queries, studentID, teacherID uuid.UUID, bookIDs []string, source string, assignmentID *uuid.UUID) (int, error) {
	return s.grantFrom(ctx, q, studentID, teacherID, bookIDs, source, assignmentID, nil)
}

func (s *Server) grantFrom(ctx context.Context, q *db.Queries, studentID, teacherID uuid.UUID, bookIDs []string, source string, assignmentID, groupID *uuid.UUID) (int, error) {
	now := s.now()
	st, stErr := q.GetActiveStudentByID(ctx, studentID)
	before := ""
	if stErr == nil && st.CurrentBookID == nil {
		g, err := s.grantsOf(ctx, q, studentID)
		if err != nil {
			return 0, err
		}
		before = s.effectiveBook(st, g)
	}
	n := 0
	first := ""
	for _, b := range bookIDs {
		rows, err := q.InsertBookGrant(ctx, db.InsertBookGrantParams{StudentID: studentID, BookID: b, GrantedBy: teacherID, GrantedAt: now, Source: source, AssignmentID: assignmentID})
		if err != nil {
			return n, err
		}
		if err := q.RecordGrantSource(ctx, db.RecordGrantSourceParams{StudentID: studentID, BookID: b, GroupID: groupID}); err != nil {
			return n, err
		}
		if rows == 0 {
			continue
		}
		n++
		if first == "" {
			first = b
		}
		if err := q.InsertBookGrantEvent(ctx, db.InsertBookGrantEventParams{StudentID: studentID, BookID: b, Action: "grant", Source: source, TeacherID: teacherID, CreatedAt: now}); err != nil {
			return n, err
		}
	}
	if n > 0 && stErr == nil && st.CurrentBookID == nil {
		pin := before
		if pin == "" {
			pin = first
		}
		if err := s.setCurrentBook(ctx, q, st, &pin, "system", nil); err != nil {
			return n, err
		}
	}
	return n, nil
}

// setCurrentBook changes students.current_book_id and logs the change (no-op when unchanged).
func (s *Server) setCurrentBook(ctx context.Context, q *db.Queries, st db.Student, to *string, by string, teacher *uuid.UUID) error {
	if (st.CurrentBookID == nil && to == nil) || (st.CurrentBookID != nil && to != nil && *st.CurrentBookID == *to) {
		return nil
	}
	if err := q.SetStudentCurrentBook(ctx, db.SetStudentCurrentBookParams{ID: st.ID, CurrentBookID: to}); err != nil {
		return err
	}
	return q.InsertCurrentBookEvent(ctx, db.InsertCurrentBookEventParams{StudentID: st.ID, FromBookID: st.CurrentBookID, ToBookID: to, ChangedBy: by, TeacherID: teacher, CreatedAt: s.now()})
}

// booksWithRecords: books in which the student has learnt anything (or, with assignments=true,
// also has an assignment). Used for the undo rule and the backfill.
func (s *Server) booksWithRecords(ctx context.Context, q *db.Queries, studentID uuid.UUID, assignments bool) (map[string]bool, error) {
	var units []string
	var err error
	if assignments {
		units, err = q.ListUnitIDsUsedByStudent(ctx, studentID)
	} else {
		units, err = q.ListLearningUnitIDsForStudent(ctx, studentID)
	}
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	for _, id := range units {
		if u, ok := s.content.Unit(id); ok {
			out[u.BookID] = true
		}
	}
	return out, nil
}

// bookWord is one distinct word of a book: the same word in two units (a revision unit
// repeats earlier words: same spelling and meaning) is one word, shown under its first unit, with its best status.
type bookWord struct {
	key    lexeme
	unitID string
	wordID string
	ids    []string // every occurrence (word ids)
}

// distinctWords lists the distinct words of some units (by spelling + meaning, decisions.md #75a).
func distinctWords(units []*content.Unit) []bookWord {
	var out []bookWord
	at := map[lexeme]int{}
	for _, u := range units {
		for _, w := range u.Words {
			// same spelling AND meaning: orange (橙子, Unit 4) and orange (橙色的, Unit 5) are two words
			k := lexeme{spelling.Normalize(w.Text), w.Zh}
			if i, ok := at[k]; ok {
				out[i].ids = append(out[i].ids, w.ID)
				continue
			}
			at[k] = len(out)
			out = append(out, bookWord{key: k, unitID: u.ID, wordID: w.ID, ids: []string{w.ID}})
		}
	}
	return out
}

// statusRank: which occurrence's status represents a repeated word (the best one).
var statusRank = map[api.WordStatus]int{
	api.WordStatusNotStarted: 0, api.WordStatusLearning: 1, api.WordStatusDormant: 2,
	api.WordStatusMastered: 3, api.WordStatusGraduated: 4,
}

// bestState is the word state of the occurrence with the best status.
func (s *Server) bestState(bw bookWord, byWord map[string]*db.WordState, now time.Time) api.WordState {
	best := s.wordStateDTO(byWord[bw.wordID], bw.wordID, bw.unitID, now)
	for _, id := range bw.ids[1:] {
		st := byWord[id]
		if st == nil {
			continue
		}
		d := s.wordStateDTO(st, id, st.UnitID, now)
		if statusRank[d.Status] > statusRank[best.Status] {
			d.WordId, d.UnitId = bw.wordID, bw.unitID
			best = d
		}
	}
	return best
}

// wordCounts counts the statuses of the distinct words of some units (a book).
func (s *Server) wordCounts(units []*content.Unit, byWord map[string]*db.WordState, now time.Time, view bankView) api.WordStatusCounts {
	c := api.WordStatusCounts{}
	for _, bw := range distinctWords(units) {
		c.Total++
		switch view.display(bw.key, s.bestState(bw, byWord, now).Status) {
		case api.WordStatusNotStarted:
			c.NotStarted++
		case api.WordStatusLearning:
			c.Learning++
		case api.WordStatusMastered:
			c.Mastered++
		case api.WordStatusDormant:
			c.Dormant++
		case api.WordStatusGraduated:
			c.Graduated++
		}
	}
	return c
}

func wordStateIndex(states []db.WordState) map[string]*db.WordState {
	m := make(map[string]*db.WordState, len(states))
	for i := range states {
		m[states[i].WordID] = &states[i]
	}
	return m
}

// validBooks checks that every book id is a book of the textbook.
func (s *Server) validBooks(textbookID string, ids []string) ([]string, error) {
	seen := map[string]bool{}
	var out []string
	for _, b := range ids {
		if seen[b] {
			continue
		}
		if err := s.validBook(textbookID, b); err != nil {
			return nil, err
		}
		seen[b] = true
		out = append(out, b)
	}
	return out, nil
}

// ---------------------------------------------------------------- teacher: grant / undo

func (s *Server) GrantBooks(ctx context.Context, req api.GrantBooksRequestObject) (api.GrantBooksResponseObject, error) {
	teacher := mustTeacher(ctx)
	sts, err := s.ownStudents(ctx, req.Body.StudentIds)
	if err != nil {
		return nil, err
	}
	var out api.BookGrantResult
	err = s.tx(ctx, func(q *db.Queries) error {
		for _, st := range sts {
			books, err := s.validBooks(st.TextbookID, req.Body.BookIds)
			if err != nil {
				return err
			}
			n, err := s.grantBooks(ctx, q, st.ID, teacher, books, "teacher", nil)
			if err != nil {
				return err
			}
			out.Granted += n
			out.Skipped += len(books) - n
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return api.GrantBooks200JSONResponse(out), nil
}

// ---------------------------------------------------------------- student: current book

func (s *Server) SetMyCurrentBook(ctx context.Context, req api.SetMyCurrentBookRequestObject) (api.SetMyCurrentBookResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	err = s.tx(ctx, func(q *db.Queries) error {
		g, err := s.grantsOf(ctx, q, st.ID)
		if err != nil {
			return err
		}
		if !g.has(req.Body.BookId) {
			return errForbidden()
		}
		b := req.Body.BookId
		return s.setCurrentBook(ctx, q, st, &b, "student", nil)
	})
	if err != nil {
		return nil, err
	}
	return api.SetMyCurrentBook204Response{}, nil
}

// ---------------------------------------------------------------- word lists

func (s *Server) bookWordStates(ctx context.Context, st db.Student, bookID string) (api.BookWordStates, error) {
	units, name, ok := s.bookUnits(st.TextbookID, bookID)
	if !ok {
		return api.BookWordStates{}, errNotFound("册")
	}
	states, err := s.q.ListWordStatesForStudent(ctx, st.ID)
	if err != nil {
		return api.BookWordStates{}, err
	}
	byWord := wordStateIndex(states)
	now := s.now()
	grants, err := s.grantsOf(ctx, s.q, st.ID)
	if err != nil {
		return api.BookWordStates{}, err
	}
	view, err := s.displayBank(ctx, st, grants, states, now)
	if err != nil {
		return api.BookWordStates{}, err
	}
	out := api.BookWordStates{BookId: bookID, BookName: name, Items: []api.WordState{}}
	for _, bw := range distinctWords(units) {
		item := s.bestState(bw, byWord, now)
		item.Status = view.display(bw.key, item.Status)
		out.Items = append(out.Items, item)
	}
	return out, nil
}

func (s *Server) ListMyBookWordStates(ctx context.Context, req api.ListMyBookWordStatesRequestObject) (api.ListMyBookWordStatesResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	g, err := s.grantsOf(ctx, s.q, st.ID)
	if err != nil {
		return nil, err
	}
	if !g.has(req.BookId) {
		return nil, errForbidden()
	}
	out, err := s.bookWordStates(ctx, st, req.BookId)
	if err != nil {
		return nil, err
	}
	return api.ListMyBookWordStates200JSONResponse(out), nil
}

func (s *Server) GetStudentBookWordStates(ctx context.Context, req api.GetStudentBookWordStatesRequestObject) (api.GetStudentBookWordStatesResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	out, err := s.bookWordStates(ctx, st, req.BookId)
	if err != nil {
		return nil, err
	}
	return api.GetStudentBookWordStates200JSONResponse(out), nil
}

// ---------------------------------------------------------------- teacher: book progress

func (s *Server) GetBookProgress(ctx context.Context, req api.GetBookProgressRequestObject) (api.GetBookProgressResponseObject, error) {
	teacher := mustTeacher(ctx)
	if req.Params.GroupId != nil {
		if _, err := s.ownGroup(ctx, *req.Params.GroupId); err != nil {
			return nil, err
		}
	}
	units, name, ok := s.bookUnits(s.content.DefaultTextbookID(), req.BookId)
	if !ok {
		return nil, errNotFound("册")
	}
	now := s.now()
	students, err := s.q.ListStudentsForTeacher(ctx, db.ListStudentsForTeacherParams{TeacherID: teacher, GroupID: req.Params.GroupId})
	if err != nil {
		return nil, err
	}
	grants, err := s.grantsByStudent(ctx, teacher)
	if err != nil {
		return nil, err
	}
	unitIDs := make([]string, len(units))
	for i, u := range units {
		unitIDs[i] = u.ID
	}
	states, err := s.q.ListWordStatesForTeacherUnits(ctx, db.ListWordStatesForTeacherUnitsParams{TeacherID: teacher, UnitIds: unitIDs})
	if err != nil {
		return nil, err
	}
	byStudent := map[uuid.UUID][]db.WordState{}
	for _, w := range states {
		byStudent[w.StudentID] = append(byStudent[w.StudentID], w)
	}
	var readers []readerBooks
	for _, st := range students {
		r := readerBooks{ID: st.ID, Textbook: st.TextbookID}
		hasBook := false
		for _, g := range grants[st.ID] {
			r.Books = append(r.Books, g.BookID)
			hasBook = hasBook || g.BookID == req.BookId
		}
		if hasBook {
			readers = append(readers, r)
		}
	}
	banks, err := s.readBanks(ctx, readers, now, bankScope{})
	if err != nil {
		return nil, err
	}
	latest, err := s.latestTestScores(ctx, teacher, req.BookId)
	if err != nil {
		return nil, err
	}
	out := api.BookProgress{BookId: req.BookId, BookName: name, UnitIds: unitIDs, GroupId: req.Params.GroupId, GeneratedAt: now, Students: []api.BookStudentProgress{}}
	out.WordCount = len(distinctWords(units))
	for _, st := range students {
		var grant *db.BookGrant
		for i := range grants[st.ID] {
			if grants[st.ID][i].BookID == req.BookId {
				grant = &grants[st.ID][i]
			}
		}
		if grant == nil || st.TextbookID != units[0].TextbookID {
			continue
		}
		row := api.BookStudentProgress{
			StudentId: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, GrantedAt: grant.GrantedAt,
			WordCounts: s.wordCounts(units, wordStateIndex(byStudent[st.ID]), now, banks[st.ID]),
		}
		if sc, ok := latest[st.ID]; ok {
			row.LatestTest = &sc
		}
		out.Students = append(out.Students, row)
	}
	return api.GetBookProgress200JSONResponse(out), nil
}

// ---------------------------------------------------------------- one-off backfill

const backfillBookGrants = "book_grants_v1"

// RunBackfills runs the one-off data jobs that need the content index (call after content
// is loaded). book_grants_v1: every existing student gets their current book (or the
// textbook's first book) plus every book in which they have learning records or an
// assignment (docs/book-access-design.md §2.2). Runs once, ever (data_backfills).
func (s *Server) RunBackfills(ctx context.Context) error {
	if err := s.backfillLeaves(ctx); err != nil {
		return err
	}
	done, err := s.q.BackfillDone(ctx, backfillBookGrants)
	if err != nil || done {
		return err
	}
	granted := 0
	err = s.tx(ctx, func(q *db.Queries) error {
		// one run at a time (two servers starting together)
		if _, err := q.BackfillDone(ctx, backfillBookGrants); err != nil {
			return err
		}
		students, err := q.ListAllStudentsForBackfill(ctx)
		if err != nil {
			return err
		}
		for _, st := range students {
			tb, ok := s.content.Textbook(st.TextbookID)
			if !ok {
				continue
			}
			used, err := s.booksWithRecords(ctx, q, st.ID, true)
			if err != nil {
				return err
			}
			var books []string
			if st.CurrentBookID != nil && tb.HasBook(*st.CurrentBookID) {
				books = append(books, *st.CurrentBookID)
			} else if fb := tb.FirstBookID(); fb != "" {
				books = append(books, fb)
			}
			for _, b := range tb.Books() {
				if used[b.ID] {
					books = append(books, b.ID)
				}
			}
			n, err := s.grantBooks(ctx, q, st.ID, st.TeacherID, books, "migration", nil)
			if err != nil {
				return err
			}
			granted += n
		}
		detail, _ := json.Marshal(map[string]int{"students": len(students), "grants": granted})
		return q.MarkBackfillDone(ctx, db.MarkBackfillDoneParams{Name: backfillBookGrants, Detail: detail})
	})
	if err != nil {
		var pe interface{ SQLState() string }
		if errors.As(err, &pe) && pe.SQLState() == "23505" {
			return nil // another server finished it first
		}
		return err
	}
	s.log.Info("backfill done", "name", backfillBookGrants, "grants", granted)
	return nil
}

// grantedUnit is studentUnit with the grants loaded (single-unit requests).
func (s *Server) grantedUnit(ctx context.Context, st db.Student, unitID string) (*content.Unit, bool) {
	g, err := allGrants(ctx, s.q, st.ID)
	if err != nil {
		return nil, false
	}
	return s.ownedUnit(st, g, unitID)
}

// studentBookDetails: the student's granted books for the teacher's detail page, with the
// undo rule and word counts.
func (s *Server) studentBookDetails(ctx context.Context, st db.Student, g grantSet, states []db.WordState, now time.Time, view bankView) ([]api.StudentBookDetail, error) {
	used, err := s.booksWithRecords(ctx, s.q, st.ID, true)
	if err != nil {
		return nil, err
	}
	byWord := wordStateIndex(states)
	names := map[uuid.UUID]string{}
	out := []api.StudentBookDetail{}
	for _, b := range s.grantedBooks(st.TextbookID, g) {
		gr := g[b.ID]
		units, _, _ := s.bookUnits(st.TextbookID, b.ID)
		d := api.StudentBookDetail{
			BookId: b.ID, BookName: b.Name, GrantedAt: gr.GrantedAt, Source: api.BookGrantSource(gr.Source),
			Undoable: !used[b.ID] && len(g) > 1, WordCounts: s.wordCounts(units, byWord, now, view),
		}
		if _, ok := names[gr.GrantedBy]; !ok {
			if t, err := s.q.GetTeacherByID(ctx, gr.GrantedBy); err == nil {
				names[gr.GrantedBy] = t.DisplayName
			}
		}
		if n, ok := names[gr.GrantedBy]; ok {
			d.GrantedByName = &n
		}
		out = append(out, d)
	}
	return out, nil
}

func (s *Server) revokeBook(ctx context.Context, q *db.Queries, teacher uuid.UUID, st db.Student, bookID string) error {
	g, err := s.grantsOf(ctx, q, st.ID)
	if err != nil {
		return err
	}
	grant, ok := g[bookID]
	if !ok {
		return errNotFound("开通记录")
	}
	used, err := s.booksWithRecords(ctx, q, st.ID, true)
	if err != nil {
		return err
	}
	if used[bookID] {
		return errConflict("grant_locked", "学生已经在这一册学习过（或有这一册的任务），不能取消开通。")
	}
	if len(g) == 1 {
		return errConflict("last_book", "这是学生唯一开通的册，不能取消。")
	}
	if _, err := q.DeleteBookGrant(ctx, db.DeleteBookGrantParams{StudentID: st.ID, BookID: bookID}); err != nil {
		return err
	}
	if err := q.InsertBookGrantEvent(ctx, db.InsertBookGrantEventParams{StudentID: st.ID, BookID: bookID, Action: "undo", Source: grant.Source, TeacherID: teacher, CreatedAt: s.now()}); err != nil {
		return err
	}
	// the current book must stay a granted one: the first remaining book (textbook order)
	if st.CurrentBookID != nil && *st.CurrentBookID == bookID {
		delete(g, bookID)
		var to *string
		if books := s.grantedBooks(st.TextbookID, g); len(books) > 0 {
			to = &books[0].ID
		}
		return s.setCurrentBook(ctx, q, st, to, "system", nil)
	}
	return nil
}
