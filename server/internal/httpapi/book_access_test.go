package httpapi_test

// Book access, book progress and the graduation test (decisions.md #75,
// docs/book-access-design.md §8 V1–V8), against a real PostgreSQL.

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/db"
)

const (
	bookA  = "tb1-g3a"
	bookB  = "tb1-g3b"
	unitB1 = "tb1-g3b-u1"
	unitB2 = "tb1-g3b-u2"
)

// twoBookContent builds a content dir with textbook tb1 = the real tb1-g3a-u1 (13 words) plus
// a small second book tb1-g3b with one unit of 4 words.
func twoBookContent(t *testing.T) string {
	t.Helper()
	src, _ := filepath.Abs("../../../content/tb1")
	dir := t.TempDir()
	tb := filepath.Join(dir, "tb1")
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(filepath.Join(tb, unitB1), 0o755))
	must(os.Symlink(filepath.Join(src, unitID), filepath.Join(tb, unitID)))
	raw, err := os.ReadFile(filepath.Join(src, "index.json"))
	must(err)
	var idx map[string]any
	must(json.Unmarshal(raw, &idx))
	type w struct {
		ID      string `json:"id"`
		Text    string `json:"text"`
		Zh      string `json:"zh"`
		Phonics []any  `json:"phonics"`
	}
	pack := map[string]any{"packVersion": "b1", "words": []w{
		{unitB1 + "-w001", "apple", "苹果", []any{}}, {unitB1 + "-w002", "banana", "香蕉", []any{}},
		{unitB1 + "-w003", "red panda", "小熊猫", []any{}}, {unitB1 + "-w004", "o'clock", "点钟", []any{}},
	}, "texts": []any{}}
	pb, _ := json.Marshal(pack)
	must(os.WriteFile(filepath.Join(tb, unitB1, "pack.b1.json"), pb, 0o644))
	// a revision unit repeating apple (same spelling, another word id) + one new word
	must(os.MkdirAll(filepath.Join(tb, unitB2), 0o755))
	rev := map[string]any{"packVersion": "b2", "words": []w{
		{unitB2 + "-w001", "Apple", "苹果", []any{}}, {unitB2 + "-w002", "cherry", "樱桃", []any{}},
	}, "texts": []any{}}
	rb, _ := json.Marshal(rev)
	must(os.WriteFile(filepath.Join(tb, unitB2, "pack.b2.json"), rb, 0o644))
	units := idx["units"].([]any)
	units = append(units, map[string]any{
		"unit": map[string]any{"id": unitB1, "title": "Unit 1 Fruit", "order": 1},
		"book": map[string]any{"id": bookB, "name": "三年级下册"}, "wordCount": 4, "pack": "tb1/" + unitB1 + "/pack.b1.json",
	}, map[string]any{
		"unit": map[string]any{"id": unitB2, "title": "Revision", "order": 2},
		"book": map[string]any{"id": bookB, "name": "三年级下册"}, "wordCount": 2, "pack": "tb1/" + unitB2 + "/pack.b2.json",
	})
	idx["units"] = units
	ib, _ := json.Marshal(idx)
	must(os.WriteFile(filepath.Join(tb, "index.json"), ib, 0o644))
	return dir
}

func (e *env) count(sql string, args ...any) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		e.t.Fatalf("%s: %v", sql, err)
	}
	return n
}

func bookIDs(r resp, key string) []string {
	var out []string
	for _, b := range r.body[key].([]any) {
		out = append(out, b.(map[string]any)["bookId"].(string))
	}
	sort.Strings(out)
	return out
}

func catalogBooks(r resp) []string {
	var out []string
	for _, b := range r.body["books"].([]any) {
		out = append(out, b.(map[string]any)["id"].(string))
	}
	return out
}

func studentWithBooks(e *env, c *client, num string, books ...string) (id, pw string) {
	e.t.Helper()
	r := c.post("/api/v1/students", map[string]any{"studentNumber": num, "displayName": "学生" + num, "password": "pass" + num, "bookIds": books})
	want(e.t, r, 201, "create "+num)
	return r.body["student"].(map[string]any)["id"].(string), "pass" + num
}

// V1 + V2 + V3 + V7: what a student can reach, granting, undo, current book, isolation.
func TestBookGrantsGateAndUndo(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	t1 := w.t1
	sid, pw := studentWithBooks(e, t1, "3001", bookA)
	s1 := "/api/v1/students/" + sid

	// the DTO lists the grant; no current book set yet → first granted book
	r := t1.get(s1 + "/progress")
	want(t, r, 200, "detail")
	if got := bookIDs(r, "books"); fmt.Sprint(got) != "["+bookA+"]" {
		t.Fatalf("books: %s", r.raw)
	}
	if e.count("SELECT count(*) FROM book_grant_events WHERE student_id=$1 AND action='grant' AND source='teacher'", sid) != 1 {
		t.Fatal("grant event missing")
	}

	sc := e.client()
	want(t, sc.loginStudent("3001", pw), 200, "login")
	home := sc.get("/api/v1/me/home")
	if bookIDs(home, "books")[0] != bookA || len(home.body["books"].([]any)) != 1 || home.body["currentBookId"] != bookA {
		t.Fatalf("home books: %s", home.raw)
	}
	for _, u := range home.body["units"].([]any) {
		if strings.HasPrefix(u.(map[string]any)["unitId"].(string), bookB) {
			t.Fatalf("ungranted unit on home: %s", home.raw)
		}
	}
	if got := catalogBooks(sc.get("/api/v1/content/units")); fmt.Sprint(got) != "["+bookA+"]" {
		t.Fatalf("catalog: %v", got)
	}
	// V1: every way into the ungranted book is refused
	want(t, sc.get("/api/v1/content/units/"+unitB1+"/manifest"), 403, "manifest of ungranted unit")
	want(t, sc.get("/content/tb1/"+unitB1+"/pack.b1.json"), 403, "pack file of ungranted unit")
	want(t, sc.get("/content/tb1/"+unitID+"/"+packFile(t)), 200, "pack file of granted unit")
	want(t, sc.get("/content/tb1/index.json"), 200, "textbook index")
	r = sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{map[string]any{
		"id": uuid.NewString(), "wordId": unitB1 + "-w001", "unitId": unitB1, "context": "learn", "activity": "S1_view", "correct": true, "clientTs": e.clock(),
	}}})
	want(t, r, 200, "batch")
	if rej := r.body["rejected"].([]any); len(rej) != 1 || rej[0].(map[string]any)["code"] != "unit_not_accessible" {
		t.Fatalf("attempt in ungranted book should be rejected: %s", r.raw)
	}
	want(t, sc.put("/api/v1/me/units/"+unitB1+"/progress", map[string]any{"position": map[string]any{}, "clientTs": e.clock()}), 404, "progress in ungranted unit")
	want(t, sc.get("/api/v1/me/word-states?unitId="+unitB1), 404, "word states of ungranted unit")
	want(t, sc.get("/api/v1/me/books/"+bookB+"/word-states"), 403, "book word list of ungranted book")
	want(t, sc.put("/api/v1/me/current-book", map[string]string{"bookId": bookB}), 403, "switch to ungranted book")
	// attempts must not be spoofable as test answers
	r = sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{map[string]any{
		"id": uuid.NewString(), "wordId": unitID + "-w001", "unitId": unitID, "context": "book_test", "activity": "BT_spell", "correct": true, "clientTs": e.clock(),
	}}})
	if rej := r.body["rejected"].([]any); len(rej) != 1 {
		t.Fatalf("book_test attempts cannot be uploaded: %s", r.raw)
	}

	r = sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{
		attempt(unitID+"-w001", "learn", "BT_spell", true, 0, e.clock()),
	}})
	want(t, r, 200, "reserved activity")
	if len(r.body["rejected"].([]any)) != 1 {
		t.Fatal("BT_spell is reserved for the graduation test in every context")
	}

	// V2: grant, skip, events
	r = t1.post("/api/v1/students:grantBooks", map[string]any{"studentIds": []string{sid}, "bookIds": []string{bookB, bookA}})
	want(t, r, 200, "grant")
	if r.body["granted"].(float64) != 1 || r.body["skipped"].(float64) != 1 {
		t.Fatalf("grant result: %s", r.raw)
	}
	want(t, t1.post("/api/v1/students:grantBooks", map[string]any{"studentIds": []string{sid}, "bookIds": []string{"nope"}}), 400, "unknown book")
	want(t, w.t2.post("/api/v1/students:grantBooks", map[string]any{"studentIds": []string{sid}, "bookIds": []string{bookB}}), 404, "other teacher cannot grant")
	want(t, sc.get("/api/v1/content/units/"+unitB1+"/manifest"), 200, "manifest after grant")
	want(t, sc.get("/content/tb1/"+unitB1+"/pack.b1.json"), 200, "pack after grant")

	// V3: the student switches the current book; logged
	want(t, sc.put("/api/v1/me/current-book", map[string]string{"bookId": bookB}), 204, "switch")
	if sc.get("/api/v1/me/home").body["currentBookId"] != bookB {
		t.Fatal("home should open on the chosen book")
	}
	if e.count("SELECT count(*) FROM current_book_events WHERE student_id=$1 AND changed_by='student' AND to_book_id=$2 AND from_book_id=$3", sid, bookB, bookA) != 1 {
		t.Fatal("current book event missing")
	}

	// undo before any learning: allowed; current book falls back; logged
	r = t1.get(s1 + "/progress")
	for _, b := range r.body["books"].([]any) {
		m := b.(map[string]any)
		if m["undoable"] != true {
			t.Fatalf("both books should be undoable now: %s", r.raw)
		}
	}
	// Old DELETE /students/{id}/books/{bookId} route is removed (Gate 2)
	if r := t1.del(s1 + "/books/" + bookB); r.status != 404 && r.status != 405 {
		t.Fatalf("expected old DELETE route removed (404/405), got %d", r.status)
	}
	revokeViaAccess := func(c *client, studentID, bookID string, includeShared bool) resp {
		prev := c.post("/api/v1/book-access", map[string]any{
			"action": "revoke", "studentIds": []string{studentID}, "bookIds": []string{bookID},
			"preview": true, "includeShared": includeShared,
		})
		if prev.status != 200 {
			return prev
		}
		return c.post("/api/v1/book-access", map[string]any{
			"action": "revoke", "studentIds": []string{studentID}, "bookIds": []string{bookID},
			"preview": false, "includeShared": includeShared, "confirm": prev.body["effects"],
		})
	}
	want(t, revokeViaAccess(w.t2, sid, bookB, false), 404, "other teacher cannot undo")
	want(t, revokeViaAccess(t1, sid, bookB, false), 200, "undo")
	if e.count("SELECT count(*) FROM book_grant_events WHERE student_id=$1 AND book_id=$2 AND action='undo'", sid, bookB) != 1 {
		t.Fatal("undo event missing")
	}
	if e.count("SELECT count(*) FROM current_book_events WHERE student_id=$1 AND changed_by='system' AND from_book_id=$2 AND to_book_id=$3", sid, bookB, bookA) != 1 {
		t.Fatal("current book should move to the remaining book when its grant is undone")
	}
	if sc.get("/api/v1/me/home").body["currentBookId"] != bookA {
		t.Fatal("falls back to the remaining book")
	}
	r = revokeViaAccess(t1, sid, bookA, false)
	want(t, r, 409, "last book")
	if r.body["code"] != "last_book" {
		t.Fatalf("code: %s", r.raw)
	}

	// once the student learns in a book, the grant is locked
	want(t, t1.post("/api/v1/students:grantBooks", map[string]any{"studentIds": []string{sid}, "bookIds": []string{bookB}}), 200, "grant again")
	r = sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{map[string]any{
		"id": uuid.NewString(), "wordId": unitB1 + "-w001", "unitId": unitB1, "context": "learn", "activity": "S1_view", "correct": true, "clientTs": e.clock(),
	}}})
	if len(r.body["acceptedIds"].([]any)) != 1 {
		t.Fatalf("attempt in granted book: %s", r.raw)
	}
	r = revokeViaAccess(t1, sid, bookB, false)
	want(t, r, 409, "locked")
	if r.body["code"] != "grant_locked" {
		t.Fatalf("code: %s", r.raw)
	}
	for _, b := range t1.get(s1 + "/progress").body["books"].([]any) {
		m := b.(map[string]any)
		// bookB has learning now; bookA has none and is not the last book
		if (m["bookId"] == bookB) == (m["undoable"] == true) {
			t.Fatalf("undoable flags: %v", m)
		}
	}

	// Even an older client must grant the book explicitly before publishing.
	sid2, _ := studentWithBooks(e, t1, "3002", bookA)
	body := map[string]any{"unitId": unitB1, "studentIds": []string{sid, sid2}}
	want(t, t1.post(v1+"assignments", body), 409, "no implicit grant")
	if e.count("SELECT count(*) FROM student_assignments WHERE student_id=$1", sid) != 0 {
		t.Fatal("partial publication")
	}
	want(t, t1.post(v1+"students:grantBooks", map[string]any{"studentIds": []string{sid2}, "bookIds": []string{bookB}}), 200, "explicit grant")
	r = t1.post(v1+"assignments", body)
	want(t, r, 200, "assign")
	if r.body["created"] != float64(2) || r.body["granted"] != float64(0) {
		t.Fatal("wrong assignment counts")
	}
	// an assignment alone locks the grant too
	if r := revokeViaAccess(t1, sid2, bookB, false); r.status != 409 {
		t.Fatalf("assigned book must not be undoable: %d", r.status)
	}

	// set-book to an ungranted book grants it and logs the change
	sid3, _ := studentWithBooks(e, t1, "3003", bookA)
	r = t1.post("/api/v1/students:setBook", map[string]any{"studentIds": []string{sid3, sid}, "bookId": bookB})
	want(t, r, 200, "setBook")
	if r.body["updated"].(float64) != 2 || r.body["granted"].(float64) != 1 {
		t.Fatalf("setBook: %s", r.raw)
	}
	if e.count("SELECT count(*) FROM current_book_events WHERE student_id=$1 AND changed_by='teacher' AND to_book_id=$2", sid3, bookB) != 1 {
		t.Fatal("teacher current-book change not logged")
	}
	r = t1.patch("/api/v1/students/"+sid3, map[string]any{"currentBookId": bookA})
	want(t, r, 200, "patch book")
	if r.body["currentBookId"] != bookA || len(r.body["books"].([]any)) != 2 {
		t.Fatalf("patch: %s", r.raw)
	}

	// granting an earlier book never moves the child's home (the current book is stored)
	sidB, pwB := studentWithBooks(e, t1, "3008", bookB)
	want(t, t1.post("/api/v1/students:grantBooks", map[string]any{"studentIds": []string{sidB}, "bookIds": []string{bookA}}), 200, "grant earlier book")
	scB := e.client()
	want(t, scB.loginStudent("3008", pwB), 200, "login 3008")
	if scB.get("/api/v1/me/home").body["currentBookId"] != bookB {
		t.Fatal("a new (earlier) book must not change the current book")
	}
	// a student whose current book was never stored (from before) is pinned before a grant lands
	if _, err := e.pool.Exec(context.Background(), "UPDATE students SET current_book_id = NULL WHERE id = $1", sidB); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(context.Background(), "DELETE FROM book_grants WHERE student_id = $1 AND book_id = $2", sidB, bookA); err != nil {
		t.Fatal(err)
	}
	want(t, t1.post("/api/v1/students:grantBooks", map[string]any{"studentIds": []string{sidB}, "bookIds": []string{bookA}}), 200, "grant again")
	if scB.get("/api/v1/me/home").body["currentBookId"] != bookB || e.count("SELECT count(*) FROM current_book_events WHERE student_id=$1 AND changed_by='system' AND to_book_id=$2", sidB, bookB) != 1 {
		t.Fatal("legacy student must be pinned to the book they were on")
	}

	// creating with currentBookId only grants that book; creating with nothing grants the first book
	r = t1.post("/api/v1/students", map[string]any{"studentNumber": "3004", "displayName": "四", "currentBookId": bookB})
	want(t, r, 201, "create with current book")
	if got := r.body["student"].(map[string]any)["books"].([]any); len(got) != 1 || got[0].(map[string]any)["bookId"] != bookB {
		t.Fatalf("create: %s", r.raw)
	}
	r = t1.post("/api/v1/students", map[string]any{"studentNumber": "3005", "displayName": "五"})
	if got := r.body["student"].(map[string]any)["books"].([]any); len(got) != 1 || got[0].(map[string]any)["bookId"] != bookA {
		t.Fatalf("default book: %s", r.raw)
	}
	// import grants the chosen books to every row
	r = t1.post("/api/v1/students:import", map[string]any{"csv": "3006,六\n3007,七\n", "confirm": true, "bookIds": []string{bookA, bookB}})
	want(t, r, 200, "import")
	if e.count("SELECT count(*) FROM book_grants g JOIN students s ON s.id=g.student_id WHERE s.student_number IN ('3006','3007')") != 4 {
		t.Fatal("import grants")
	}
	// the list carries books
	for _, it := range t1.get("/api/v1/students").body["items"].([]any) {
		if len(it.(map[string]any)["books"].([]any)) == 0 {
			t.Fatalf("every student has a book: %v", it)
		}
	}
}

func packFile(t *testing.T) string {
	t.Helper()
	m, _ := filepath.Glob("../../../content/tb1/" + unitID + "/pack.*.json")
	if len(m) != 1 {
		t.Fatal("pack not found")
	}
	return filepath.Base(m[0])
}

// V4: the progress bar and the word list come straight from word_states.
func TestBookProgressAndWordList(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	sid, pw := studentWithBooks(e, w.t1, "4001", bookA, bookB)
	other, _ := studentWithBooks(e, w.t1, "4002", bookB) // no bookA: not in bookA's progress
	sc := e.client()
	want(t, sc.loginStudent("4001", pw), 200, "login")
	now := e.clock()
	// S1 → learning for w001..w003; S5 unaided → mastered for w001, w002
	var atts []any
	for i := 1; i <= 3; i++ {
		atts = append(atts, attempt(fmt.Sprintf("%s-w%03d", unitID, i), "learn", "S1_view", true, 0, now))
	}
	for i := 1; i <= 2; i++ {
		atts = append(atts, attempt(fmt.Sprintf("%s-w%03d", unitID, i), "learn", "S5_spell", true, 0, now))
	}
	r := sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": atts})
	want(t, r, 200, "batch")

	r = w.t1.get("/api/v1/books/" + bookA + "/progress")
	want(t, r, 200, "book progress")
	if r.body["wordCount"].(float64) != 13 {
		t.Fatalf("word count: %s", r.raw)
	}
	rows := r.body["students"].([]any)
	var mine map[string]any
	for _, row := range rows {
		m := row.(map[string]any)
		if m["studentId"] == other {
			t.Fatalf("a student without the book is listed: %s", r.raw)
		}
		if m["studentId"] == sid {
			mine = m
		}
	}
	if len(rows) != 2 || mine == nil { // 4001 + the world's 1001 (first book by default)
		t.Fatalf("students with the book: %s", r.raw)
	}
	c := mine["wordCounts"].(map[string]any)
	if c["mastered"].(float64)+c["graduated"].(float64) != 2 || c["learning"].(float64) != 1 || c["notStarted"].(float64) != 10 || c["total"].(float64) != 13 {
		t.Fatalf("counts: %v", c)
	}
	// cross-check against the database
	if e.count("SELECT count(*) FROM word_states WHERE student_id=$1 AND has_mastered_once AND unit_id LIKE 'tb1-g3a-%'", sid) != 2 {
		t.Fatal("db disagrees")
	}
	want(t, w.t2.get("/api/v1/books/"+bookA+"/progress"), 200, "other teacher")
	for _, row := range w.t2.get("/api/v1/books/" + bookA + "/progress").body["students"].([]any) {
		if row.(map[string]any)["studentId"] != w.s2id {
			t.Fatal("the other teacher sees only their own students")
		}
	}
	want(t, w.t1.get("/api/v1/books/nope/progress"), 404, "unknown book")

	// the word list: every word of the book, same statuses (teacher and student)
	for _, rr := range []resp{w.t1.get("/api/v1/students/" + sid + "/books/" + bookA + "/word-states"), sc.get("/api/v1/me/books/" + bookA + "/word-states")} {
		want(t, rr, 200, "word list")
		items := rr.body["items"].([]any)
		if len(items) != 13 || rr.body["bookName"] != "三年级上册" {
			t.Fatalf("word list: %s", rr.raw)
		}
		st := map[string]int{}
		for _, it := range items {
			st[it.(map[string]any)["status"].(string)]++
		}
		if st["mastered"] != 2 || st["learning"] != 1 || st["not_started"] != 10 {
			t.Fatalf("statuses: %v", st)
		}
	}
	want(t, w.t2.get("/api/v1/students/"+sid+"/books/"+bookA+"/word-states"), 404, "isolation")
	// a repeated word (revision unit) is one word of the book, with its best status
	r = sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{
		inUnit(attempt(unitB2+"-w001", "learn", "S1_view", true, 0, now), unitB2), inUnit(attempt(unitB2+"-w001", "learn", "S5_spell", true, 0, now), unitB2),
	}})
	if len(r.body["acceptedIds"].([]any)) != 2 {
		t.Fatalf("revision attempts: %s", r.raw)
	}
	want(t, r, 200, "learn the revision apple")
	rb := sc.get("/api/v1/me/books/" + bookB + "/word-states")
	items := rb.body["items"].([]any)
	if len(items) != 5 {
		t.Fatalf("6 words with one repeat = 5 distinct: %s", rb.raw)
	}
	first := items[0].(map[string]any)
	if first["wordId"] != unitB1+"-w001" || first["unitId"] != unitB1 || first["status"] != "mastered" {
		t.Fatalf("apple is listed once, under its first unit, with the best status: %v", first)
	}
	rp := w.t1.get("/api/v1/books/" + bookB + "/progress")
	if rp.body["wordCount"].(float64) != 5 {
		t.Fatalf("book word count: %s", rp.raw)
	}
	for _, row := range rp.body["students"].([]any) {
		m := row.(map[string]any)
		c := m["wordCounts"].(map[string]any)
		if m["studentId"] == sid && (c["total"].(float64) != 5 || c["mastered"].(float64) != 1) {
			t.Fatalf("book counts: %v", c)
		}
	}

	// home carries per-book counts
	home := sc.get("/api/v1/me/home")
	for _, b := range home.body["books"].([]any) {
		m := b.(map[string]any)
		if m["bookId"] == bookA && m["wordCounts"].(map[string]any)["mastered"].(float64) != 2 {
			t.Fatalf("home book counts: %s", home.raw)
		}
	}
}

func TestPendingGraduationTestLocksGrant(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	sid, _ := studentWithBooks(e, w.t1, "5011", bookA, bookB)
	r := w.t1.post("/api/v1/book-tests", map[string]any{"bookId": bookB, "studentIds": []string{sid}, "size": 30})
	want(t, r, 201, "assign test")
	path := "/api/v1/students/" + sid
	for _, item := range w.t1.get(path + "/progress").body["books"].([]any) {
		book := item.(map[string]any)
		if book["undoable"] != (book["bookId"] == bookA) {
			t.Errorf("only the book with a pending test should be locked: %v", book)
		}
	}
	prev := w.t1.post("/api/v1/book-access", map[string]any{
		"action": "revoke", "studentIds": []string{sid}, "bookIds": []string{bookB}, "preview": true,
	})
	want(t, prev, 200, "preview pending test lock")
	want(t, w.t1.post("/api/v1/book-access", map[string]any{
		"action": "revoke", "studentIds": []string{sid}, "bookIds": []string{bookB},
		"preview": false, "confirm": prev.body["effects"],
	}), 409, "pending test needs the book's content")
}

func TestGraduationTestResumeAfterOutOfOrderUpload(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	sid, pw := studentWithBooks(e, w.t1, "5012", bookB)
	r := w.t1.post("/api/v1/book-tests", map[string]any{"bookId": bookB, "studentIds": []string{sid}, "size": 30})
	want(t, r, 201, "assign test")
	path := "/api/v1/me/book-tests/" + r.body["id"].(string)
	sc := e.client()
	want(t, sc.loginStudent("5012", pw), 200, "login")
	items := sc.get(path).body["items"].([]any)
	submit := func(i int, position float64) {
		t.Helper()
		r := sc.post(path+"/answers", map[string]any{"answers": []any{map[string]any{
			"id": uuid.NewString(), "wordId": items[i].(map[string]any)["wordId"], "answer": "", "clientTs": e.clock(),
		}}})
		want(t, r, 200, "upload")
		if r.body["position"] != position || sc.get(path).body["test"].(map[string]any)["position"] != position {
			t.Fatalf("after answering word %d, expected resume position %v, got %s", i, position, r.raw)
		}
	}
	submit(1, 0)
	submit(0, 2)
}

// V5: the graduation test: sample, grading, measurement only, results.
func TestGraduationTest(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	t1 := w.t1
	sa, pwa := studentWithBooks(e, t1, "5001", bookA)
	sb, pwb := studentWithBooks(e, t1, "5002", bookA)
	sn, _ := studentWithBooks(e, t1, "5003", bookB) // without bookA

	want(t, t1.post("/api/v1/book-tests", map[string]any{"bookId": bookA, "studentIds": []string{sa}, "size": 29}), 400, "size below 30")
	want(t, t1.post("/api/v1/book-tests", map[string]any{"bookId": bookA, "studentIds": []string{sa}, "size": 51}), 400, "size above 50")
	r := t1.post("/api/v1/book-tests", map[string]any{"bookId": bookA, "studentIds": []string{sa, sn}, "size": 30})
	want(t, r, 400, "student without the book")
	if !strings.Contains(r.body["message"].(string), "学生5003") {
		t.Fatalf("message names the student: %s", r.raw)
	}
	want(t, w.t2.post("/api/v1/book-tests", map[string]any{"bookId": bookA, "studentIds": []string{sa}, "size": 30}), 404, "other teacher's student")
	r = t1.post("/api/v1/book-tests", map[string]any{"bookId": bookA, "studentIds": []string{sa, sb}, "size": 30})
	want(t, r, 201, "create")
	testID := r.body["id"].(string)
	if r.body["wordCount"].(float64) != 13 || r.body["requestedSize"].(float64) != 30 {
		t.Fatalf("a 13-word book gives all 13 words: %s", r.raw)
	}

	// the student sees it on home and gets the fixed word list
	sc := e.client()
	want(t, sc.loginStudent("5001", pwa), 200, "login a")
	home := sc.get("/api/v1/me/home")
	bt := home.body["bookTests"].([]any)
	if len(bt) != 1 || bt[0].(map[string]any)["status"] != "not_started" {
		t.Fatalf("home tests: %s", home.raw)
	}
	r = sc.get("/api/v1/me/book-tests/" + testID)
	want(t, r, 200, "get test")
	items := r.body["items"].([]any)
	if len(items) != 13 || r.body["result"] != nil {
		t.Fatalf("test: %s", r.raw)
	}
	seen := map[string]bool{}
	for _, it := range items {
		id := it.(map[string]any)["wordId"].(string)
		if seen[id] {
			t.Fatal("duplicate word")
		}
		seen[id] = true
	}
	// the other student gets the same words in the same order
	sc2 := e.client()
	want(t, sc2.loginStudent("5002", pwb), 200, "login b")
	if r2 := sc2.get("/api/v1/me/book-tests/" + testID); fmt.Sprint(r2.body["items"]) != fmt.Sprint(items) {
		t.Fatal("every student gets the same words")
	}
	// a student it wasn't given to: 404
	scn := e.client()
	want(t, scn.loginStudent("5003", "pass5003"), 200, "login n")
	want(t, scn.get("/api/v1/me/book-tests/"+testID), 404, "not given")

	// word texts for answering
	text := map[string]string{}
	var pack struct {
		Words []struct{ ID, Text string } `json:"words"`
	}
	raw, _ := os.ReadFile("../../../content/tb1/" + unitID + "/" + packFile(t))
	_ = json.Unmarshal(raw, &pack)
	for _, wd := range pack.Words {
		text[wd.ID] = wd.Text
	}
	wordStatesBefore := e.count("SELECT count(*) FROM word_states WHERE student_id=$1", sa)

	// answer: first 10 right (with case/space/period variants), the rest wrong
	answer := func(i int) map[string]any {
		id := items[i].(map[string]any)["wordId"].(string)
		a := text[id]
		switch {
		case i == 0:
			a = strings.ToUpper(a)
		case i == 1:
			a = "  " + a + ". "
		case i >= 10:
			a = a + "x"
		}
		return map[string]any{"id": uuid.NewString(), "wordId": id, "answer": a, "clientTs": e.clock(), "responseMs": 1200}
	}
	first := []any{}
	for i := 0; i < 5; i++ {
		first = append(first, answer(i))
	}
	r = sc.post("/api/v1/me/book-tests/"+testID+"/answers", map[string]any{"answers": first, "timeSpentDeltaMs": 30000})
	want(t, r, 200, "answers 1")
	if r.body["position"].(float64) != 5 || r.body["total"].(float64) != 13 {
		t.Fatalf("progress: %s", r.raw)
	}
	// no right/wrong in the response, and none before the end
	if strings.Contains(string(r.raw), "correct") {
		t.Fatalf("no feedback during the test: %s", r.raw)
	}
	// a replay (same ids) and a second answer to the same word are ignored
	dup := first[0].(map[string]any)
	again := map[string]any{"id": uuid.NewString(), "wordId": dup["wordId"], "answer": "wrong", "clientTs": e.clock()}
	r = sc.post("/api/v1/me/book-tests/"+testID+"/answers", map[string]any{"answers": append(first, again), "timeSpentDeltaMs": 30000})
	if r.body["position"].(float64) != 5 {
		t.Fatalf("replay must not count: %s", r.raw)
	}
	want(t, sc.post("/api/v1/me/book-tests/"+testID+"/answers", map[string]any{"answers": []any{map[string]any{"id": uuid.NewString(), "wordId": unitB1 + "-w001", "answer": "apple", "clientTs": e.clock()}}}), 400, "word not in test")
	r = sc.post("/api/v1/me/book-tests/"+testID+"/complete", nil)
	want(t, r, 409, "complete too early")
	if sc.get("/api/v1/me/home").body["bookTests"].([]any)[0].(map[string]any)["status"] != "in_progress" {
		t.Fatal("in progress after the first answers")
	}
	rest := []any{}
	for i := 5; i < 13; i++ {
		rest = append(rest, answer(i))
	}
	want(t, sc.post("/api/v1/me/book-tests/"+testID+"/answers", map[string]any{"answers": rest}), 200, "answers 2")
	r = sc.post("/api/v1/me/book-tests/"+testID+"/complete", nil)
	want(t, r, 200, "complete")
	res := r.body["result"].(map[string]any)
	if res["correctCount"].(float64) != 10 || res["totalCount"].(float64) != 13 || res["percent"].(float64) != 77 {
		t.Fatalf("result: %s", r.raw)
	}
	ans := res["answers"].([]any)
	if len(ans) != 13 || ans[0].(map[string]any)["correct"] != true || ans[12].(map[string]any)["correct"] != false {
		t.Fatalf("answers: %s", r.raw)
	}
	want(t, sc.post("/api/v1/me/book-tests/"+testID+"/complete", nil), 200, "complete is idempotent")
	// student b answers one word and stops: not part of the per-word / per-unit figures
	bAns := map[string]any{"id": uuid.NewString(), "wordId": items[0].(map[string]any)["wordId"], "answer": "zzz", "clientTs": e.clock()}
	want(t, sc2.post("/api/v1/me/book-tests/"+testID+"/answers", map[string]any{"answers": []any{bAns}}), 200, "b answers one")
	r = sc.post("/api/v1/me/book-tests/"+testID+"/answers", map[string]any{"answers": []any{answer(0)}})
	want(t, r, 409, "no answers after completion")

	// measurement only: word states untouched, attempts stored as book_test
	if e.count("SELECT count(*) FROM word_states WHERE student_id=$1", sa) != wordStatesBefore {
		t.Fatal("the test must not create or change word states")
	}
	if e.count("SELECT count(*) FROM attempts WHERE student_id=$1 AND context='book_test' AND activity='BT_spell' AND book_test_id=$2", sa, testID) != 13 {
		t.Fatal("13 test attempts expected")
	}
	if e.count("SELECT count(*) FROM daily_reviews WHERE student_id=$1", sa) != 0 {
		t.Fatal("no review list from a test")
	}

	// teacher results
	r = t1.get("/api/v1/book-tests/" + testID)
	want(t, r, 200, "detail")
	ts := r.body["test"].(map[string]any)
	if ts["counts"].(map[string]any)["completed"].(float64) != 1 || ts["counts"].(map[string]any)["inProgress"].(float64) != 1 || ts["averagePercent"].(float64) != 77 {
		t.Fatalf("summary: %s", r.raw)
	}
	words := r.body["words"].([]any)
	right := 0
	for _, wd := range words {
		m := wd.(map[string]any)
		if m["answeredCount"].(float64) != 1 {
			t.Fatalf("each word answered once: %v", m)
		}
		right += int(m["correctCount"].(float64))
	}
	units := r.body["units"].([]any)
	if right != 10 || len(units) != 1 || units[0].(map[string]any)["correctCount"].(float64) != 10 || units[0].(map[string]any)["wordCount"].(float64) != 13 {
		t.Fatalf("per word/unit: %s", r.raw)
	}
	for _, st := range r.body["students"].([]any) {
		m := st.(map[string]any)
		if m["studentId"] == sa && (m["percent"].(float64) != 77 || len(m["answers"].([]any)) != 13 || m["timeSpentMs"].(float64) != 30000) {
			t.Fatalf("student result: %v", m)
		}
		if m["studentId"] == sb && (m["status"] != "in_progress" || m["answeredCount"].(float64) != 1) {
			t.Fatalf("b: %v", m)
		}
	}
	want(t, w.t2.get("/api/v1/book-tests/"+testID), 404, "other teacher")
	if len(w.t2.get("/api/v1/book-tests").body["items"].([]any)) != 0 {
		t.Fatal("other teacher's list is empty")
	}
	if l := t1.get("/api/v1/book-tests").body["items"].([]any); len(l) != 1 {
		t.Fatal("list")
	}
	// latest score shows in book progress
	for _, st := range t1.get("/api/v1/books/" + bookA + "/progress").body["students"].([]any) {
		m := st.(map[string]any)
		if m["studentId"] == sa && m["latestTest"].(map[string]any)["percent"].(float64) != 77 {
			t.Fatalf("latest test: %v", m)
		}
		if m["studentId"] == sb && m["latestTest"] != nil {
			t.Fatalf("b has no score: %v", m)
		}
	}
	// A's 10/13 and B's 7/13 give 17/26 = 65.38%. Averaging the two
	// rounded percentages (77 and 54) instead would give 66%.
	var remaining []any
	for i := 1; i < len(items); i++ {
		a := answer(i)
		if i > 7 {
			a["answer"] = ""
		}
		remaining = append(remaining, a)
	}
	want(t, sc2.post("/api/v1/me/book-tests/"+testID+"/answers", map[string]any{"answers": remaining}), 200, "finish b's answers")
	want(t, sc2.post("/api/v1/me/book-tests/"+testID+"/complete", nil), 200, "b completes")
	r = t1.get("/api/v1/book-tests/" + testID)
	if got := r.body["test"].(map[string]any)["averagePercent"]; got != float64(65) {
		t.Fatalf("expected class average rounded once to 65%%, got %v", got)
	}
}

// V8: existing students get their books, once.
func TestBookGrantBackfill(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	ctx := context.Background()
	q := db.New(e.pool)
	// simulate students from before the migration: no grants, no events, backfill not run
	sid, _ := studentWithBooks(e, w.t1, "6001", bookA)
	sid2, _ := studentWithBooks(e, w.t1, "6002", bookA)
	sid3, _ := studentWithBooks(e, w.t1, "6003", bookA)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := e.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	exec("DELETE FROM book_grant_events; DELETE FROM book_grants; DELETE FROM data_backfills")
	exec("UPDATE students SET current_book_id = NULL")
	// 6001: learnt in bookB (word state) → bookA (first book) + bookB
	exec("INSERT INTO word_states (student_id, word_id, unit_id) VALUES ($1, $2, $3)", sid, unitB1+"-w001", unitB1)
	// 6002: current book bookB, nothing else → bookB only
	exec("UPDATE students SET current_book_id = $2 WHERE id = $1", sid2, bookB)
	// 6003: an assignment in bookB → bookA + bookB
	exec("INSERT INTO student_assignments (student_id, unit_id, assigned_by) SELECT $1, $2, teacher_id FROM students WHERE id = $1", sid3, unitB1)

	if err := e.srv.RunBackfills(ctx); err != nil {
		t.Fatal(err)
	}
	got := func(id string) string {
		rows, _ := q.ListBookGrantsForStudent(ctx, uuid.MustParse(id))
		var b []string
		for _, r := range rows {
			if r.Source != "migration" {
				t.Fatalf("source: %v", r)
			}
			b = append(b, r.BookID)
		}
		sort.Strings(b)
		return strings.Join(b, ",")
	}
	if got(sid) != bookA+","+bookB || got(sid2) != bookB || got(sid3) != bookA+","+bookB || got(w.s1id) != bookA {
		t.Fatalf("backfill: %s | %s | %s | %s", got(sid), got(sid2), got(sid3), got(w.s1id))
	}
	if e.count("SELECT count(*) FROM book_grant_events WHERE source='migration'") != e.count("SELECT count(*) FROM book_grants") {
		t.Fatal("every backfilled grant has an event")
	}
	// runs once: an undo afterwards is not re-granted on the next start
	exec("DELETE FROM book_grants WHERE student_id = $1 AND book_id = $2", sid3, bookA)
	if err := e.srv.RunBackfills(ctx); err != nil {
		t.Fatal(err)
	}
	if got(sid3) != bookB {
		t.Fatal("backfill must run only once")
	}
	if e.count("SELECT count(*) FROM data_backfills WHERE name='book_grants_v1'") != 1 {
		t.Fatal("marker")
	}
}

func inUnit(a map[string]any, unit string) map[string]any { a["unitId"] = unit; return a }
