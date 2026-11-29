package httpapi_test

// Integration tests against a real PostgreSQL (SPEC 10.10 items 2–4).
// Set TEST_DATABASE_URL (default postgres:///vocab_test?sslmode=disable); the schema in
// that database is dropped and recreated. Tests are skipped if it is unreachable.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/httpapi"
	"github.com/houx15/vocab-builder/server/internal/migrate"
)

const unitID = "tb1-g3a-u1"

type env struct {
	t    *testing.T
	ts   *httptest.Server
	pool *pgxpool.Pool
	mu   sync.Mutex
	now  time.Time
	srv  *httpapi.Server
}

func (e *env) setNow(t time.Time) { e.mu.Lock(); e.now = t; e.mu.Unlock() }
func (e *env) clock() time.Time   { e.mu.Lock(); defer e.mu.Unlock(); return e.now }

func setup(t *testing.T) *env {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres:///vocab_test?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err == nil {
		err = pool.Ping(ctx)
	}
	if err != nil {
		t.Skipf("no test database (%v)", err)
	}
	if _, err := pool.Exec(ctx, "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); err != nil {
		t.Fatal(err)
	}
	if err := migrate.Up(ctx, pool); err != nil {
		t.Fatal(err)
	}
	vars := map[string]string{
		"DATABASE_URL":  dsn,
		"SIGNING_KEY":   strings.Repeat("s", 40),
		"CONTENT_DIR":   "../../../content",
		"STORAGE_DIR":   t.TempDir(),
		"COOKIE_SECURE": "false",
	}
	cfg, err := config.LoadFrom(func(k string) (string, bool) { v, ok := vars[k]; return v, ok })
	if err != nil {
		t.Fatal(err)
	}
	store, err := content.Load(cfg.ContentDir)
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv, err := httpapi.New(*cfg, pool, store, log)
	if err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, pool: pool, srv: srv}
	// 18:00 in New York on a weekday
	e.setNow(time.Date(2026, 11, 30, 23, 0, 0, 0, time.UTC))
	srv.SetClock(e.clock)
	h, err := httpapi.Handler(srv, log, nil)
	if err != nil {
		t.Fatal(err)
	}
	e.ts = httptest.NewServer(h)
	t.Cleanup(func() { e.ts.Close(); pool.Close() })
	return e
}

func (e *env) createTeacher(username, password string) {
	e.t.Helper()
	hash, _ := auth.HashPassword(password)
	_, err := db.New(e.pool).CreateTeacher(context.Background(), db.CreateTeacherParams{ID: uuid.New(), Username: username, PasswordHash: hash, DisplayName: username})
	if err != nil {
		e.t.Fatal(err)
	}
}

// client is a browser-like session: cookie jar + CSRF header.
type client struct {
	e    *env
	http *http.Client
	csrf string
}

func (e *env) client() *client {
	jar, _ := cookiejar.New(nil)
	return &client{e: e, http: &http.Client{Jar: jar}}
}

type resp struct {
	status int
	body   map[string]any
	raw    []byte
}

func (c *client) do(method, path string, body any, withCSRF bool) resp {
	c.e.t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.e.ts.URL+path, r)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if withCSRF && c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.e.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	out := resp{status: res.StatusCode, raw: raw}
	_ = json.Unmarshal(raw, &out.body)
	return out
}

func (c *client) get(path string) resp            { return c.do("GET", path, nil, true) }
func (c *client) post(path string, body any) resp { return c.do("POST", path, body, true) }
func (c *client) put(path string, body any) resp  { return c.do("PUT", path, body, true) }

func (c *client) loginTeacher(u, p string) {
	c.e.t.Helper()
	r := c.do("POST", "/api/v1/auth/teacher/login", map[string]string{"username": u, "password": p}, false)
	if r.status != 200 {
		c.e.t.Fatalf("teacher login: %d %s", r.status, r.raw)
	}
	c.csrf = r.body["csrfToken"].(string)
}

func (c *client) loginStudent(num, p string) resp {
	r := c.do("POST", "/api/v1/auth/student/login", map[string]string{"studentNumber": num, "password": p}, false)
	if r.status == 200 {
		c.csrf = r.body["csrfToken"].(string)
	}
	return r
}

func want(t *testing.T, r resp, status int, ctx string) {
	t.Helper()
	if r.status != status {
		t.Fatalf("%s: want %d, got %d: %s", ctx, status, r.status, r.raw)
	}
}

// world: two teachers, each with a class and one student.
type world struct {
	t1, t2         *client
	class1, class2 string
	s1num, s1pw    string
	s1id           string
	s2num, s2pw    string
}

func makeWorld(e *env) *world {
	w := &world{t1: e.client(), t2: e.client()}
	e.createTeacher("teacher1", "password-one!")
	e.createTeacher("teacher2", "password-two!")
	w.t1.loginTeacher("teacher1", "password-one!")
	w.t2.loginTeacher("teacher2", "password-two!")
	r := w.t1.post("/api/v1/classes", map[string]string{"name": "三年级（2）班", "textbookId": "tb1"})
	want(e.t, r, 201, "create class 1")
	w.class1 = r.body["id"].(string)
	r = w.t2.post("/api/v1/classes", map[string]string{"name": "三年级（3）班", "textbookId": "tb1"})
	want(e.t, r, 201, "create class 2")
	w.class2 = r.body["id"].(string)
	r = w.t1.post("/api/v1/classes/"+w.class1+"/students", map[string]string{"studentNumber": "1001", "displayName": "王小明"})
	want(e.t, r, 201, "create student 1")
	cred := r.body["credential"].(map[string]any)
	w.s1num, w.s1pw, w.s1id = "1001", cred["password"].(string), cred["studentId"].(string)
	r = w.t2.post("/api/v1/classes/"+w.class2+"/students", map[string]any{"studentNumber": "2001", "displayName": "李悦然", "password": "abcd"})
	want(e.t, r, 201, "create student 2")
	w.s2num, w.s2pw = "2001", "abcd"
	return w
}

// ---------------------------------------------------------------- tests

func TestAccessIsolation(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	anon := e.client()

	// unauthenticated: no business endpoint, no content
	for _, p := range []string{"/api/v1/classes", "/api/v1/me/home", "/api/v1/auth/me", "/api/v1/content/units/" + unitID + "/manifest"} {
		want(t, anon.get(p), 401, "anon "+p)
	}
	want(t, anon.get("/content/tb1/index.json"), 401, "anon content")

	// class detail works with a student who has never logged in (regression: NULL last_active_at)
	r0 := w.t1.get("/api/v1/classes/" + w.class1)
	want(t, r0, 200, "t1 get own class")
	if st := r0.body["students"].([]any)[0].(map[string]any); st["lastActiveAt"] != nil {
		t.Fatalf("never-logged-in student should have no lastActiveAt: %v", st)
	}

	// teacher 2 cannot touch teacher 1's class or student (404, indistinguishable from missing)
	want(t, w.t2.get("/api/v1/classes/"+w.class1), 404, "t2 get class1")
	want(t, w.t2.post("/api/v1/classes/"+w.class1+"/students", map[string]string{"studentNumber": "9", "displayName": "x"}), 404, "t2 add to class1")
	want(t, w.t2.get("/api/v1/classes/"+w.class1+"/dashboard?unitId="+unitID), 404, "t2 dashboard class1")
	want(t, w.t2.get("/api/v1/students/"+w.s1id+"/progress"), 404, "t2 progress s1")
	want(t, w.t2.post("/api/v1/students/"+w.s1id+"/reset-password", map[string]any{}), 404, "t2 reset s1")
	want(t, w.t2.do("DELETE", "/api/v1/students/"+w.s1id, nil, true), 404, "t2 delete s1")
	want(t, w.t2.get("/api/v1/classes/"+w.class1+"/students:credentials"), 404, "t2 credentials class1")
	// teacher 2's own list only contains class 2
	r := w.t2.get("/api/v1/classes")
	want(t, r, 200, "t2 list")
	if items := r.body["items"].([]any); len(items) != 1 || items[0].(map[string]any)["id"] != w.class2 {
		t.Fatalf("t2 sees foreign classes: %s", r.raw)
	}

	// students cannot call teacher endpoints; teachers cannot call student endpoints
	s1 := e.client()
	want(t, s1.loginStudent(w.s1num, w.s1pw), 200, "s1 login")
	want(t, s1.get("/api/v1/classes"), 403, "student → teacher api")
	want(t, w.t1.get("/api/v1/me/home"), 403, "teacher → student api")

	// student 1's attempts never touch student 2's state
	r = s1.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt("tb1-g3a-u1-w001", "learn", "S5_spell", true, 0, e.clock())}})
	want(t, r, 200, "s1 upload")
	s2 := e.client()
	want(t, s2.loginStudent(w.s2num, w.s2pw), 200, "s2 login")
	r = s2.get("/api/v1/me/word-states?unitId=" + unitID)
	want(t, r, 200, "s2 states")
	for _, it := range r.body["items"].([]any) {
		if st := it.(map[string]any)["status"]; st != "not_started" {
			t.Fatalf("student 2 sees student 1's progress: %v", st)
		}
	}
	// content is served to logged-in users only
	want(t, s1.get("/content/tb1/index.json"), 200, "student content")
	want(t, s1.get("/content/tb1/../../server/go.mod"), 404, "path traversal")
}

func TestCSRFRequired(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	s1 := e.client()
	want(t, s1.loginStudent(w.s1num, w.s1pw), 200, "login")
	body := map[string]any{"attempts": []any{attempt("tb1-g3a-u1-w001", "learn", "S1_view", true, 0, e.clock())}}
	r := s1.do("POST", "/api/v1/me/attempts:batch", body, false)
	want(t, r, 403, "missing csrf")
	if r.body["code"] != "csrf_failed" {
		t.Fatalf("want csrf_failed, got %s", r.raw)
	}
	s1.csrf = "forged"
	want(t, s1.post("/api/v1/me/attempts:batch", body), 403, "forged csrf")
	// a CSRF token from another session is rejected too
	other := e.client()
	other.loginTeacher("teacher1", "password-one!")
	s1.csrf = other.csrf
	want(t, s1.post("/api/v1/me/attempts:batch", body), 403, "foreign csrf")
}

func TestLoginLockout(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	c := e.client()
	for i := range 10 {
		want(t, c.loginStudent(w.s1num, "wrong"), 401, fmt.Sprintf("failure %d", i+1))
	}
	r := c.loginStudent(w.s1num, w.s1pw)
	want(t, r, 429, "locked even with the right password")
	if r.body["retryAfterSeconds"] == nil {
		t.Fatalf("missing retryAfterSeconds: %s", r.raw)
	}
	e.setNow(e.clock().Add(16 * time.Minute))
	want(t, c.loginStudent(w.s1num, w.s1pw), 200, "unlocked after LOGIN_LOCKOUT_MINUTES")
	// other accounts on the same IP are unaffected by one account's lockout
	want(t, e.client().loginStudent(w.s2num, w.s2pw), 200, "other student")
}

func TestDuplicateStudentNumberAcrossClasses(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	r := w.t2.post("/api/v1/classes/"+w.class2+"/students", map[string]string{"studentNumber": w.s1num, "displayName": "重复"})
	want(t, r, 409, "global student number uniqueness")
	// CSV preview flags both the in-file duplicate and the number taken in another class
	csv := "student_number,display_name,password\n3001,张三,\n3001,李四,\n" + w.s1num + ",王五,\n3002,赵六,pass1\nbad number!,钱七,\n"
	r = w.t2.post("/api/v1/classes/"+w.class2+"/students:import", map[string]any{"csv": csv, "confirm": false})
	want(t, r, 200, "import preview")
	sum := r.body["summary"].(map[string]any)
	if sum["validRows"].(float64) != 2 || sum["invalidRows"].(float64) != 3 {
		t.Fatalf("unexpected summary: %s", r.raw)
	}
	want(t, w.t2.post("/api/v1/classes/"+w.class2+"/students:import", map[string]any{"csv": csv, "confirm": true}), 422, "confirm with errors")
	r = w.t2.post("/api/v1/classes/"+w.class2+"/students:import", map[string]any{"csv": "3001,张三\n3002,赵六,pass1\n", "confirm": true})
	want(t, r, 200, "import confirm")
	creds := r.body["credentials"].([]any)
	if len(creds) != 2 || creds[0].(map[string]any)["generated"] != true || creds[1].(map[string]any)["password"] != "pass1" {
		t.Fatalf("bad credentials: %s", r.raw)
	}
	batch := r.body["credentialBatchId"].(string)
	want(t, w.t2.get("/api/v1/classes/"+w.class2+"/students:credentials?batchId="+batch), 200, "credential sheet")
	e.setNow(e.clock().Add(61 * time.Minute))
	want(t, w.t2.get("/api/v1/classes/"+w.class2+"/students:credentials?batchId="+batch), 410, "credential sheet expires")
	// imported student can log in
	want(t, e.client().loginStudent("3002", "pass1"), 200, "imported login")
}

func attempt(word, ctx, activity string, correct bool, hints int, at time.Time) map[string]any {
	return map[string]any{
		"id": uuid.NewString(), "wordId": word, "unitId": unitID, "context": ctx, "activity": activity,
		"correct": correct, "hintsUsed": hints, "clientTs": at.Format(time.RFC3339Nano),
	}
}

func TestAttemptsIdempotent(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	s1 := e.client()
	want(t, s1.loginStudent(w.s1num, w.s1pw), 200, "login")
	batch := map[string]any{"attempts": []any{
		attempt("tb1-g3a-u1-w001", "learn", "S1_view", true, 0, e.clock()),
		attempt("tb1-g3a-u1-w001", "learn", "S5_spell", true, 0, e.clock()),
		attempt("not-a-word", "learn", "S5_spell", true, 0, e.clock()),
	}}
	r := s1.post("/api/v1/me/attempts:batch", batch)
	want(t, r, 200, "first upload")
	if len(r.body["acceptedIds"].([]any)) != 2 || len(r.body["rejected"].([]any)) != 1 {
		t.Fatalf("first upload: %s", r.raw)
	}
	first := r.body["wordStates"]
	r = s1.post("/api/v1/me/attempts:batch", batch)
	want(t, r, 200, "replay")
	if len(r.body["acceptedIds"].([]any)) != 0 || len(r.body["duplicateIds"].([]any)) != 2 {
		t.Fatalf("replay not deduplicated: %s", r.raw)
	}
	a, _ := json.Marshal(first)
	b, _ := json.Marshal(r.body["wordStates"])
	if string(a) != string(b) {
		t.Fatalf("word state changed on replay:\n%s\n%s", a, b)
	}
	var n int
	_ = e.pool.QueryRow(context.Background(), "SELECT count(*) FROM attempts").Scan(&n)
	if n != 2 {
		t.Fatalf("want 2 stored attempts, got %d", n)
	}
	// batch size limit
	big := make([]any, 201)
	for i := range big {
		big[i] = attempt("tb1-g3a-u1-w001", "learn", "S2_tap", true, 0, e.clock())
	}
	want(t, s1.post("/api/v1/me/attempts:batch", map[string]any{"attempts": big}), 400, "ATTEMPTS_BATCH_MAX")
}

// Full journey: learn the unit, review the next day, relearn a miss, teacher sees it (SPEC 10.10.4 server side).
func TestLearnReviewRelearnJourney(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	s1 := e.client()
	want(t, s1.loginStudent(w.s1num, w.s1pw), 200, "login")

	r := s1.get("/api/v1/me/word-states?unitId=" + unitID)
	want(t, r, 200, "states")
	var words []string
	for _, it := range r.body["items"].([]any) {
		words = append(words, it.(map[string]any)["wordId"].(string))
	}
	if len(words) < 10 {
		t.Fatalf("expected the fake unit, got %d words", len(words))
	}
	// day 0: S1 + S5 for every word; the last word only with a hint (→ learning)
	var atts []any
	for i, wd := range words {
		hints := 0
		if i == len(words)-1 {
			hints = 1
		}
		atts = append(atts, attempt(wd, "learn", "S1_view", true, 0, e.clock()), attempt(wd, "learn", "S5_spell", true, hints, e.clock()))
	}
	r = s1.post("/api/v1/me/attempts:batch", map[string]any{"attempts": atts})
	want(t, r, 200, "learn upload")
	states := r.body["wordStates"].([]any)
	learning := 0
	for _, s := range states {
		if s.(map[string]any)["status"] == "learning" {
			learning++
		}
	}
	if learning != 1 {
		t.Fatalf("want exactly 1 learning word, got %d: %s", learning, r.raw)
	}
	want(t, s1.put("/api/v1/me/units/"+unitID+"/progress", map[string]any{"clientTs": e.clock(), "position": map[string]any{"stepIndex": 99}, "completed": true, "timeSpentDeltaMs": 600000}), 200, "complete unit")
	r = s1.get("/api/v1/me/review/today")
	want(t, r, 200, "today review day 0")
	if len(r.body["items"].([]any)) != 0 {
		t.Fatalf("nothing should be due on day 0: %s", r.raw)
	}

	// day 1 (next evening): every word is due
	e.setNow(e.clock().Add(24 * time.Hour))
	r = s1.get("/api/v1/me/home")
	want(t, r, 200, "home day 1")
	review := r.body["review"].(map[string]any)
	if int(review["dueCount"].(float64)) != len(words) {
		t.Fatalf("want %d due, got %s", len(words), r.raw)
	}
	r = s1.get("/api/v1/me/review/today")
	want(t, r, 200, "today review day 1")
	items := r.body["items"].([]any)
	var rev []any
	missed := items[0].(map[string]any)["wordId"].(string)
	for i, it := range items {
		rev = append(rev, attempt(it.(map[string]any)["wordId"].(string), "review", "MC_meaning_word", i != 0, 0, e.clock()))
	}
	r = s1.post("/api/v1/me/attempts:batch", map[string]any{"attempts": rev})
	want(t, r, 200, "review upload")
	r = s1.get("/api/v1/me/review/today")
	if r.body["remainingCount"].(float64) != 0 {
		t.Fatalf("review should be complete: %s", r.raw)
	}
	r = s1.get("/api/v1/me/relearn")
	want(t, r, 200, "relearn")
	if rl := r.body["items"].([]any); len(rl) != 1 || rl[0].(map[string]any)["wordId"] != missed {
		t.Fatalf("relearn list: %s", r.raw)
	}

	// teacher sees the missed word as dormant before relearning
	r = w.t1.get("/api/v1/classes/" + w.class1 + "/dashboard?unitId=" + unitID)
	want(t, r, 200, "dashboard")
	row := r.body["wordGrid"].(map[string]any)["rows"].([]any)[0].(map[string]any)
	dormant := 0
	for _, c := range row["cells"].([]any) {
		if c == "dormant" {
			dormant++
		}
	}
	if dormant != 1 {
		t.Fatalf("want 1 dormant cell: %v", row["cells"])
	}
	asg := w.t1.post("/api/v1/classes/"+w.class1+"/assignments", map[string]any{"unitId": unitID})
	want(t, asg, 201, "assign")
	if asg.body["counts"].(map[string]any)["completed"].(float64) != 1 {
		t.Fatalf("assignment counts: %s", asg.raw)
	}

	// relearn with a hint keeps it dormant; a clean spell wakes it up (reset policy: stage 0)
	r = s1.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt(missed, "relearn", "S5_spell", true, 1, e.clock())}})
	if st := r.body["wordStates"].([]any)[0].(map[string]any); st["status"] != "dormant" {
		t.Fatalf("hinted relearn should stay dormant: %v", st)
	}
	r = s1.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt(missed, "relearn", "S5_spell", true, 0, e.clock())}})
	st := r.body["wordStates"].([]any)[0].(map[string]any)
	if st["status"] != "mastered" || st["reviewStage"].(float64) != 0 {
		t.Fatalf("clean relearn: %v", st)
	}
	r = w.t1.get("/api/v1/students/" + w.s1id + "/progress")
	want(t, r, 200, "student detail")
	if r.body["totalTimeSpentMs"].(float64) != 600000 {
		t.Fatalf("time spent: %v", r.body["totalTimeSpentMs"])
	}
}

func TestProgressCompletionRequiresS5(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	s1 := e.client()
	want(t, s1.loginStudent(w.s1num, w.s1pw), 200, "login")
	r := s1.put("/api/v1/me/units/"+unitID+"/progress", map[string]any{"clientTs": e.clock(), "position": map[string]any{"stepIndex": 3}, "completed": true})
	want(t, r, 409, "cannot complete without S5 for every word")
	// stale offline writes don't move the position back
	want(t, s1.put("/api/v1/me/units/"+unitID+"/progress", map[string]any{"clientTs": e.clock(), "position": map[string]any{"stepIndex": 10}}), 200, "save")
	r = s1.put("/api/v1/me/units/"+unitID+"/progress", map[string]any{"clientTs": e.clock().Add(-time.Hour), "position": map[string]any{"stepIndex": 2}})
	want(t, r, 200, "stale save")
	if r.body["position"].(map[string]any)["stepIndex"].(float64) != 10 {
		t.Fatalf("stale write overwrote position: %s", r.raw)
	}
}

func TestRequestValidation(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	want(t, w.t1.post("/api/v1/classes", map[string]string{"name": "", "textbookId": "tb1"}), 400, "empty class name")
	want(t, w.t1.get("/api/v1/classes/not-a-uuid"), 400, "bad uuid")
	want(t, w.t1.post("/api/v1/classes", map[string]string{"name": "x", "textbookId": "nope"}), 400, "unknown textbook")
}

// QA regressions: last activity survives logout and password reset; a unit cannot be
// assigned twice; skipped review days count as missed; credential sheet keeps earlier students.
func TestTeacherDataRegressions(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	s1 := e.client()
	want(t, s1.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, s1.post("/api/v1/auth/logout", nil), 204, "logout")
	r := w.t1.post("/api/v1/students/"+w.s1id+"/reset-password", map[string]any{})
	want(t, r, 200, "reset")
	newPw := r.body["credential"].(map[string]any)["password"].(string)
	r = w.t1.get("/api/v1/classes/" + w.class1)
	if st := r.body["students"].([]any)[0].(map[string]any); st["lastActiveAt"] == nil {
		t.Fatalf("lastActiveAt lost after logout + reset: %v", st)
	}
	r = w.t1.get("/api/v1/students/" + w.s1id + "/progress")
	if r.body["student"].(map[string]any)["lastActiveAt"] == nil {
		t.Fatalf("student detail lastActiveAt missing: %s", r.raw)
	}

	// credential sheet: adding a second student keeps the first one on the sheet
	r = w.t1.post("/api/v1/classes/"+w.class1+"/students", map[string]string{"studentNumber": "1002", "displayName": "张小红"})
	want(t, r, 201, "add 2nd")
	r = w.t1.get("/api/v1/classes/" + w.class1 + "/students:credentials")
	want(t, r, 200, "credentials")
	if n := len(r.body["items"].([]any)); n != 2 {
		t.Fatalf("credential sheet should list both students, got %d: %s", n, r.raw)
	}

	// duplicate assignment
	want(t, w.t1.post("/api/v1/classes/"+w.class1+"/assignments", map[string]any{"unitId": unitID}), 201, "assign")
	want(t, w.t1.post("/api/v1/classes/"+w.class1+"/assignments", map[string]any{"unitId": unitID}), 409, "assign twice")

	// learn every word today, then stay away for 3 days: the due day and the following days are missed
	want(t, s1.loginStudent("1001", newPw), 200, "relogin")
	r = s1.get("/api/v1/me/word-states?unitId=" + unitID)
	var atts []any
	for _, it := range r.body["items"].([]any) {
		wd := it.(map[string]any)["wordId"].(string)
		atts = append(atts, attempt(wd, "learn", "S5_spell", true, 0, e.clock()))
	}
	want(t, s1.post("/api/v1/me/attempts:batch", map[string]any{"attempts": atts}), 200, "learn")
	e.setNow(e.clock().Add(72 * time.Hour))
	r = w.t1.get("/api/v1/students/" + w.s1id + "/progress")
	days := r.body["reviewHistory"].([]any)
	missed := 0
	for _, d := range days {
		if d.(map[string]any)["status"] == "missed" {
			missed++
		}
	}
	if missed != 2 || days[len(days)-1].(map[string]any)["status"] != "today" {
		t.Fatalf("want 2 missed days then today, got %s", r.raw)
	}
}
