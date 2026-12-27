package httpapi_test

import (
	"github.com/google/uuid"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestFixEraseWithTime(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	want(t, p.post(v1+"me/study-time", map[string]any{"part": "learn", "start": e.clock().Add(-time.Second), "end": e.clock()}), 200, "slice")
	want(t, w.t1.del(v1+"students/"+w.s1id+"?erase=true"), 204, "erase")
	if e.count("select count(*) from study_intervals") != 0 {
		t.Fatal("time remains")
	}
}
func TestFixClockAndReplay(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	task := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read")).body["id"].(string)
	e.setNow(e.clock().Add(time.Minute))
	for _, offset := range []time.Duration{2 * time.Hour, -2 * time.Hour} {
		end := e.clock().Add(offset)
		want(t, p.post(v1+"me/study-time", map[string]any{"taskId": task, "part": "read", "start": end.Add(-10 * time.Second), "end": end}), 200, "drift")
	}
	if e.count("select coalesce(sum(extract(epoch from end_at-start_at)),0)::int from study_intervals") != 10 {
		t.Fatal("drift or overlap")
	}
}
func TestFixInventedTime(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	for i := range 60 {
		start := e.clock().Add(-time.Hour + time.Duration(i)*20*time.Second)
		want(t, p.post(v1+"me/study-time", map[string]any{"part": "read", "start": start, "end": start.Add(20 * time.Second)}), 200, "arrival")
	}
	if e.count("select coalesce(sum(extract(epoch from end_at-start_at)),0)::int from study_intervals") > 20 {
		t.Fatal("invented time")
	}
}
func TestFixGapName(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	id, _ := studentWithBooks(e, w.t1, "5610", bookB)
	r := w.t1.post(v1+"tasks", taskInput([]string{id}, "read"))
	want(t, r, 409, "gap")
	msg := r.body["message"].(string)
	if !strings.Contains(msg, "5610") || !strings.Contains(msg, "学生") || !strings.Contains(msg, "上册") || strings.Contains(string(r.raw), bookA) {
		t.Fatal(msg)
	}
}
func TestFixLegacyWithdrawal(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	id, _ := studentWithBooks(e, w.t1, "5611", bookA, bookB)
	if _, err := e.pool.Exec(t.Context(), "INSERT INTO student_group_members(group_id,student_id) VALUES($1,$2)", w.group1, id); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(t.Context(), "DELETE FROM book_grants WHERE student_id=$1", w.s1id); err != nil {
		t.Fatal(err)
	}
	b := map[string]any{"action": "revoke", "studentIds": []string{id}, "bookIds": []string{bookB}, "preview": true}
	r := w.t1.post(v1+"book-access", b)
	want(t, r, 200, "legacy")
	b["preview"] = false
	b["confirm"] = r.body["effects"]
	want(t, w.t1.post(v1+"book-access", b), 200, "apply")
}
func TestFixGraduation(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	id, _ := studentWithBooks(e, w.t1, "5612", bookB)
	if _, err := e.pool.Exec(t.Context(), `INSERT INTO word_states(student_id,unit_id,word_id,graduated_at) VALUES($1,$2,$2::text||'-w001',now()),($1,$3,$3::text||'-w001',null)`, id, unitB1, unitB2); err != nil {
		t.Fatal(err)
	}
	r := w.t1.post(v1+"personal-dictation", map[string]any{"studentIds": []string{id}, "requestId": uuid.NewString(), "count": 5, "pace": "normal", "shuffle": false})
	want(t, r, 200, "preview")
	if len(objAt(r.body, "items", 0)["words"].([]any)) != 0 {
		t.Fatal("graduated duplicate")
	}
}
func TestFixProfileCard(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	id, _ := studentWithBooks(e, w.t1, "5613", bookA)
	want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"add": []string{id}}), 200, "add")
	b := taskInput([]string{w.s1id, id}, "read")
	b["groupId"] = w.group1
	want(t, w.t1.post(v1+"tasks", b), 200, "task")
	r := w.t1.get(v1 + "students/" + id + "/overview")
	want(t, r, 200, "profile")
	c := objAt(r.body, "tasks", 0)
	if c["total"] != float64(2) || c["period"] != "active" || c["own"] == nil {
		t.Fatal("narrowed card")
	}
}
func TestFixPublication(t *testing.T) {
	root := twoBookContent(t)
	if err := os.WriteFile(filepath.Join(root, "tb1", "publication.json"), []byte(`{"hiddenBooks":["tb1-g3b"],"hiddenUnits":[]}`), 0600); err != nil {
		t.Fatal(err)
	}
	e := setupContent(t, root)
	w := makeWorld(e)
	if len(catalogBooks(w.t1.get(v1+"content/units"))) != 1 {
		t.Fatal("sample on shelf")
	}
	want(t, w.t1.post(v1+"students:grantBooks", map[string]any{"studentIds": []string{w.s1id}, "bookIds": []string{bookB}}), 400, "hidden grant")
}

func TestFixBatchSelfStudy(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	id := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read")).body["id"].(string)
	start := e.clock()
	e.setNow(start.Add(72 * time.Hour))
	p.loginStudent(w.s1num, w.s1pw)
	w.t1.loginTeacher("teacher1", "password-one!")
	slices := []any{}
	for i := range 3 {
		slices = append(slices, map[string]any{"id": uuid.NewString(), "part": "read", "unitId": unitID, "durationMs": 10000, "ageMs": int((72 * time.Hour).Milliseconds()) - 10000*(i+1)})
	}
	body := map[string]any{"slices": slices}
	for range 2 {
		want(t, p.post(v1+"me/study-time/batch", body), 200, "offline")
		e.setNow(e.clock().Add(time.Second))
	}
	want(t, p.post(v1+"me/readings", map[string]any{"id": uuid.NewString(), "unitId": unitID, "clientTs": start.Add(30 * time.Second)}), 204, "reading")
	r := w.t1.get(v1 + "tasks/" + id + "/report?studentId=" + w.s1id)
	if objAt(r.body, "recipients", 0)["summary"].(map[string]any)["seconds"] != nil || e.count("SELECT sum(extract(epoch FROM end_at-start_at))::int FROM study_intervals") != 30 {
		t.Fatal("self-study must count once outside the task")
	}
}
func TestFixClassRankingAndPupil(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	b, pb := studentWithBooks(e, w.t1, "5521", bookA)
	c, pc := studentWithBooks(e, w.t1, "5522", bookA)
	want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"add": []string{b, c}}), 200, "add")
	in := taskInput([]string{w.s1id, b, c}, "learn")
	in["groupId"] = w.group1
	id := w.t1.post(v1+"tasks", in).body["id"].(string)
	for i, v := range [][2]string{{w.s1num, w.s1pw}, {"5521", pb}, {"5522", pc}} {
		p := e.client()
		p.loginStudent(v[0], v[1])
		want(t, p.post(v1+"me/attempts:batch", quizBatch(e.clock(), i == 0)), 200, "quiz")
		if i == 1 && lenOrZero(w.t1.get(v1 + "groups/" + w.group1 + "/overview").body["unitRanking"]) != 0 {
			t.Fatal("threshold")
		}
	}
	r := w.t1.get(v1 + "groups/" + w.group1 + "/overview")
	want(t, r, 200, "class")
	if lenOrZero(r.body["unitRanking"]) != 3 || objAt(r.body, "unitRanking", 1)["place"] != float64(1) || objAt(r.body, "unitRanking", 2)["place"] != float64(3) {
		t.Fatal("ties")
	}
	if _, err := e.pool.Exec(t.Context(), "INSERT INTO student_sprouts(student_id,kind) VALUES($1,'sprout3')", w.s1id); err != nil {
		t.Fatal(err)
	}
	o := w.t1.get(v1 + "students/" + w.s1id + "/overview")
	if o.body["sproutKind"] != "sprout3" || lenOrZero(o.body["weakWords"]) != 1 {
		t.Fatal("garden / bank")
	}
	rep := w.t1.get(v1 + "tasks/" + id + "/report?studentId=" + w.s1id)
	if objAt(rep.body, "recipients", 0)["summary"].(map[string]any)["sproutKind"] != "sprout3" {
		t.Fatal("wrong report sprout")
	}
	want(t, w.t1.patch(v1+"tasks/"+id, map[string]any{"rankEnabled": false}), 200, "disable")
	if lenOrZero(w.t1.get(v1 + "groups/" + w.group1 + "/overview").body["unitRanking"]) != 0 {
		t.Fatal("disabled")
	}
}
func lenOrZero(x any) int { v, _ := x.([]any); return len(v) }

func TestFixHiddenGrantFallback(t *testing.T) {
	root := twoBookContent(t)
	if err := os.WriteFile(filepath.Join(root, "tb1", "publication.json"), []byte(`{"hiddenBooks":["tb1-g3b"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	e := setupContent(t, root)
	w := makeWorld(e)
	ctx := t.Context()
	if _, err := e.pool.Exec(ctx, "INSERT INTO book_grants(student_id,book_id,granted_by,source) SELECT id,$2,teacher_id,'teacher' FROM students WHERE id=$1", w.s1id, bookB); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(ctx, "UPDATE students SET current_book_id=$2 WHERE id=$1", w.s1id, bookB); err != nil {
		t.Fatal(err)
	}
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	home := p.get(v1 + "me/home")
	want(t, home, 200, "visible fallback")
	if home.body["currentBookId"] != bookA || lenOrZero(home.body["books"]) != 1 {
		t.Fatal("wrong fallback")
	}
	if _, err := e.pool.Exec(ctx, "DELETE FROM book_grants WHERE student_id=$1 AND book_id=$2", w.s1id, bookA); err != nil {
		t.Fatal(err)
	}
	home = p.get(v1 + "me/home")
	want(t, home, 200, "empty")
	if home.body["currentBookId"] != "" || lenOrZero(home.body["books"]) != 0 {
		t.Fatal("sample")
	}
	if lenOrZero(objAt(w.t1.get(v1+"students").body, "items", 0)["books"]) != 0 {
		t.Fatal("teacher")
	}
	if e.count("SELECT count(*) FROM book_grants WHERE student_id=$1 AND book_id=$2", w.s1id, bookB) != 1 {
		t.Fatal("lost hidden grant")
	}
	want(t, p.post(v1+"me/readings", map[string]any{"id": uuid.NewString(), "unitId": unitB1, "clientTs": e.clock()}), 204, "queued reading from before hiding")
}

func TestFixTimingDoesNotBankIdleBetweenRequests(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	e.setNow(e.clock().Add(2 * time.Hour))
	for i := range 60 {
		x := map[string]any{"id": uuid.NewString(), "part": "learn", "durationMs": 20000, "ageMs": 3600000 - i*20000}
		want(t, p.post(v1+"me/study-time/batch", map[string]any{"slices": []any{x}}), 200, "backdated batch")
	}
	if e.count("SELECT coalesce(sum(extract(epoch from end_at-start_at)),0)::int FROM study_intervals") != 20 {
		t.Fatal("idle time spent in a burst")
	}
}
