package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/migrate"
)

func TestPrivateDemoFiles(t *testing.T) {
	var output bytes.Buffer
	path := filepath.Join(t.TempDir(), "credentials.json")
	if err := saveDemoCredentials(path, &output, []api.Credential{{StudentNumber: "example"}}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 || output.Len() != 0 {
		t.Fatal("credential file must be private")
	}
	if err := saveDemoCredentials(path, &output, nil); !errors.Is(err, os.ErrExist) {
		t.Fatal("would overwrite existing credentials")
	}
	if _, err := demoPhoto(path); err == nil {
		t.Fatal("accepted non-JPEG")
	}
	if err := seedDemo([]string{"-teacher", "someone", "-photo", path}, &output); err == nil {
		t.Fatal("missing explicit credentials destination")
	}
}

// Opt in with a local test database, PEP content root and generated demo sheet.
// Use a fresh random schema per run, never the application's search path.
func TestSeedDemoPEP(t *testing.T) {
	dsn := os.Getenv("VB_DEMO_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires VB_DEMO_TEST_DATABASE_URL, VB_DEMO_TEST_CONTENT and VB_DEMO_TEST_PHOTO")
	}
	ctx := t.Context()
	schema := "demo_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err = pool.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	t.Setenv("PGOPTIONS", "-c search_path="+schema)
	conn, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	var actual string
	if err = conn.QueryRow(ctx, "SELECT current_schema()").Scan(&actual); err != nil || actual != schema {
		t.Fatal("wrong schema")
	}
	if err = migrate.Up(ctx, conn); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	t.Setenv("DATABASE_URL", dsn)
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("APP_TIMEZONE", "Asia/Shanghai")
	t.Setenv("CONTENT_DIR", os.Getenv("VB_DEMO_TEST_CONTENT"))
	t.Setenv("STORAGE_DIR", dir)
	t.Setenv("SIGNING_KEY", strings.Repeat("x", 32))
	t.Setenv("VBADMIN_DEMO_PASSWORD", "")
	q := db.New(conn)
	teacher, err := q.CreateTeacher(ctx, db.CreateTeacherParams{ID: uuid.New(), Username: "fixture", DisplayName: "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	existing, err := q.CreateStudent(ctx, db.CreateStudentParams{ID: uuid.New(), TeacherID: teacher.ID, StudentNumber: "existing", DisplayName: "existing", TextbookID: "pep-test"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = conn.Exec(ctx, "INSERT INTO unit_progress(student_id, unit_id, status, time_spent_ms) VALUES ($1,'prior','completed',451)", existing.ID); err != nil {
		t.Fatal(err)
	}
	var output bytes.Buffer
	args := []string{"-teacher", "fixture", "-photo", os.Getenv("VB_DEMO_TEST_PHOTO"), "-credentials", "-"}
	// A failed credentials destination must roll back all student writes. Use a
	// separate teacher to check isolation of both the idempotency marker and rows.
	other, err := q.CreateTeacher(ctx, db.CreateTeacherParams{ID: uuid.New(), Username: "unrelated"})
	if err != nil {
		t.Fatal(err)
	}
	broken := append([]string(nil), args...)
	broken[1], broken[5] = "unrelated", dir
	if err := seedDemo(broken, &output); err == nil {
		t.Fatal("accepted existing credentials destination")
	}
	var n int
	if err := conn.QueryRow(ctx, "SELECT count(*) FROM students WHERE teacher_id=$1", other.ID).Scan(&n); err != nil || n != 0 {
		t.Fatal("failed seed left students")
	}
	if err := seedDemo(args, &output); err != nil {
		t.Fatal(err)
	}
	var rows []api.Credential
	if err = json.Unmarshal(output.Bytes(), &rows); err != nil || len(rows) != 6 {
		t.Fatal("missing new credentials")
	}
	for _, c := range rows {
		st, err := q.GetActiveStudentByNumber(ctx, c.StudentNumber)
		if err != nil || st.ID != c.StudentId || st.TeacherID != teacher.ID {
			t.Fatal("missing demo student")
		}
		if ok, err := auth.VerifyPassword(c.Password, st.PasswordHash); err != nil || !ok {
			t.Fatal("demo password does not match")
		}
	}
	output.Reset()
	if err = seedDemo(args, &output); err != nil || output.Len() != 0 {
		t.Fatal("duplicate credentials")
	}
	for sql, want := range map[string]int{
		"SELECT count(*) FROM students": 7,
		"SELECT count(*) FROM unit_progress WHERE unit_id='prior' AND time_spent_ms=451":                            1,
		"SELECT count(*) FROM student_group_members":                                                                6,
		"SELECT count(*) FROM sessions":                                                                             0,
		"SELECT count(*) FROM book_grants":                                                                          10,
		"SELECT count(*) FROM unit_progress WHERE status='in_progress'":                                             1,
		"SELECT count(*) FROM attempts WHERE NOT correct AND response_ms>0":                                         9,
		"SELECT count(*) FROM word_states WHERE needs_relearn":                                                      1,
		"SELECT count(*) FROM dictations WHERE published_at IS NOT NULL":                                            1,
		"SELECT count(*) FROM dictations WHERE submitted_at IS NOT NULL AND published_at IS NULL":                   1,
		"SELECT count(*) FROM dictations WHERE submitted_at IS NULL":                                                1,
		"SELECT count(*) FROM dictation_photos":                                                                     2,
		"SELECT count(*) FROM dictation_photo_deletions":                                                            2,
		"SELECT count(*) FROM students WHERE student_number LIKE '%-a' AND current_book_id='pep-test-g3a'":          1,
		"SELECT count(*) FROM book_grants g JOIN students s ON g.student_id=s.id WHERE s.student_number LIKE '%-a'": 4,
		"SELECT count(*) FROM student_groups":                                                                       1,
		"SELECT count(*) FROM student_checkins WHERE local_day=(now() AT TIME ZONE 'Asia/Shanghai')::date":          5,
		"SELECT count(*) FROM word_states w JOIN students s ON w.student_id=s.id WHERE s.student_number LIKE '%-b' AND (next_review_at AT TIME ZONE 'Asia/Shanghai')::date <= (now() AT TIME ZONE 'Asia/Shanghai')::date": 2,
		"SELECT count(*) FROM word_states w JOIN students s ON w.student_id=s.id WHERE s.student_number LIKE '%-f' AND (next_review_at AT TIME ZONE 'Asia/Shanghai')::date <= (now() AT TIME ZONE 'Asia/Shanghai')::date": 0,
		"SELECT count(*) FROM book_tests WHERE cardinality(word_ids)=30": 1,
	} {
		var n int
		if err = conn.QueryRow(ctx, sql).Scan(&n); err != nil || n != want {
			t.Errorf("%s: got %d, want %d, err %v", sql, n, want, err)
		}
	}
}
