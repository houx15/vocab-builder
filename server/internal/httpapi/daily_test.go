package httpapi_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

const dailyPath = "/api/v1/daily"

func TestDailyDefaultsAcrossSessions(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	const path = dailyPath + "/defaults"
	s1, s2 := e.client(), e.client()
	want(t, s1.loginStudent(w.s1num, w.s1pw), 200, "first student")
	want(t, s2.loginStudent(w.s2num, w.s2pw), 200, "second student")
	check := func(teacher, student *client, preview bool, size int) {
		t.Helper()
		daily := teacher.get(dailyPath)
		want(t, daily, 200, "read daily defaults")
		defaults, ok := daily.body["defaults"].(map[string]any)
		if !ok || defaults["previewFirst"] != preview || defaults["dictationSize"] != float64(size) {
			t.Fatalf("expected preview=%v and size=%d, got %v", preview, size, defaults)
		}
		home := student.get("/api/v1/me/home")
		want(t, home, 200, "read preview preference")
		if home.body["previewFirst"] != preview {
			t.Fatalf("home previewFirst=%v, expected %v", home.body["previewFirst"], preview)
		}
	}
	check(w.t1, s1, true, 5)
	disabled := map[string]any{"previewFirst": false, "dictationSize": 0}
	want(t, e.client().put(path, disabled), 401, "anonymous")
	want(t, s1.put(path, disabled), 403, "student cannot change teacher preferences")
	want(t, w.t1.do("PUT", path, disabled, false), 403, "CSRF")
	for _, bad := range []map[string]any{
		{"previewFirst": false},
		{"dictationSize": 0},
		{"previewFirst": false, "dictationSize": -5},
		{"previewFirst": false, "dictationSize": 7},
		{"previewFirst": false, "dictationSize": 4294967301},
	} {
		want(t, w.t1.put(path, bad), 400, "invalid preferences")
	}
	check(w.t1, s1, true, 5)
	r := w.t1.put(path, disabled)
	want(t, r, 200, "disable suggestions")
	if r.body["previewFirst"] != false || r.body["dictationSize"] != float64(0) {
		t.Fatalf("zero values not saved: %s", r.raw)
	}
	otherDevice := e.client()
	otherDevice.loginTeacher("teacher1", "password-one!")
	check(otherDevice, s1, false, 0)
	check(w.t2, s2, true, 5)
	want(t, otherDevice.put(path, map[string]any{"previewFirst": true, "dictationSize": 10}), 200, "ten-word suggestion")
	check(w.t1, s1, true, 10)
	want(t, w.t1.put(path, map[string]any{"previewFirst": false, "dictationSize": 5}), 200, "five-word suggestion")
	check(otherDevice, s1, false, 5)
}

func dailyStudent(t *testing.T, r resp, id string) map[string]any {
	t.Helper()
	want(t, r, 200, "daily dashboard")
	for _, row := range r.body["students"].([]any) {
		m := row.(map[string]any)
		if m["studentId"] == id {
			return m
		}
	}
	t.Fatalf("student %s missing from %s", id, r.raw)
	return nil
}

func TestDailyCheckins(t *testing.T) {
	// The test clock starts at Nov 30 in New York and Dec 1 in Shanghai.
	e := setupWithTimezone(t, "../../../content", nil, "Asia/Shanghai")
	w := makeWorld(e)
	path := "/api/v1/students/" + w.s1id + "/checkin"
	mark := map[string]any{"day": "2026-12-01", "checkedIn": true}
	sc := e.client()
	want(t, sc.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, e.client().get(dailyPath), 401, "anonymous")
	want(t, sc.get(dailyPath), 403, "student")
	want(t, sc.put(path, mark), 403, "student checkin")
	want(t, w.t1.do("PUT", path, mark, false), 403, "CSRF")
	want(t, w.t2.put(path, mark), 404, "wrong teacher")
	want(t, w.t1.put(path, map[string]any{"day": "2026-11-30", "checkedIn": true}), 409, "old day")
	r := w.t1.get(dailyPath)
	row := dailyStudent(t, r, w.s1id)
	if r.body["day"] != "2026-12-01" || r.body["timezone"] != "Asia/Shanghai" || len(r.body["students"].([]any)) != 1 ||
		fmt.Sprint(row["groupIds"]) != "["+w.group1+"]" || row["checkedInAt"] != nil || len(row["checkinDays"].([]any)) != 0 {
		t.Fatalf("initial state: %s", r.raw)
	}
	want(t, w.t1.put(path, mark), 204, "check in")
	first := dailyStudent(t, w.t1.get(dailyPath), w.s1id)["checkedInAt"]
	e.setNow(e.clock().Add(time.Minute))
	want(t, w.t1.put(path, mark), 204, "check in again")
	row = dailyStudent(t, w.t1.get(dailyPath), w.s1id)
	if first == nil || row["checkedInAt"] != first || fmt.Sprint(row["checkinDays"]) != "[2026-12-01]" {
		t.Fatalf("duplicate checkin: %v", row)
	}
	mark["checkedIn"] = false
	want(t, w.t1.put(path, mark), 204, "undo")
	want(t, w.t1.put(path, mark), 204, "undo again")
	if e.count("SELECT count(*) FROM student_checkins") != 0 {
		t.Fatal("not undone")
	}
	mark["checkedIn"] = true
	want(t, w.t1.put(path, mark), 204, "check in again")
	e.setNow(time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC))
	mark["checkedIn"] = false
	want(t, w.t1.put(path, mark), 409, "cannot undo yesterday after midnight")
	if _, err := e.pool.Exec(t.Context(), `INSERT INTO student_checkins (teacher_id,student_id,local_day,checked_in_at)
        SELECT teacher_id,id,d::date,d::timestamptz FROM students CROSS JOIN (VALUES ('2026-11-03'),('2026-11-02')) x(d) WHERE id=$1`, w.s1id); err != nil {
		t.Fatal(err)
	}
	row = dailyStudent(t, w.t1.get(dailyPath), w.s1id)
	if row["checkedInAt"] != nil || fmt.Sprint(row["checkinDays"]) != "[2026-12-01 2026-11-03]" {
		t.Fatalf("30 calendar days: %v", row)
	}
	want(t, w.t1.del("/api/v1/students/"+w.s1id+"?erase=true"), 204, "erase")
	if e.count("SELECT count(*) FROM student_checkins") != 0 {
		t.Fatal("attendance records not erased")
	}
}

func TestDailyPractice(t *testing.T) {
	e := setupWithTimezone(t, twoBookContent(t), nil, "Asia/Shanghai")
	w := makeWorld(e)
	a, _ := studentWithBooks(e, w.t1, "5001", bookB)
	b, _ := studentWithBooks(e, w.t1, "5002", bookB)
	start := time.Date(2026, 11, 30, 16, 0, 0, 0, time.UTC)
	event := func(id, unit, activity string, ok bool, ts time.Time, ms int) {
		t.Helper()
		context := "learn"
		if activity == "D_spell" {
			context = "dictation"
		}
		_, err := e.pool.Exec(t.Context(), `INSERT INTO attempts(id,student_id,unit_id,word_id,activity,context,correct,response_ms,client_ts)
        VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8)`, id, unit, unit+"-w001", activity, context, ok, ms, ts)
		if err != nil {
			t.Fatal(err)
		}
	}
	// The day starts at UTC 16:00. The first two events overlap, a duplicate
	// timer contributes nothing and a long idle tab counts at most 3 minutes.
	event(a, unitB1, "S5_spell", false, start.Add(time.Second), 5000)
	event(a, unitB1, "S5_spell", false, start.Add(2*time.Second), 2000)
	event(a, unitB2, "S5_spell", false, start.Add(2*time.Second), 2000)
	event(a, unitB1, "S3_blank", true, start.Add(time.Hour), 900000)
	event(a, unitB1, "D_spell", false, start.Add(2*time.Hour), 99999)
	event(b, unitB1, "MC_meaning_word", true, start.AddDate(0, 0, -6), 1000)
	event(b, unitB1, "S5_spell", false, start.AddDate(0, 0, -6).Add(-time.Second), 1000)
	event(b, unitB1, "FLASHCARD_self", false, start.Add(-time.Minute), 1000)
	event(w.s1id, unitID, "S1_view", false, e.clock(), 10)
	event(w.s2id, unitID, "S5_spell", false, e.clock(), 1000)
	if _, err := e.pool.Exec(t.Context(), "INSERT INTO unit_progress (student_id,unit_id,status,time_spent_ms) VALUES ($1,$2,'in_progress',9000000)", a, unitB1); err != nil {
		t.Fatal(err)
	}
	r := w.t1.get(dailyPath)
	ra := dailyStudent(t, r, a)
	rb := dailyStudent(t, r, b)
	if ra["studyMs"] != float64(182000) || len(ra["words"].([]any)) != 1 || rb["studyMs"] != float64(0) || len(rb["words"].([]any)) != 0 {
		t.Fatalf("calendar-day study statistics: %s", r.raw)
	}
	weak := r.body["weakWords"].([]any)
	if len(weak) != 1 || weak[0].(map[string]any)["missed"] != float64(1) || weak[0].(map[string]any)["attempted"] != float64(2) ||
		weak[0].(map[string]any)["zh"] != "苹果" {
		t.Fatalf("distinct students with scored exercises: %s", r.raw)
	}
	want(t, w.t1.del("/api/v1/students/"+a), 204, "soft delete")
	r = w.t1.get(dailyPath)
	if len(r.body["students"].([]any)) != 2 || len(r.body["weakWords"].([]any)) != 0 {
		t.Fatalf("deleted student included: %s", r.raw)
	}
}

func TestDailyTasksAndRecommendation(t *testing.T) {
	e := setupWithTimezone(t, twoBookContent(t), nil, "Asia/Shanghai")
	w := makeWorld(e)
	id, pw := studentWithBooks(e, w.t1, "5012", bookB)
	c := e.client()
	want(t, c.loginStudent("5012", pw), 200, "login")
	student := func() map[string]any { return dailyStudent(t, w.t1.get(dailyPath), id) }
	expectNext := func(unit string) {
		t.Helper()
		row := student()
		rec := row["recommendation"]
		if (unit == "" && rec != nil) || (unit != "" && (rec == nil || rec.(map[string]any)["unitId"] != unit)) {
			t.Fatalf("expected next unit %q, got %v", unit, row)
		}
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := e.pool.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	now := e.clock()
	yesterday := now.AddDate(0, 0, -1)
	tomorrow := now.AddDate(0, 0, 1)
	expectNext(unitB1)
	// A completed unit need not have been assigned.
	exec("INSERT INTO unit_progress (student_id,unit_id,status,completed_at) VALUES ($1,$2,'completed',$3)", id, unitB1, yesterday)
	expectNext(unitB2)
	want(t, w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitB2, "studentIds": []string{id}, "dueAt": tomorrow}), 200, "future unit")
	expectNext("")
	if len(student()["tasks"].([]any)) != 0 || len(student()["laterTasks"].([]any)) != 1 {
		t.Fatal("future work must not count as required today")
	}
	exec("UPDATE student_assignments SET created_at=$2,due_at=$3 WHERE student_id=$1", id, yesterday, now.Add(-time.Hour))
	exec("INSERT INTO unit_progress (student_id,unit_id,status,started_at) VALUES ($1,$2,'in_progress',$3)", id, unitB2, yesterday)
	r := w.t1.post("/api/v1/book-tests", map[string]any{"studentIds": []string{id}, "bookId": bookB, "size": 30})
	want(t, r, 201, "assign graduation test")
	testID := r.body["id"].(string)
	exec("UPDATE book_test_takers SET assigned_at=$2 WHERE student_id=$1", id, yesterday)
	word := attempt(unitB1+"-w001", "learn", "S1_view", true, 0, e.clock())
	word["unitId"] = unitB1
	want(t, c.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{word}}), 200, "learn")
	r = w.t1.post(dicts, map[string]any{"studentIds": []string{id}, "title": "纸笔听写", "pace": "normal", "count": 1, "shuffle": false, "preview": false, "dueAt": now.Add(-time.Hour)})
	want(t, r, 200, "assign dictation")
	paperID := r.body["items"].([]any)[0].(map[string]any)["id"].(string)
	want(t, c.post(myDicts+"/"+paperID+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 20)}}), 200, "paper handed in")
	tasks := func() map[string]map[string]any {
		m := map[string]map[string]any{}
		for _, v := range student()["tasks"].([]any) {
			task := v.(map[string]any)
			m[task["id"].(string)] = task
		}
		return m
	}
	// Remove the original view to isolate what the submitted paper contributes.
	exec("DELETE FROM attempts WHERE student_id=$1 AND activity='S1_view'", id)
	if len(student()["words"].([]any)) != 1 || len(w.t1.get(dailyPath).body["weakWords"].([]any)) != 0 {
		t.Fatal("pending paper should add one practice word and no grade")
	}
	got := tasks()
	if len(got) != 3 || got[unitB2]["kind"] != "unit" || got[unitB2]["started"] != true || got[unitB2]["overdue"] != true || got[unitB2]["done"] != false ||
		got[testID]["kind"] != "test" || got[testID]["started"] != false || got[testID]["overdue"] != false ||
		got[paperID]["kind"] != "dictation" || got[paperID]["pendingReview"] != true || got[paperID]["done"] != true || got[paperID]["overdue"] != false {
		t.Fatalf("three assignment types: %v", got)
	}
	exec("UPDATE unit_progress SET status='completed',completed_at=$2 WHERE student_id=$1 AND unit_id=$3", id, now, unitB2)
	exec("UPDATE book_test_takers SET started_at=$2,completed_at=$2 WHERE student_id=$1", id, now)
	exec("UPDATE book_tests SET due_at=$2 WHERE id=$1", testID, tomorrow)
	got = tasks()
	if len(got) != 3 || got[testID]["done"] != true || got[unitB2]["overdue"] != false {
		t.Fatalf("completed early or late today: %v", got)
	}
	expectNext("")
	e.setNow(tomorrow)
	grade := map[string]any{"verdicts": []any{map[string]string{"spelling": "wrong", "meaning": "correct", "pos": "correct"}}, "comment": ""}
	want(t, w.t1.post(dicts+"/"+paperID+"/publish", grade), 200, "review yesterday's paper")
	if len(student()["words"].([]any)) != 0 || len(w.t1.get(dailyPath).body["weakWords"].([]any)) != 1 {
		t.Fatal("late review should count towards the weekly weak words, not today's practice")
	}
	// Old completed work disappears; the already completed test is due today.
	got = tasks()
	if len(got) != 1 || got[testID]["done"] != true || got[testID]["overdue"] != false {
		t.Fatalf("next day: %v", got)
	}
}

func TestDailyReviewAndDictationEligibility(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	sc := e.client()
	want(t, sc.loginStudent(w.s1num, w.s1pw), 200, "login")
	student := func() map[string]any { return dailyStudent(t, w.t1.get(dailyPath), w.s1id) }
	if row := student(); row["reviewRemaining"] != float64(0) || row["dictationEligible"] != float64(0) || len(row["tasks"].([]any)) != 0 {
		t.Fatalf("new student should have no automatic tasks: %v", row)
	}
	now := e.clock()
	word := func(i int) string { return fmt.Sprintf("%s-w%03d", unitID, i) }
	due := func(i int, relearn bool) {
		t.Helper()
		if _, err := e.pool.Exec(t.Context(), `INSERT INTO word_states(student_id,word_id,unit_id,review_stage,next_review_at,needs_relearn)
			VALUES ($1,$2,$3,0,$4,$5)`, w.s1id, word(i), unitID, now.AddDate(0, 0, -1), relearn); err != nil {
			t.Fatal(err)
		}
	}
	due(1, false)
	due(2, false)
	due(3, true)
	for i, daysAgo := range []int{1, 8} {
		if _, err := e.pool.Exec(t.Context(), `INSERT INTO attempts(id,student_id,unit_id,word_id,context,activity,correct,client_ts)
			VALUES(gen_random_uuid(),$1,$2,$3,'dictation','D_spell',true,$4)`, w.s1id, unitID, word(i+1), now.AddDate(0, 0, -daysAgo)); err != nil {
			t.Fatal(err)
		}
	}
	check := func(done, eligible float64, compareHome bool) {
		t.Helper()
		row := student()
		if row["reviewRemaining"] != 2-done || row["reviewDone"] != done || row["relearnCount"] != float64(1) || row["dictationEligible"] != eligible ||
			row["checkedInAt"] != nil || len(row["tasks"].([]any)) != 1 || done < 2 && row["recommendation"] != nil {
			t.Fatalf("unexpected defaults at %v completed: %v", done, row)
		}
		task := row["tasks"].([]any)[0].(map[string]any)
		if task["kind"] != "review" || task["started"] != (done > 0) || task["done"] != (done == 2) || task["overdue"] != false {
			t.Fatalf("review state: %v", task)
		}
		if !compareHome {
			return
		}
		home := sc.get("/api/v1/me/home")
		want(t, home, 200, "student home")
		rev := home.body["review"].(map[string]any)
		if rev["remainingCount"] != row["reviewRemaining"] || rev["completedCount"] != done || home.body["relearnCount"] != row["relearnCount"] {
			t.Fatalf("student home disagrees with dashboard: %v, %v", rev, row)
		}
	}
	check(0, 2, false)
	if e.count("SELECT count(*) FROM daily_reviews") != 0 {
		t.Fatal("teacher view created a review list")
	}
	preview := w.t1.post(dicts, map[string]any{"studentIds": []string{w.s1id}, "title": "今日", "pace": "normal", "count": 50, "shuffle": false, "preview": true})
	want(t, preview, 200, "preview")
	if len(preview.body["items"].([]any)[0].(map[string]any)["words"].([]any)) != 2 {
		t.Fatalf("preview count: %s", preview.raw)
	}
	want(t, sc.get("/api/v1/me/home"), 200, "fix the day list")
	due(4, false) // Added too late for today's review, still eligible for dictation.
	check(0, 3, true)
	for i := 1; i <= 2; i++ {
		want(t, sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt(word(i), "review", "S5_spell", true, 0, now)}}), 200, "review")
		check(float64(i), 3, true)
	}
}

func TestDailyReviewLimitsAndManualAssignments(t *testing.T) {
	dir := twoBookContent(t)
	// Use a temporary book with more words than either default daily limit.
	words := []map[string]any{}
	for i := 1; i <= 80; i++ {
		words = append(words, map[string]any{"id": fmt.Sprintf("%s-w%03d", unitB1, i), "text": fmt.Sprintf("fruit%d", i), "zh": "水果", "phonics": []any{}})
	}
	pack, err := json.Marshal(map[string]any{"packVersion": "b1", "words": words, "texts": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "tb1", unitB1, "pack.b1.json"), pack, 0o644); err != nil {
		t.Fatal(err)
	}
	e := setupWithTimezone(t, dir, nil, "Asia/Shanghai")
	w := makeWorld(e)
	id, pw := studentWithBooks(e, w.t1, "5013", bookB)
	if _, err := e.pool.Exec(t.Context(), `INSERT INTO word_states(student_id, word_id, unit_id, review_stage, next_review_at)
		SELECT $1, $2::text || '-w' || lpad(i::text, 3, '0'), $2, 0, $3 FROM generate_series(1,80) i`, id, unitB1, e.clock()); err != nil {
		t.Fatal(err)
	}
	want(t, w.t1.post("/api/v1/assignments", map[string]any{"unitId": unitB1, "studentIds": []string{id}}), 200, "assign unit")
	row := dailyStudent(t, w.t1.get(dailyPath), id)
	tasks := row["tasks"].([]any)
	if row["reviewRemaining"] != float64(75) || row["dictationEligible"] != float64(50) || row["recommendation"] != nil ||
		len(tasks) != 2 || tasks[0].(map[string]any)["kind"] != "review" || tasks[1].(map[string]any)["id"] != unitB1 {
		t.Fatalf("automatic and manual work: %v", row)
	}
	sc := e.client()
	want(t, sc.loginStudent("5013", pw), 200, "login")
	home := sc.get("/api/v1/me/home")
	want(t, home, 200, "student home")
	if home.body["review"].(map[string]any)["remainingCount"] != row["reviewRemaining"] {
		t.Fatalf("student and teacher have different daily caps: %v", home.body["review"])
	}
}
