package httpapi_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"
)

func TestGrowthHistoryAndCalendar(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p, other := e.client(), e.client()
	want(t, p.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, other.loginStudent(w.s2num, w.s2pw), 200, "other")
	now := time.Date(2026, 12, 1, 16, 10, 0, 0, time.UTC)
	e.setNow(now)
	word := unitID + "-w001"
	bank := v1 + "me/word-bank"
	history := bank + "/" + word + "/history"
	log := v1 + "me/study-log"
	want(t, w.t1.get(bank), 403, "pupil only")
	want(t, p.get(log+"?month=2026-13"), 400, "month")
	send := func(a map[string]any) {
		want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": []any{a}}), 200, "practice")
	}
	miss := attempt(word, "learn", "S5_spell", false, 0, now.Add(-20*time.Minute))
	miss["answer"] = "typo"
	send(attempt(word, "review", "MC_word_meaning", true, 0, now.Add(-time.Minute)))
	send(miss)
	send(miss)
	send(attempt(word, "review", "FLASHCARD_self", true, 0, now))
	b := p.get(bank)
	want(t, b, 200, "bank")
	if objAt(b.body, "items", 0)["status"] != "tricky" {
		t.Fatal(b.body)
	}
	h := p.get(history)
	want(t, h, 200, "history")
	if h.body["totalAttempts"] != float64(2) || objAt(h.body, "events", 1)["typedAnswer"] != "typo" {
		t.Fatal(h.body)
	}
	want(t, other.get(history), 404, "private")
	send(attempt(word, "review", "MC_word_meaning", true, 0, now))
	if objAt(p.get(bank).body, "items", 0)["status"] == "tricky" {
		t.Fatal("two correct answers should clear a miss")
	}
	r := p.get(log)
	want(t, r, 200, "calendar")
	if r.body["totalDays"] != float64(2) || objAt(r.body, "days", 1)["date"] != "2026-12-02" || len(r.body["events"].([]any)) != 2 {
		t.Fatal(r.body)
	}
	want(t, p.post(v1+"me/attempts:batch", quizBatch(now, false)), 200, "full quiz")
	r = p.get(log)
	if objAt(r.body, "days", 1)["level"] != "milestone" || objAt(r.body, "days", 1)["leavesEarned"] != float64(13) {
		t.Fatal(r.body)
	}
	if other.get(log).body["totalDays"] != float64(0) {
		t.Fatal("other pupil saw history")
	}
}

func TestWeeklyClassAndPrivacy(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	want(t, p.loginStudent(w.s1num, w.s1pw), 200, "login")
	now := time.Date(2026, 12, 6, 16, 1, 0, 0, time.UTC)
	e.setNow(now)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := e.pool.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	path := v1 + "me/weekly-ranking"
	read := func() map[string]any { r := p.get(path); want(t, r, 200, "weekly"); return r.body }
	if read()["rankEnabled"] != false {
		t.Fatal("no class task")
	}
	exec("UPDATE student_group_members SET created_at=$1", now.AddDate(0, 0, -20))
	input := taskInput([]string{w.s1id}, "learn")
	input["groupId"] = w.group1
	want(t, w.t1.post(v1+"tasks", input), 200, "class task")
	add := func(id string, n int, at time.Time) {
		exec("INSERT INTO leaf_awards SELECT $1,$2,'test'||i||$3::timestamptz::text,'demo',$3 FROM generate_series(1,$4::int)i", id, unitID, at, n)
	}
	add(w.s1id, 2, now.Add(-168*time.Hour))
	add(w.s1id, 3, now.Add(-2*time.Minute))
	add(w.s1id, 1, now.Add(-time.Minute))
	add(w.s2id, 20, now)
	var last string
	for i := 0; i < 3; i++ {
		r := w.t1.post(v1+"students", map[string]any{"studentNumber": fmt.Sprintf("peer%02d", i), "displayName": fmt.Sprintf("同学%d", i), "groupIds": []string{w.group1}})
		want(t, r, 201, "peer")
		last = r.body["student"].(map[string]any)["id"].(string)
		exec("UPDATE student_group_members SET created_at=$1 WHERE student_id=$2", now.Add(-time.Hour), last)
		add(last, 4, now)
		b := read()
		if b["myWords"] != float64(1) || b["deltaFromLastWeek"] != float64(-1) || b["visible"] != (i >= 1) || b["activeCount"] != nil {
			t.Fatal(b)
		}
		if i == 0 && (b["myPlace"] != nil || len(b["top"].([]any)) != 0) {
			t.Fatal(b)
		}
	}
	want(t, w.t1.patch(v1+"students/"+w.s1id, map[string]any{"groupIds": []string{w.group1}}), 200, "keep join date")
	b := p.get(v1 + "me/pupil-home").body["weeklyRanking"].(map[string]any)
	if b["myPlace"] != float64(4) || len(b["top"].([]any)) != 3 || objAt(b, "top", 2)["place"] != float64(1) {
		t.Fatal(b)
	}
	exec("UPDATE student_group_members SET created_at=$1 WHERE student_id=$2", now.Add(time.Minute), last)
	if read()["myPlace"] != float64(3) {
		t.Fatal("pre-transfer award")
	}
	g := w.t1.post(v1+"groups", map[string]string{"name": "第二班"}).body["id"]
	exec("INSERT INTO student_group_members VALUES($1,$2,$3)", g, w.s1id, now)
	e.setNow(now.Add(time.Minute))
	input = taskInput([]string{w.s1id}, "read")
	input["groupId"] = g
	input["rankEnabled"] = false
	want(t, w.t1.post(v1+"tasks", input), 200, "second class off")
	if read()["rankEnabled"] != false {
		t.Fatal("fell back to old class")
	}
	exec("DELETE FROM student_group_members WHERE group_id=$1", g)
	if read()["visible"] != true {
		t.Fatal("left class")
	}
}

func TestGrowthRepeatedWord(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	_, pw := studentWithBooks(e, w.t1, "edition", bookB)
	p := e.client()
	want(t, p.loginStudent("edition", pw), 200, "login")
	for i, u := range []string{unitB1, unitB2} {
		a := attempt(u+"-w001", "learn", "S5_spell", true, 0, e.clock().Add(time.Duration(i-1)*time.Minute))
		a["unitId"] = u
		want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": []any{a}}), 200, "practice")
	}
	bank := v1 + "me/word-bank"
	b := p.get(bank)
	if len(b.body["items"].([]any)) != 1 || objAt(b.body, "items", 0)["totalCount"] != float64(2) || objAt(b.body, "items", 0)["wordId"] != unitB2+"-w001" {
		t.Fatal(b.body)
	}
	if p.get(bank + "/" + unitB1 + "-w001/history").body["correctCount"] != float64(2) {
		t.Fatal("combined history")
	}
}

func TestGrowthYearLoad(t *testing.T) {
	if os.Getenv("GROWTH_LOAD") == "" {
		t.Skip("opt-in load fixture")
	}
	dir := twoBookContent(t)
	var words []map[string]any
	for i := 0; i < 1095; i++ {
		words = append(words, map[string]any{"id": fmt.Sprintf("%s-w%d", unitB1, i), "text": fmt.Sprintf("fixture%d", i), "zh": "test", "phonics": []any{}})
	}
	raw, err := json.Marshal(map[string]any{"packVersion": "b1", "words": words, "texts": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "tb1", unitB1, "pack.b1.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	e := setupContent(t, dir)
	e.setNow(time.Date(2026, 12, 31, 15, 30, 0, 0, time.UTC))
	w := makeWorld(e)
	p := e.client()
	want(t, p.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, w.t1.post(v1+"students:grantBooks", map[string]any{"studentIds": []string{w.s1id}, "bookIds": []string{bookB}}), 200, "grant")
	input := taskInput([]string{w.s1id}, "learn")
	input["groupId"] = w.group1
	want(t, w.t1.post(v1+"tasks", input), 200, "class task")
	for _, q := range []string{
		`, peers AS (INSERT INTO students(teacher_id,textbook_id,student_number,display_name,password_hash)
 SELECT teacher_id,textbook_id,'load'||i,'demo'||i,'unused' FROM students,generate_series(1,59)i WHERE id=$1 RETURNING id)
 INSERT INTO student_group_members SELECT $2,id,$3::timestamptz-interval '366 days' FROM peers`,
		`INSERT INTO leaf_awards SELECT student_id,$4,'fixture'||i,'test',$3::timestamptz-i*interval '8 hours' FROM student_group_members,generate_series(0,1094)i WHERE group_id=$2`,
		`INSERT INTO attempts(id,student_id,unit_id,word_id,client_ts,context,activity,correct)
 SELECT gen_random_uuid(),$1,$4,$4||'-w'||(i%1095)::text,$3::timestamptz-i*interval '1 hour','review','MC_word_meaning',i%7<>0 FROM generate_series(0,8759)i`,
	} {
		if _, err := e.pool.Exec(t.Context(), "WITH fixture AS (SELECT $1::uuid,$2::uuid,$3::timestamptz,$4::text) "+q, w.s1id, w.group1, e.clock(), unitB1); err != nil {
			t.Fatal(err)
		}
	}
	for _, path := range []string{"study-log", "word-bank", "word-bank/" + unitB1 + "-w1/history", "weekly-ranking", "pupil-home"} {
		var times []time.Duration
		var size int
		for range 11 {
			start := time.Now()
			r := p.get(v1 + "me/" + path)
			times = append(times, time.Since(start))
			want(t, r, 200, path)
			size = len(r.raw)
		}
		sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
		t.Logf("%s %d bytes median %v max %v", path, size, times[5], times[10])
	}
}

func TestQuizAcrossChinaMidnight(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	_, pw := studentWithBooks(e, w.t1, "split", bookB)
	p := e.client()
	want(t, p.loginStudent("split", pw), 200, "login")
	now := time.Date(2026, 11, 30, 16, 1, 0, 0, time.UTC)
	e.setNow(now)
	for i := 2; i > 0; i-- {
		a := attempt(fmt.Sprintf("%s-w%03d", unitB2, i), "unit_quiz", "MC_word_meaning", i == 1, 0, now.Add(time.Duration(i-2)*2*time.Minute))
		a["unitId"] = unitB2
		want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": []any{a}}), 200, "quiz")
	}
	r := p.get(v1 + "me/study-log")
	want(t, r, 200, "study")
	if objAt(r.body, "events", 0)["quizCorrect"] != float64(1) || objAt(r.body, "events", 0)["quizTotal"] != float64(2) || objAt(r.body, "days", 0)["level"] != "milestone" {
		t.Fatal(r.body)
	}
	before := p.get(v1 + "me/study-log?month=2026-11")
	if objAt(before.body, "days", 0)["level"] != "normal" || objAt(before.body, "events", 0)["quizTotal"] != nil {
		t.Fatal(before.body)
	}
}

func TestGrowthPaperAndBookTest(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	want(t, p.loginStudent(w.s1num, w.s1pw), 200, "login")
	start := p.post(v1+"me/dictations/start", map[string]string{"unitId": unitID})
	want(t, start, 200, "open")
	id := objAt(start.body, "items", 0)["id"].(string)
	want(t, p.post(v1+"me/dictations/"+id+"/check", gradeSheet(13)), 200, "mark")
	r := p.get(v1 + "me/study-log")
	want(t, r, 200, "marked paper")
	event := objAt(r.body, "events", 0)
	if event["dictationId"] != id || event["correctCount"] != float64(12) || len(event["wrongWords"].([]any)) != 1 || objAt(r.body, "days", 0)["level"] != "milestone" {
		t.Fatal("published paper did not match its score")
	}
	if _, err := e.pool.Exec(t.Context(), `WITH test AS (
 INSERT INTO book_tests(teacher_id,textbook_id,book_id,word_ids,unit_ids,requested_size,content_version)
 SELECT teacher_id,textbook_id,$2,ARRAY['fixture'],ARRAY[$3::text],1,'fixture' FROM students WHERE id=$1 RETURNING id)
 INSERT INTO book_test_takers(test_id,student_id,completed_at,correct_count,total_count)
 SELECT id,$1,$4,1,1 FROM test`, w.s1id, bookA, unitID, e.clock()); err != nil {
		t.Fatal(err)
	}
	r = p.get(v1 + "me/study-log")
	want(t, r, 200, "book test")
	for _, raw := range r.body["events"].([]any) {
		x := raw.(map[string]any)
		if x["type"] == "book_test" && x["bookId"] == bookA && x["correctCount"] == float64(1) {
			return
		}
	}
	t.Fatal("missing book score")
}
