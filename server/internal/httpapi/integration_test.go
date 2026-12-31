package httpapi_test

// Integration tests against a real PostgreSQL (SPEC 10.10 items 2–4).
// Set TEST_DATABASE_URL (default postgres:///vocab_test?sslmode=disable); the schema in
// that database is dropped and recreated. Tests are skipped if it is unreachable.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"github.com/houx15/vocab-builder/server/internal/blob"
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
	t       *testing.T
	ts      *httptest.Server
	pool    *pgxpool.Pool
	mu      sync.Mutex
	now     time.Time
	srv     *httpapi.Server
	photos  blob.Store
	catalog *content.Store
	storage string
}

func (e *env) setNow(t time.Time) { e.mu.Lock(); e.now = t; e.mu.Unlock() }
func (e *env) clock() time.Time   { e.mu.Lock(); defer e.mu.Unlock(); return e.now }

// setup starts the API on a fresh schema. wrap (optional) replaces the content storage,
// e.g. to simulate object storage.
func setup(t *testing.T, wrap ...func(blob.Store) blob.Store) *env {
	t.Helper()
	return setupContent(t, "../../../content", wrap...)
}

// setupContent is setup with another content directory (e.g. twoBookContent).
func setupContent(t *testing.T, contentDir string, wrap ...func(blob.Store) blob.Store) *env {
	t.Helper()
	return setupStorage(t, contentDir, nil, wrap...)
}

func setupStorage(t *testing.T, contentDir string, photos blob.Store, wrap ...func(blob.Store) blob.Store) *env {
	t.Helper()
	return setupWithTimezone(t, contentDir, photos, "America/New_York", wrap...)
}
func setupWithTimezone(t *testing.T, contentDir string, photos blob.Store, timezone string, wrap ...func(blob.Store) blob.Store) *env {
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
		"APP_TIMEZONE":  timezone,
		"SIGNING_KEY":   strings.Repeat("s", 40),
		"CONTENT_DIR":   contentDir,
		"STORAGE_DIR":   t.TempDir(),
		"COOKIE_SECURE": "false",
	}
	cfg, err := config.LoadFrom(func(k string) (string, bool) { v, ok := vars[k]; return v, ok })
	if err != nil {
		t.Fatal(err)
	}
	contentFiles, recordings := cfg.Stores()
	for _, f := range wrap {
		contentFiles = f(contentFiles)
	}
	store, err := content.Load(context.Background(), contentFiles)
	if err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	if photos == nil {
		photos = cfg.DictationStore()
	}
	srv, err := httpapi.New(*cfg, pool, store, recordings, photos, log)
	if err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, pool: pool, srv: srv, photos: photos, catalog: store, storage: cfg.StorageDir}
	// 18:00 in New York on a weekday
	e.setNow(time.Date(2026, 11, 30, 23, 0, 0, 0, time.UTC))
	srv.SetClock(e.clock)
	if err := srv.RunBackfills(ctx); err != nil {
		t.Fatal(err)
	}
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
	header http.Header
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
	out := resp{status: res.StatusCode, header: res.Header, raw: raw}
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

// world: two teachers, each with one student; teacher 1 also has a group containing student 1.
type world struct {
	t1, t2      *client
	group1      string
	s1num, s1pw string
	s1id        string
	s2num, s2pw string
	s2id        string
}

func makeWorld(e *env) *world {
	w := &world{t1: e.client(), t2: e.client()}
	e.createTeacher("teacher1", "password-one!")
	e.createTeacher("teacher2", "password-two!")
	w.t1.loginTeacher("teacher1", "password-one!")
	w.t2.loginTeacher("teacher2", "password-two!")
	r := w.t1.post("/api/v1/groups", map[string]string{"name": "周六小组"})
	want(e.t, r, 201, "create group 1")
	w.group1 = r.body["id"].(string)
	r = w.t1.post("/api/v1/students", map[string]any{"studentNumber": "1001", "displayName": "王小明", "groupIds": []string{w.group1}})
	want(e.t, r, 201, "create student 1")
	cred := r.body["credential"].(map[string]any)
	w.s1num, w.s1pw, w.s1id = "1001", cred["password"].(string), cred["studentId"].(string)
	r = w.t2.post("/api/v1/students", map[string]any{"studentNumber": "2001", "displayName": "李悦然", "password": "abcd"})
	want(e.t, r, 201, "create student 2")
	w.s2num, w.s2pw, w.s2id = "2001", "abcd", r.body["student"].(map[string]any)["id"].(string)
	return w
}

func (c *client) patch(path string, body any) resp { return c.do("PATCH", path, body, true) }
func (c *client) del(path string) resp             { return c.do("DELETE", path, nil, true) }

func ids(r resp, key string) []string {
	var out []string
	for _, it := range r.body[key].([]any) {
		m := it.(map[string]any)
		if v, ok := m["id"]; ok {
			out = append(out, v.(string))
		} else {
			out = append(out, m["studentId"].(string))
		}
	}
	return out
}

// ---------------------------------------------------------------- tests

func TestAccessIsolation(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	anon := e.client()

	// unauthenticated: no business endpoint, no content
	for _, p := range []string{"/api/v1/students", "/api/v1/groups", "/api/v1/assignments", "/api/v1/me/home", "/api/v1/auth/me", "/api/v1/content/units/" + unitID + "/manifest"} {
		want(t, anon.get(p), 401, "anon "+p)
	}
	want(t, anon.get("/content/tb1/index.json"), 401, "anon content")

	// student list works with a student who has never logged in (regression: NULL last_active_at)
	r0 := w.t1.get("/api/v1/students")
	want(t, r0, 200, "t1 list students")
	if st := r0.body["items"].([]any)[0].(map[string]any); st["lastActiveAt"] != nil || st["groupIds"].([]any)[0] != w.group1 {
		t.Fatalf("unexpected student: %v", st)
	}

	// teacher 2 cannot see or touch teacher 1's students, groups or assignments (404, like missing)
	s1 := "/api/v1/students/" + w.s1id
	g1 := "/api/v1/groups/" + w.group1
	want(t, w.t2.get(s1+"/progress"), 404, "t2 progress s1")
	want(t, w.t2.get(s1+"/recordings"), 404, "t2 recordings s1")
	want(t, w.t2.patch(s1, map[string]any{"displayName": "x"}), 404, "t2 rename s1")
	want(t, w.t2.post(s1+"/reset-password", map[string]any{}), 404, "t2 reset s1")
	want(t, w.t2.del(s1), 404, "t2 delete s1")
	want(t, w.t2.post("/api/v1/students:setBook", map[string]any{"studentIds": []string{w.s1id}, "bookId": "tb1-g3a"}), 404, "t2 setBook s1")
	want(t, w.t2.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s1id}}), 404, "t2 assign s1")
	want(t, w.t2.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s2id, w.s1id}}), 404, "t2 assign own + s1")
	want(t, w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s1id}}), 200, "t1 assign s1")
	want(t, w.t2.del(s1+"/assignments/"+unitID), 404, "t2 unassign s1")
	want(t, w.t2.get("/api/v1/students?groupId="+w.group1), 404, "t2 list group1")
	want(t, w.t2.patch(g1, map[string]any{"name": "x"}), 404, "t2 rename group1")
	want(t, w.t2.del(g1), 404, "t2 delete group1")
	want(t, w.t2.post(g1+"/members", map[string]any{"add": []string{w.s2id}}), 404, "t2 add to group1")
	want(t, w.t2.get("/api/v1/units/"+unitID+"/dashboard?groupId="+w.group1), 404, "t2 dashboard group1")
	want(t, w.t2.post("/api/v1/students", map[string]any{"studentNumber": "2002", "displayName": "x", "groupIds": []string{w.group1}}), 404, "t2 create into group1")
	want(t, w.t2.patch("/api/v1/students/"+w.s2id, map[string]any{"groupIds": []string{w.group1}}), 404, "t2 join group1")
	want(t, w.t1.post(g1+"/members", map[string]any{"add": []string{w.s2id}}), 404, "t1 adds t2's student")
	want(t, w.t2.get("/api/v1/students:credentials"), 200, "t2 own credentials")
	// teacher 2's lists only contain their own data
	r := w.t2.get("/api/v1/students")
	want(t, r, 200, "t2 list")
	if got := ids(r, "items"); len(got) != 1 || got[0] != w.s2id {
		t.Fatalf("t2 sees foreign students: %s", r.raw)
	}
	r = w.t2.get("/api/v1/groups")
	if len(r.body["items"].([]any)) != 0 {
		t.Fatalf("t2 sees foreign groups: %s", r.raw)
	}
	r = w.t2.get("/api/v1/assignments")
	if len(r.body["items"].([]any)) != 0 {
		t.Fatalf("t2 sees foreign assignments: %s", r.raw)
	}
	r = w.t2.get("/api/v1/units/" + unitID + "/dashboard")
	want(t, r, 200, "t2 dashboard")
	if len(r.body["students"].([]any)) != 0 || len(r.body["wordGrid"].(map[string]any)["rows"].([]any)) != 0 {
		t.Fatalf("t2 dashboard shows foreign students: %s", r.raw)
	}
	// a credential batch of teacher 1 is invisible to teacher 2
	r = w.t1.get("/api/v1/students:credentials")
	want(t, r, 200, "t1 credentials")
	want(t, w.t2.get("/api/v1/students:credentials?batchId="+r.body["batchId"].(string)), 404, "t2 reads t1's batch")

	// students cannot call teacher endpoints; teachers cannot call student endpoints
	sc := e.client()
	want(t, sc.loginStudent(w.s1num, w.s1pw), 200, "s1 login")
	want(t, sc.get("/api/v1/students"), 403, "student → teacher api")
	want(t, w.t1.get("/api/v1/me/home"), 403, "teacher → student api")

	// student 1's attempts never touch student 2's state
	r = sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt("tb1-g3a-u1-w001", "learn", "S5_spell", true, 0, e.clock())}})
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
	want(t, sc.get("/content/tb1/index.json"), 200, "student content")
	want(t, sc.get("/content/tb1/../../server/go.mod"), 404, "path traversal")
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

func TestDuplicateStudentNumberAcrossTeachers(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	r := w.t2.post("/api/v1/students", map[string]string{"studentNumber": w.s1num, "displayName": "重复"})
	want(t, r, 409, "global student number uniqueness")
	if strings.Contains(r.body["message"].(string), "王小明") {
		t.Fatalf("conflict message leaks another teacher's student: %s", r.raw)
	}
	// CSV preview flags both the in-file duplicate and the number taken by another teacher
	csv := "student_number,display_name,password\n3001,张三,\n3001,李四,\n" + w.s1num + ",王五,\n3002,赵六,pass1\nbad number!,钱七,\n"
	r = w.t2.post("/api/v1/students:import", map[string]any{"csv": csv, "confirm": false})
	want(t, r, 200, "import preview")
	sum := r.body["summary"].(map[string]any)
	if sum["validRows"].(float64) != 2 || sum["invalidRows"].(float64) != 3 {
		t.Fatalf("unexpected summary: %s", r.raw)
	}
	want(t, w.t2.post("/api/v1/students:import", map[string]any{"csv": csv, "confirm": true}), 422, "confirm with errors")
	r = w.t2.post("/api/v1/students:import", map[string]any{"csv": "3001,张三\n3002,赵六,pass1\n", "confirm": true, "currentBookId": "tb1-g3a"})
	want(t, r, 200, "import confirm")
	creds := r.body["credentials"].([]any)
	if len(creds) != 2 || creds[0].(map[string]any)["generated"] != true || creds[1].(map[string]any)["password"] != "pass1" {
		t.Fatalf("bad credentials: %s", r.raw)
	}
	if c := r.body["created"].([]any)[0].(map[string]any); c["currentBookId"] != "tb1-g3a" {
		t.Fatalf("import did not set the book: %v", c)
	}
	want(t, w.t2.post("/api/v1/students:import", map[string]any{"csv": "3003,孙七\n", "confirm": false, "currentBookId": "tb9-x"}), 400, "import with unknown book")
	batch := r.body["credentialBatchId"].(string)
	r = w.t2.get("/api/v1/students:credentials?batchId=" + batch)
	want(t, r, 200, "credential sheet")
	if r.body["teacherName"] != "teacher2" || len(r.body["items"].([]any)) != 3 { // + student 2001 from makeWorld (merged batch)
		t.Fatalf("credential sheet: %s", r.raw)
	}
	e.setNow(e.clock().Add(61 * time.Minute))
	want(t, w.t2.get("/api/v1/students:credentials?batchId="+batch), 410, "credential sheet expires")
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
	r = w.t1.get("/api/v1/units/" + unitID + "/dashboard")
	want(t, r, 200, "dashboard")
	// not assigned, but started → on the data page
	if st := r.body["students"].([]any); len(st) != 1 || st[0].(map[string]any)["assigned"] != false || st[0].(map[string]any)["status"] != "completed" {
		t.Fatalf("dashboard students: %s", r.raw)
	}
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
	asg := w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s1id}})
	want(t, asg, 200, "assign")
	asg = w.t1.get("/api/v1/assignments")
	if c := asg.body["items"].([]any)[0].(map[string]any)["counts"].(map[string]any); c["completed"].(float64) != 1 || c["total"].(float64) != 1 {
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
	want(t, w.t1.post("/api/v1/groups", map[string]string{"name": ""}), 400, "empty group name")
	want(t, w.t1.post("/api/v1/groups", map[string]string{"name": "   "}), 400, "blank group name")
	want(t, w.t1.get("/api/v1/students/not-a-uuid/progress"), 400, "bad uuid")
	want(t, w.t1.patch("/api/v1/students/"+w.s1id, map[string]any{}), 400, "empty patch")
	want(t, w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{}}), 400, "assign to nobody")
	want(t, w.t1.post("/api/v1/assignments", map[string]any{"unitId": "no-such-unit", "studentIds": []string{w.s1id}}), 400, "assign unknown unit")
	want(t, w.t1.get("/api/v1/units/no-such-unit/dashboard"), 404, "dashboard unknown unit")
	want(t, w.t1.get("/api/v1/content/units?textbookId=nope"), 404, "unknown textbook")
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
	r = w.t1.get("/api/v1/students")
	if st := r.body["items"].([]any)[0].(map[string]any); st["lastActiveAt"] == nil {
		t.Fatalf("lastActiveAt lost after logout + reset: %v", st)
	}
	r = w.t1.get("/api/v1/students/" + w.s1id + "/progress")
	if r.body["student"].(map[string]any)["lastActiveAt"] == nil {
		t.Fatalf("student detail lastActiveAt missing: %s", r.raw)
	}

	// credential sheet: adding a second student keeps the first one on the sheet
	r = w.t1.post("/api/v1/students", map[string]string{"studentNumber": "1002", "displayName": "张小红"})
	want(t, r, 201, "add 2nd")
	r = w.t1.get("/api/v1/students:credentials")
	want(t, r, 200, "credentials")
	if n := len(r.body["items"].([]any)); n != 2 {
		t.Fatalf("credential sheet should list both students, got %d: %s", n, r.raw)
	}

	// duplicate assignment: the second time the student is skipped
	r = w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s1id}})
	want(t, r, 200, "assign")
	r = w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s1id}})
	if r.body["created"].(float64) != 0 || r.body["skipped"].(float64) != 1 {
		t.Fatalf("assign twice: %s", r.raw)
	}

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

func TestCredentialSheetFollowsActiveStudents(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	const students = "/api/v1/students"
	const sheet = students + ":credentials"
	r := w.t1.post(students, map[string]string{"studentNumber": "1002", "displayName": "张小红"})
	want(t, r, 201, "second student")
	second := r.body["student"].(map[string]any)["id"].(string)
	batch := sheet + "?batchId=" + r.body["credentialBatchId"].(string)
	want(t, w.t1.del(students+"/"+w.s1id), 204, "remove first student")
	want(t, w.t1.patch(students+"/"+second, map[string]string{"displayName": "小红"}), 200, "rename second student")
	for _, url := range []string{batch, sheet} {
		r = w.t1.get(url)
		want(t, r, 200, "remaining account")
		items := r.body["items"].([]any)
		if len(items) != 1 || items[0].(map[string]any)["studentId"] != second || items[0].(map[string]any)["displayName"] != "小红" {
			t.Fatalf("only the active student's current name should be printed, got IDs %v", ids(r, "items"))
		}
	}
	want(t, w.t1.del(students+"/"+second+"?erase=true"), 204, "erase second student")
	want(t, w.t1.get(batch), 404, "empty sheet")
	r = w.t1.post(students, map[string]string{"studentNumber": w.s1num, "displayName": "李明"})
	want(t, r, 201, "reuse student number")
	replacement := r.body["student"].(map[string]any)["id"].(string)
	r = w.t1.get(sheet)
	want(t, r, 200, "new account")
	if got := ids(r, "items"); len(got) != 1 || got[0] != replacement {
		t.Fatalf("old credentials reappeared after student number reuse: %v", got)
	}
}

// Per-student assignments: create / skip / delete, and the student sees exactly their own (decisions.md #66).
func TestPerStudentAssignments(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	r := w.t1.post("/api/v1/students", map[string]any{"studentNumber": "1002", "displayName": "张小红", "password": "pass2"})
	want(t, r, 201, "add 1002")
	s2 := r.body["student"].(map[string]any)["id"].(string)

	r = w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s1id}, "dueAt": "2026-12-05T15:59:00Z"})
	want(t, r, 200, "assign s1")
	if r.body["created"].(float64) != 1 || r.body["skipped"].(float64) != 0 {
		t.Fatalf("assign s1: %s", r.raw)
	}
	r = w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{w.s1id, s2, s2}})
	want(t, r, 200, "assign both")
	if r.body["created"].(float64) != 1 || r.body["skipped"].(float64) != 1 {
		t.Fatalf("assign both (s1 skipped, duplicate id ignored): %s", r.raw)
	}
	r = w.t1.get("/api/v1/assignments")
	want(t, r, 200, "list assignments")
	items := r.body["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("want one unit: %s", r.raw)
	}
	a := items[0].(map[string]any)
	if a["counts"].(map[string]any)["total"].(float64) != 2 || len(a["dueDates"].([]any)) != 1 || a["bookId"] != "tb1-g3a" {
		t.Fatalf("assignment summary: %s", r.raw)
	}

	// the student's home shows the assignment, with the due date kept from the first assignment
	sc := e.client()
	want(t, sc.loginStudent(w.s1num, w.s1pw), 200, "s1 login")
	r = sc.get("/api/v1/me/home")
	want(t, r, 200, "home")
	as := r.body["assignments"].([]any)
	if len(as) != 1 || as[0].(map[string]any)["unitId"] != unitID || as[0].(map[string]any)["dueAt"] == nil {
		t.Fatalf("home assignments: %s", r.raw)
	}

	// remove it for student 1 only
	want(t, w.t1.del("/api/v1/students/"+w.s1id+"/assignments/"+unitID), 204, "unassign s1")
	want(t, w.t1.del("/api/v1/students/"+w.s1id+"/assignments/"+unitID), 404, "unassign again")
	r = sc.get("/api/v1/me/home")
	if len(r.body["assignments"].([]any)) != 0 {
		t.Fatalf("assignment still on home: %s", r.raw)
	}
	r = w.t1.get("/api/v1/assignments")
	if r.body["items"].([]any)[0].(map[string]any)["counts"].(map[string]any)["total"].(float64) != 1 {
		t.Fatalf("summary after unassign: %s", r.raw)
	}
	// a deleted student's assignments no longer count
	want(t, w.t1.del("/api/v1/students/"+s2), 204, "delete s2")
	r = w.t1.get("/api/v1/assignments")
	if len(r.body["items"].([]any)) != 0 {
		t.Fatalf("deleted student's assignment still listed: %s", r.raw)
	}
}

// Current book (当前册) and groups.
func TestBooksAndGroups(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	sc := e.client()
	want(t, sc.loginStudent(w.s1num, w.s1pw), 200, "s1 login")
	r := sc.get("/api/v1/me/home")
	if r.body["currentBookId"] != "tb1-g3a" {
		t.Fatalf("default current book should be the first book: %s", r.raw)
	}
	s1 := "/api/v1/students/" + w.s1id
	// the current book is stored at creation (so a later grant never moves the child's home, decisions.md #75)
	if r := w.t1.get(s1 + "/progress"); r.body["student"].(map[string]any)["currentBookId"] != "tb1-g3a" {
		t.Fatalf("current book should be the granted first book: %s", r.raw)
	}

	// setBook validation: unknown book / another textbook's book → 400, nothing changes
	want(t, w.t1.post("/api/v1/students:setBook", map[string]any{"studentIds": []string{w.s1id}, "bookId": "tb2-g4a"}), 400, "setBook other textbook")
	want(t, w.t1.post("/api/v1/students:setBook", map[string]any{"studentIds": []string{w.s1id}, "bookId": "nope"}), 400, "setBook unknown")
	want(t, w.t1.patch(s1, map[string]any{"currentBookId": "nope"}), 400, "patch unknown book")
	r = w.t1.post("/api/v1/students:setBook", map[string]any{"studentIds": []string{w.s1id}, "bookId": "tb1-g3a"})
	want(t, r, 200, "setBook")
	if r.body["updated"].(float64) != 1 {
		t.Fatalf("setBook: %s", r.raw)
	}
	r = w.t1.patch(s1, map[string]any{"displayName": "王小明明"})
	want(t, r, 200, "rename keeps book")
	if r.body["currentBookId"] != "tb1-g3a" || r.body["displayName"] != "王小明明" || len(r.body["groupIds"].([]any)) != 1 {
		t.Fatalf("patch name: %s", r.raw)
	}
	r = w.t1.patch(s1, map[string]any{"currentBookId": ""})
	if r.body["currentBookId"] != nil {
		t.Fatalf("empty currentBookId should clear: %s", r.raw)
	}

	// groups: create, membership, filter, rename, delete
	r = w.t1.post("/api/v1/groups", map[string]string{"name": "周日小组"})
	want(t, r, 201, "group 2")
	g2 := r.body["id"].(string)
	r = w.t1.post("/api/v1/students", map[string]any{"studentNumber": "1002", "displayName": "张小红", "groupIds": []string{g2}, "currentBookId": "tb1-g3a"})
	want(t, r, 201, "student in g2")
	s2 := r.body["student"].(map[string]any)["id"].(string)
	r = w.t1.post("/api/v1/groups/"+g2+"/members", map[string]any{"add": []string{w.s1id}})
	want(t, r, 200, "add s1 to g2")
	if r.body["memberCount"].(float64) != 2 {
		t.Fatalf("member count: %s", r.raw)
	}
	r = w.t1.get("/api/v1/students?groupId=" + w.group1)
	if got := ids(r, "items"); len(got) != 1 || got[0] != w.s1id {
		t.Fatalf("group filter: %s", r.raw)
	}
	r = w.t1.post("/api/v1/groups/"+g2+"/members", map[string]any{"remove": []string{w.s1id}})
	if r.body["memberCount"].(float64) != 1 {
		t.Fatalf("remove member: %s", r.raw)
	}
	r = w.t1.patch(s1, map[string]any{"groupIds": []string{g2}})
	want(t, r, 200, "replace groups")
	if g := r.body["groupIds"].([]any); len(g) != 1 || g[0] != g2 {
		t.Fatalf("replace groups: %s", r.raw)
	}
	r = w.t1.patch("/api/v1/groups/"+g2, map[string]string{"name": "周日班"})
	want(t, r, 200, "rename group")
	if r.body["name"] != "周日班" || r.body["memberCount"].(float64) != 2 {
		t.Fatalf("rename group: %s", r.raw)
	}
	want(t, w.t1.del("/api/v1/groups/"+g2), 204, "delete group")
	r = w.t1.get("/api/v1/students")
	for _, it := range r.body["items"].([]any) {
		if len(it.(map[string]any)["groupIds"].([]any)) != 0 {
			t.Fatalf("deleted group still referenced: %s", r.raw)
		}
	}
	want(t, w.t1.get("/api/v1/students/"+s2+"/progress"), 200, "students survive group deletion")

	// teachers browse the catalog without any class; students may open any unit of their textbook
	r = w.t1.get("/api/v1/content/units")
	want(t, r, 200, "teacher catalog")
	if r.body["textbook"].(map[string]any)["id"] != "tb1" {
		t.Fatalf("teacher catalog: %s", r.raw)
	}
	want(t, w.t1.get("/api/v1/content/units/"+unitID+"/manifest"), 200, "teacher manifest")
	want(t, w.t2.get("/content/tb1/index.json"), 200, "teacher content files")
}

// The unit data page lists students who were assigned the unit or have started it — nobody else.
func TestUnitDashboardAssignedOrStarted(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	add := func(num string) string {
		r := w.t1.post("/api/v1/students", map[string]any{"studentNumber": num, "displayName": "学生" + num, "password": "pass" + num})
		want(t, r, 201, "add "+num)
		return r.body["student"].(map[string]any)["id"].(string)
	}
	assigned, starter, idle := add("1002"), add("1003"), add("1004")
	want(t, w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitID, "studentIds": []string{assigned}}), 200, "assign")
	st := e.client()
	want(t, st.loginStudent("1003", "pass1003"), 200, "starter login")
	want(t, st.put("/api/v1/me/units/"+unitID+"/progress", map[string]any{"clientTs": e.clock(), "position": map[string]any{"stepIndex": 2}, "timeSpentDeltaMs": 1000}), 200, "start unit")
	_ = idle

	r := w.t1.get("/api/v1/units/" + unitID + "/dashboard")
	want(t, r, 200, "dashboard")
	got := ids(r, "students")
	if len(got) != 2 || got[0] != assigned || got[1] != starter {
		t.Fatalf("dashboard should list exactly the assigned and the started student: %s", r.raw)
	}
	rows := r.body["students"].([]any)
	if a := rows[0].(map[string]any); a["assigned"] != true || a["status"] != "not_started" {
		t.Fatalf("assigned row: %v", a)
	}
	if b := rows[1].(map[string]any); b["assigned"] != false || b["status"] != "in_progress" || b["timeSpentMs"].(float64) != 1000 {
		t.Fatalf("started row: %v", b)
	}
	if c := r.body["counts"].(map[string]any); c["total"].(float64) != 2 || c["inProgress"].(float64) != 1 {
		t.Fatalf("counts: %v", c)
	}
	if n := len(r.body["wordGrid"].(map[string]any)["rows"].([]any)); n != 2 {
		t.Fatalf("grid rows: %d", n)
	}
	// group filter: group 1 only holds student 1001, who has neither
	r = w.t1.get("/api/v1/units/" + unitID + "/dashboard?groupId=" + w.group1)
	if len(r.body["students"].([]any)) != 0 {
		t.Fatalf("group filter: %s", r.raw)
	}
	want(t, w.t1.post("/api/v1/groups/"+w.group1+"/members", map[string]any{"add": []string{starter}}), 200, "add starter to group")
	r = w.t1.get("/api/v1/units/" + unitID + "/dashboard?groupId=" + w.group1)
	if got := ids(r, "students"); len(got) != 1 || got[0] != starter {
		t.Fatalf("group filter after add: %s", r.raw)
	}
}

// Migration 00003 turns classes into groups and class assignments into per-student rows (and back).
func TestClassToGroupMigration(t *testing.T) {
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
	defer pool.Close()
	if _, err := pool.Exec(ctx, "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); err != nil {
		t.Fatal(err)
	}
	if err := migrate.UpTo(ctx, pool, 2); err != nil {
		t.Fatal(err)
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	teacher, class, s1, s2, gone := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	exec(`INSERT INTO teachers (id, username, password_hash, display_name) VALUES ($1, 't', 'x', 'T')`, teacher)
	exec(`INSERT INTO classes (id, teacher_id, name, class_code, textbook_id) VALUES ($1, $2, '三年级（2）班', 'ABCDEF', 'tb1')`, class, teacher)
	exec(`INSERT INTO students (id, class_id, student_number, display_name, password_hash) VALUES ($1, $3, '1', 'a', 'x'), ($2, $3, '2', 'b', 'x')`, s1, s2, class)
	exec(`INSERT INTO students (id, class_id, student_number, display_name, password_hash, deleted_at) VALUES ($1, $2, '3', 'c', 'x', now())`, gone, class)
	exec(`INSERT INTO assignments (class_id, unit_id, due_at) VALUES ($1, 'tb1-g3a-u1', '2026-12-01T00:00:00Z')`, class)
	exec(`INSERT INTO credential_batches (class_id, ciphertext, nonce, expires_at) VALUES ($1, 'x', 'y', now() + interval '1 hour')`, class)

	if err := migrate.Up(ctx, pool); err != nil {
		t.Fatal(err)
	}
	var n int
	count := func(sql string, args ...any) int {
		t.Helper()
		if err := pool.QueryRow(ctx, sql, args...).Scan(&n); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		return n
	}
	if count(`SELECT count(*) FROM students WHERE teacher_id = $1 AND textbook_id = 'tb1' AND current_book_id IS NULL`, teacher) != 3 {
		t.Fatal("students not backfilled with teacher + textbook")
	}
	if count(`SELECT count(*) FROM student_groups WHERE id = $1 AND teacher_id = $2 AND name = '三年级（2）班'`, class, teacher) != 1 {
		t.Fatal("class did not become a group")
	}
	if count(`SELECT count(*) FROM student_group_members WHERE group_id = $1 AND student_id IN ($2, $3)`, class, s1, s2) != 2 ||
		count(`SELECT count(*) FROM student_group_members`) != 2 {
		t.Fatal("group members should be the class's non-deleted students")
	}
	if count(`SELECT count(*) FROM student_assignments WHERE unit_id = 'tb1-g3a-u1' AND assigned_by = $1 AND due_at = '2026-12-01T00:00:00Z' AND student_id IN ($2, $3)`, teacher, s1, s2) != 2 ||
		count(`SELECT count(*) FROM student_assignments`) != 2 {
		t.Fatal("class assignment should become one row per non-deleted student")
	}
	if count(`SELECT count(*) FROM credential_batches`) != 0 {
		t.Fatal("old credential batches should be dropped")
	}
	if count(`SELECT count(*) FROM information_schema.tables WHERE table_name IN ('classes', 'assignments')`) != 0 {
		t.Fatal("class tables should be gone")
	}

	// Down: every student back in a class; the assignment comes back once per class
	if err := fixtureDownTo(ctx, pool, 2); err != nil {
		t.Fatal(err)
	}
	if count(`SELECT count(*) FROM students s JOIN classes c ON c.id = s.class_id WHERE c.teacher_id = $1`, teacher) != 3 ||
		count(`SELECT count(*) FROM assignments WHERE unit_id = 'tb1-g3a-u1'`) != 1 {
		t.Fatal("down migration did not restore classes / assignments")
	}
	if err := migrate.Up(ctx, pool); err != nil {
		t.Fatal("up after down: ", err)
	}
}

// Recordings older than RECORDING_RETENTION_DAYS (default 90) are deleted; newer ones stay
// (decisions.md #67).
func TestRecordingRetention(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	ctx := context.Background()
	q := db.New(e.pool)
	sid := uuid.MustParse(w.s1id)
	add := func(age time.Duration) uuid.UUID {
		id := uuid.New()
		if _, err := q.InsertRecording(ctx, db.InsertRecordingParams{ID: id, StudentID: sid, UnitID: "tb1-g3a-u1", TextID: "t", SentenceID: "s",
			Activity: "T3_readalong", StorageKey: "recordings/" + w.s1id + "/" + id.String() + ".webm", ClientTs: e.clock()}); err != nil {
			t.Fatal(err)
		}
		if _, err := e.pool.Exec(ctx, "UPDATE recordings SET server_ts = $1 WHERE id = $2", e.clock().Add(-age), id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	old, recent := add(91*24*time.Hour), add(89*24*time.Hour)
	n, err := e.srv.PurgeExpiredRecordings(ctx)
	if err != nil || n != 1 {
		t.Fatalf("purged %d, err %v; want 1", n, err)
	}
	if _, err := q.GetRecording(ctx, old); err == nil {
		t.Fatal("the 91-day-old recording is still there")
	}
	if _, err := q.GetRecording(ctx, recent); err != nil {
		t.Fatalf("the 89-day-old recording was deleted: %v", err)
	}
}

// fakeOSS reads like the local store but, like object storage, has no local path and
// hands out signed URLs on another host.
type fakeOSS struct{ blob.Store }

func (fakeOSS) LocalPath(string) (string, bool) { return "", false }
func (fakeOSS) SignURL(_ context.Context, method, key string, ttl time.Duration, _ string) (blob.Signed, error) {
	return blob.Signed{URL: "https://bucket.oss.example/" + key + "?sig=x", Method: method, Expires: time.Now().Add(ttl)}, nil
}

// With object storage, /content/ checks the session and redirects to a signed URL.
func TestContentRedirectsToSignedObjectURL(t *testing.T) {
	e := setup(t, func(b blob.Store) blob.Store { return fakeOSS{b} })
	w := makeWorld(e)
	st := e.client()
	want(t, st.loginStudent(w.s1num, w.s1pw), 200, "student login")
	man := st.get("/api/v1/content/units/tb1-g3a-u1/manifest")
	want(t, man, 200, "manifest")
	pack := man.body["packUrl"].(string)

	noRedirect := *st.http
	noRedirect.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := noRedirect.Get(e.ts.URL + pack)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusFound || !strings.HasPrefix(res.Header.Get("Location"), "https://bucket.oss.example/tb1/") {
		t.Fatalf("got %d %q", res.StatusCode, res.Header.Get("Location"))
	}
	if cc := res.Header.Get("Cache-Control"); !strings.HasPrefix(cc, "private, max-age=") {
		t.Fatalf("Cache-Control %q", cc)
	}
	anon, _ := http.Get(e.ts.URL + pack)
	anon.Body.Close()
	if anon.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anonymous: %d", anon.StatusCode)
	}
}

// The companion is stored on the server; erase removes the student and every row of theirs.
func TestCompanionAndEraseStudent(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st := e.client()
	want(t, st.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, st.put("/api/v1/me/companion", map[string]string{"companion": "dew"}), 204, "set companion")
	want(t, st.put("/api/v1/me/companion", map[string]string{"companion": "slime"}), 400, "unknown companion")
	me := st.get("/api/v1/auth/me")
	if me.body["user"].(map[string]any)["companion"] != "dew" {
		t.Fatalf("companion not returned: %v", me.body["user"])
	}

	ctx := context.Background()
	sid := uuid.MustParse(w.s1id)
	if _, err := db.New(e.pool).InsertRecording(ctx, db.InsertRecordingParams{ID: uuid.New(), StudentID: sid, UnitID: "tb1-g3a-u1", TextID: "t", SentenceID: "s",
		Activity: "T3_readalong", StorageKey: "recordings/" + w.s1id + "/x.webm", ClientTs: e.clock()}); err != nil {
		t.Fatal(err)
	}
	want(t, w.t1.post("/api/v1/assignments", map[string]any{"unitId": "tb1-g3a-u1", "studentIds": []string{w.s1id}}), 200, "assign")

	want(t, w.t2.del("/api/v1/students/"+w.s1id+"?erase=true"), 404, "other teacher cannot erase")
	want(t, w.t1.del("/api/v1/students/"+w.s1id+"?erase=true"), 204, "erase")
	for _, table := range []string{"students WHERE id", "recordings WHERE student_id", "student_assignments WHERE student_id", "student_group_members WHERE student_id", "sessions WHERE user_id",
		"book_grants WHERE student_id", "book_grant_events WHERE student_id", "current_book_events WHERE student_id"} {
		var n int
		if err := e.pool.QueryRow(ctx, "SELECT count(*) FROM "+table+" = $1", sid).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Errorf("%s: %d rows left", table, n)
		}
	}
	want(t, st.get("/api/v1/auth/me"), 401, "erased student's session is gone")
}

// Only the throwaway test schema is rewound to seed historical fixtures.
// Production migrations from v15 onward deliberately have no destructive Down.
func fixtureDownTo(ctx context.Context, pool *pgxpool.Pool, version int64) error {
	if _, err := pool.Exec(ctx, `DROP TABLE marking_spend; ALTER TABLE dictations DROP COLUMN marking_state,DROP COLUMN marking_after,DROP COLUMN marking_tries; DROP TABLE self_sentence_plays,task_sentence_plays,study_intervals,study_clock,study_receipts; ALTER TABLE learning_tasks DROP COLUMN timed, DROP COLUMN weak_word_count;
 CREATE OR REPLACE VIEW paper_access AS SELECT u.dictation_id,u.practice,
 EXISTS(SELECT FROM task_papers p JOIN learning_tasks t ON t.id=p.task_id
 WHERE p.dictation_id=u.dictation_id AND t.cancelled_at IS NULL) AS assigned FROM unit_papers u`); err != nil {
		return err
	}
	return migrate.DownTo(ctx, pool, version)
}
