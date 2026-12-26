package httpapi_test

import (
	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/migrate"
	"testing"
	"time"
)

func TestTeacherStudyIntervals(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st := e.client()
	st.loginStudent(w.s1num, w.s1pw)
	midnight := time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC)
	e.setNow(midnight.Add(-time.Minute))
	id := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read")).body["id"].(string)
	url := v1 + "tasks/" + id + "/report?studentId=" + w.s1id
	summary := func() map[string]any { return objAt(w.t1.get(url).body, "recipients", 0)["summary"].(map[string]any) }
	if summary()["seconds"] != nil {
		t.Fatal("invented time")
	}
	e.setNow(midnight.Add(time.Minute))
	body := map[string]any{"start": midnight.Add(-5 * time.Second), "end": midnight.Add(5 * time.Second), "part": "read", "taskId": id}
	for range 2 {
		want(t, st.post(v1+"me/study-time", body), 200, "late repeat")
	}
	delete(body, "taskId")
	want(t, st.post(v1+"me/study-time", body), 200, "other tab")
	if summary()["seconds"] != float64(10) {
		t.Fatal("overlap")
	}
	path := v1 + "students/" + w.s1id + "/overview"
	profile := w.t1.get(path)
	want(t, profile, 200, "profile")
	if len(profile.body["time"].([]any)) != 2 || objAt(profile.body, "time", 0)["seconds"] != float64(5) || profile.body["daysLearned"] != float64(0) {
		t.Fatal("day split")
	}
	want(t, w.t2.get(path), 404, "foreign")
	body["end"] = midnight.Add(time.Hour)
	want(t, st.post(v1+"me/study-time", body), 400, "future")
	body["end"] = midnight.Add(time.Second)
	body["taskId"] = uuid.NewString()
	want(t, st.post(v1+"me/study-time", body), 404, "foreign task")
}
func TestDeskHistoryAndMembership(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	sid, _ := studentWithBooks(e, w.t1, "3321", bookB)
	members := v1 + "groups/" + w.group1 + "/members"
	add := map[string]any{"add": []string{sid}}
	want(t, w.t1.post(members, add), 409, "no common book")
	want(t, w.t1.post(v1+"tasks", taskInput([]string{sid}, "learn")), 409, "no implicit grant")
	selection := map[string]any{"studentIds": []string{w.s1id, sid}}
	r := w.t1.post(v1+"books/common", selection)
	want(t, r, 200, "intersection")
	if len(r.body["missing"].([]any)) != 2 || len(r.body["bookIds"].([]any)) != 0 {
		t.Fatal("intersection")
	}
	want(t, w.t2.post(v1+"books/common", selection), 404, "foreign")
	group := v1 + "groups/" + w.group1 + "/overview"
	want(t, w.t2.get(group), 404, "foreign group")
	want(t, w.t1.get(group), 200, "class")
}
func TestTeacherDeskPaging(t *testing.T) {
	e := setupWithTimezone(t, "../../../content", nil, "Asia/Shanghai")
	w := makeWorld(e)
	at := time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC)
	e.setNow(at.Add(-time.Hour))
	for _, date := range []string{"2026-12-05", "2026-12-01", "2026-12-03"} {
		b := taskInput([]string{w.s1id}, "read")
		b["dueDate"] = date
		b["groupId"] = w.group1
		want(t, w.t1.post(v1+"tasks", b), 200, "create")
	}
	e.setNow(at)
	path := v1 + "tasks?view=desk&limit=2"
	page := w.t1.get(path)
	want(t, page, 200, "page")
	if len(page.body["tasks"].([]any)) != 2 || objAt(page.body, "tasks", 0)["period"] != "active" {
		t.Fatal("active")
	}
	next := w.t1.get(path + "&cursor=" + page.body["nextCursor"].(string))
	if len(next.body["tasks"].([]any)) != 1 || objAt(next.body, "tasks", 0)["period"] != "recent" {
		t.Fatal("recent")
	}
	r := w.t1.get(v1 + "tasks?view=history&incomplete=true&studentId=" + w.s1id + "&groupId=" + w.group1 + "&assignedFrom=2026-12-01&assignedTo=2026-12-01&dueFrom=2026-12-03&dueTo=2026-12-03")
	if len(r.body["tasks"].([]any)) != 1 {
		t.Fatal("filters")
	}
	e.setNow(at.AddDate(0, 0, 7))
	w.t1.loginTeacher("teacher1", "password-one!")
	if len(w.t1.get(v1 + "tasks?view=desk").body["tasks"].([]any)) != 2 {
		t.Fatal("seventh day boundary")
	}
}

func TestUpgradeFromFourteen(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	ctx := t.Context()
	if err := fixtureDownTo(ctx, e.pool, 14); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{w.s1id, w.s2id} {
		if _, err := e.pool.Exec(ctx, `WITH old AS (INSERT INTO learning_tasks(id,teacher_id,assigned_at) SELECT gen_random_uuid(),teacher_id,now() FROM students WHERE id=$1 RETURNING id)
 INSERT INTO task_recipients(task_id,student_id,assigned_at) SELECT id,$1,now() FROM old`, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := migrate.Up(ctx, e.pool); err != nil {
		t.Fatal(err)
	}
	if e.count("SELECT count(*) FROM learning_tasks WHERE NOT timed") != 2 || e.count("SELECT count(*) FROM task_recipients") != 2 {
		t.Fatal("changed old tasks")
	}
}
func TestConcurrentPublishAndWithdraw(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	other := e.client()
	other.loginTeacher("teacher1", "password-one!")
	id, _ := studentWithBooks(e, w.t1, "3312", bookA, bookB)
	b := map[string]any{"action": "revoke", "preview": true, "studentIds": []string{id}, "bookIds": []string{bookA}}
	preview := other.post(v1+"book-access", b)
	want(t, preview, 200, "preview")
	b["confirm"] = preview.body["effects"]
	b["preview"] = false
	start := make(chan struct{})
	ch := make(chan int, 2)
	go func() { <-start; ch <- other.post(v1+"book-access", b).status }()
	go func() { <-start; ch <- w.t1.post(v1+"tasks", taskInput([]string{id}, "learn")).status }()
	close(start)
	x, y := <-ch, <-ch
	if !((x == 200 && y == 409) || (x == 409 && y == 200)) {
		t.Fatalf("race: %d %d", x, y)
	}
	if e.count("SELECT count(*) FROM task_recipients WHERE student_id=$1", id) != e.count("SELECT count(*) FROM book_grants WHERE student_id=$1 AND book_id=$2", id, bookA) {
		t.Fatal("ungranted assignment")
	}
}

func TestTeacherClassReportNumbers(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	b, pw := studentWithBooks(e, w.t1, "3402", bookA)
	c, _ := studentWithBooks(e, w.t1, "3403", bookA)
	members := v1 + "groups/" + w.group1 + "/members"
	want(t, w.t1.post(members, map[string]any{"add": []string{b, c}}), 200, "class")
	input := taskInput([]string{w.s1id, b, c}, "read", "dictate")
	input["groupId"] = w.group1
	r := w.t1.post(v1+"tasks", input)
	want(t, r, 200, "class task")
	id := r.body["id"].(string)
	var paper string
	for _, raw := range r.body["recipients"].([]any) {
		rec := raw.(map[string]any)
		if rec["studentId"] == w.s1id {
			paper = objAt(rec, "items", 1)["dictationIds"].([]any)[0].(string)
		}
	}
	st, other := e.client(), e.client()
	st.loginStudent(w.s1num, w.s1pw)
	other.loginStudent("3402", pw)
	e.setNow(e.clock().Add(time.Minute))
	for _, p := range []*client{st, other} {
		want(t, p.post(v1+"me/readings", map[string]any{"id": uuid.NewString(), "unitId": unitID, "clientTs": e.clock()}), 204, "read")
	}
	want(t, st.post(v1+"me/dictations/"+paper+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 20)}}), 200, "paper")
	want(t, w.t1.post(members, map[string]any{"remove": []string{c}}), 200, "move")
	group := w.t1.get(v1 + "groups/" + w.group1 + "/overview")
	want(t, group, 200, "overview")
	card := objAt(group.body, "latest", 0)
	if len(group.body["members"].([]any)) != 2 || card["total"] != float64(3) || card["done"] != float64(1) || card["accuracy"] != nil {
		t.Fatal("snapshot vs live")
	}
	done := 0
	for _, v := range card["pupils"].([]any) {
		done += int(v.(map[string]any)["done"].(float64))
	}
	if done != 3 {
		t.Fatal("2 read, 1 submitted")
	}
	verdicts := []any{}
	for i := range 13 {
		score := "correct"
		if i == 0 {
			score = "wrong"
		}
		verdicts = append(verdicts, map[string]string{"spelling": score, "pos": "correct", "meaning": "correct"})
	}
	want(t, w.t1.post(v1+"dictations/"+paper+"/publish", map[string]any{"verdicts": verdicts, "comment": ""}), 200, "grade")
	report := w.t1.get(v1 + "tasks/" + id + "/report?studentId=" + w.s1id)
	want(t, report, 200, "personal")
	summary := objAt(report.body, "recipients", 0)["summary"].(map[string]any)
	if summary["readUnits"] != float64(1) || summary["dictationCorrect"] != float64(12) || summary["dictationTotal"] != float64(13) || summary["dictationAccuracy"] != float64(1200)/13 {
		t.Fatal(summary)
	}
	profile := w.t1.get(v1 + "students/" + w.s1id + "/overview")
	if profile.body["daysLearned"] != float64(1) || len(objAt(profile.body, "calendar", 0)["completed"].([]any)) != 1 {
		t.Fatal("calendar")
	}
}
func TestCommonBookAllEntrypoints(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	sid, _ := studentWithBooks(e, w.t1, "3521", bookB)
	group := []string{w.group1}
	want(t, w.t1.patch(v1+"students/"+sid, map[string]any{"groupIds": group}), 409, "move")
	want(t, w.t1.post(v1+"students:import", map[string]any{"csv": "3599,演示\n", "confirm": true, "currentBookId": bookB, "groupIds": group}), 409, "import")
	want(t, w.t1.post(v1+"students", map[string]any{"studentNumber": "3533", "displayName": "演示", "groupIds": group, "bookIds": []string{bookB}}), 409, "create")
	want(t, w.t1.post(v1+"students:grantBooks", map[string]any{"studentIds": []string{sid}, "bookIds": []string{bookA}}), 200, "repair")
	want(t, w.t1.patch(v1+"students/"+sid, map[string]any{"groupIds": group}), 200, "move after repair")
	want(t, w.t1.post(v1+"book-access", map[string]any{"action": "revoke", "studentIds": []string{sid}, "preview": true, "bookIds": []string{bookA}}), 409, "class lost common book")
}

func TestLaterMemberNeedsTaskBook(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	want(t, w.t1.post(v1+"students:grantBooks", map[string]any{"studentIds": []string{w.s1id}, "bookIds": []string{bookB}}), 200, "both")
	input := taskInput([]string{w.s1id}, "read")
	input["groupId"] = w.group1
	task := w.t1.post(v1+"tasks", input)
	want(t, task, 200, "publish")
	sid, _ := studentWithBooks(e, w.t1, "3480", bookB)
	want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"add": []string{sid}}), 200, "join with B")
	want(t, w.t1.post(v1+"tasks/"+task.body["id"].(string)+"/recipients", map[string]any{"groupId": w.group1, "studentIds": []string{sid}}), 409, "cannot issue A")
	if e.count("SELECT count(*) FROM task_recipients WHERE student_id=$1", sid) != 0 {
		t.Fatal("partial issue")
	}
}
