package httpapi_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/migrate"
)

func TestPublishPreviewAndReplay(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	late, _ := studentWithBooks(e, w.t1, "late003", bookA)
	members := v1 + "groups/" + w.group1 + "/members"
	want(t, w.t1.post(members, map[string]any{"add": []string{late}}), 200, "new classmate")
	input := taskInput([]string{w.s1id}, "read", "dictate")
	input["groupId"] = w.group1
	pair := doublePost(w.t1, v1+"tasks", input)
	for _, r := range pair {
		want(t, r, 200, "publish")
		if r.body["total"] != float64(1) || objAt(r.body, "recipients", 0)["studentId"] != w.s1id {
			t.Fatal("unseen pupil added")
		}
	}
	if !reflect.DeepEqual(pair[0].body, pair[1].body) || e.count("SELECT count(*) FROM learning_tasks") != 1 || e.count("SELECT count(*) FROM dictations") != 1 {
		t.Fatal("duplicate publish")
	}
	id := pair[0].body["id"].(string)
	origStudentIds := input["studentIds"]
	input["studentIds"] = []string{late}
	changed := w.t1.post(v1+"tasks", input)
	want(t, changed, 409, "reused key changed input")
	if changed.body["code"] != "request_changed" {
		t.Fatalf("expected request_changed, got %v", changed.body)
	}
	existing, ok := changed.body["existingTask"].(map[string]any)
	if !ok || existing["id"] != id {
		t.Fatalf("request_changed must return existingTask with id %s, got %v", id, changed.body["existingTask"])
	}
	// Changing back to the original payload with the same requestId returns the original task (no duplicate)
	input["studentIds"] = origStudentIds
	replayed := w.t1.post(v1+"tasks", input)
	want(t, replayed, 200, "changed back replays existing task")
	if replayed.body["id"] != id || e.count("SELECT count(*) FROM learning_tasks") != 1 {
		t.Fatal("changed back created duplicate task")
	}
	input["studentIds"] = []string{late}
	other := taskInput([]string{w.s2id}, "read")
	other["requestId"] = input["requestId"]
	foreign := w.t2.post(v1+"tasks", other)
	want(t, foreign, 200, "separate teacher key")
	if foreign.body["id"] == id {
		t.Fatal("foreign replay")
	}
	want(t, w.t1.post(members, map[string]any{"remove": []string{late}}), 200, "moved away")
	input["requestId"] = uuid.NewString()
	for _, r := range []resp{w.t1.post(v1+"tasks", input), w.t1.post(v1+"tasks/"+id+"/recipients", map[string]any{"groupId": w.group1, "studentIds": []string{late}})} {
		want(t, r, 409, "roster changed")
		if r.body["code"] != "roster_changed" || !strings.Contains(r.body["message"].(string), "学生late003") || objAt(r.body, "fieldErrors", 0)["code"] != "left_group" {
			t.Fatal("missing named reason")
		}
	}
	if e.count("SELECT count(*) FROM task_recipients WHERE student_id=$1", late) != 0 {
		t.Fatal("stale enrollment")
	}
	delete(input, "studentIds")
	want(t, w.t1.post(v1+"tasks", input), 400, "no preview")
}

func TestMigratedWithdrawalEitherEntry(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	second, _ := studentWithBooks(e, w.t1, "legacy002", bookA)
	ctx := t.Context()
	if err := migrate.DownTo(ctx, e.pool, 8); err != nil {
		t.Fatal(err)
	}

	for _, sid := range []string{w.s1id, second} {
		if _, err := e.pool.Exec(ctx, "INSERT INTO student_assignments(student_id,unit_id,assigned_by) SELECT id,$2,teacher_id FROM students WHERE id=$1", sid, unitID); err != nil {
			t.Fatal(err)
		}
	}
	if err := migrate.Up(ctx, e.pool); err != nil {
		t.Fatal(err)
	}
	r := w.t1.get(v1 + "tasks")
	want(t, r, 200, "migrated tasks")
	if len(r.body["tasks"].([]any)) != 2 {
		t.Fatal("legacy fixture")
	}
	want(t, w.t1.del(v1+"students/"+w.s1id+"/assignments/"+unitID), 204, "withdraw from pupil")
	r = w.t1.get(v1 + "tasks")
	if len(r.body["tasks"].([]any)) != 1 {
		t.Fatal("still active")
	}
	task := v1 + "tasks/" + objAt(r.body, "tasks", 0)["id"].(string)
	want(t, w.t2.patch(task, map[string]bool{"cancel": true}), 404, "foreign")
	want(t, w.t1.patch(task, map[string]bool{"cancel": true}), 200, "withdraw from overview")
	if e.count("SELECT count(*) FROM student_assignments") != 0 || e.count("SELECT count(*) FROM learning_tasks WHERE legacy AND cancelled_at IS NOT NULL") != 2 {
		t.Fatal("views diverged")
	}
}

func TestClassGrantPreviewAndSources(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	direct, _ := studentWithBooks(e, w.t1, "extra001", bookA, bookB)
	only, _ := studentWithBooks(e, w.t1, "extra002", bookA)
	want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"add": []string{direct, only}}), 200, "join")
	second := w.t1.post(v1+"groups", map[string]string{"name": "demo-second"}).body["id"].(string)
	want(t, w.t1.post(v1+"groups/"+second+"/members", map[string]any{"add": []string{w.s1id}}), 200, "overlap")
	path := v1 + "book-access"
	b := map[string]any{"action": "grant", "groupId": w.group1, "bookIds": []string{bookB}}
	want(t, w.t1.post(path, b), 200, "first grant")
	b["action"] = "revoke"
	b["preview"] = true
	p := w.t1.post(path, b)
	want(t, p, 200, "first preview")
	want(t, w.t2.post(path, b), 404, "foreign preview")
	want(t, w.t1.post(path, map[string]any{"action": "grant", "groupId": second, "bookIds": []string{bookB}}), 200, "second source")
	b["preview"] = false
	b["confirm"] = p.body["effects"]
	want(t, w.t1.post(path, b), 409, "stale preview")
	b["preview"] = true
	p = w.t1.post(path, b)
	want(t, p, 200, "preview again")
	if len(p.body["effects"].([]any)) != 3 {
		t.Fatal("preview roster")
	}
	for _, v := range p.body["effects"].([]any) {
		x := v.(map[string]any)
		sid := x["studentId"]
		if x["losesAccess"] != (sid == only) || x["direct"] != (sid == direct) || (sid == w.s1id && x["otherGroupIds"].([]any)[0] != second) {
			t.Fatal(x)
		}
	}
	if e.count("SELECT count(*) FROM book_grants WHERE book_id=$1", bookB) != 3 {
		t.Fatal("preview mutated grants")
	}
	b["confirm"] = p.body["effects"]
	b["preview"] = false
	want(t, w.t1.post(path, b), 200, "confirm")
	if e.count("SELECT count(*) FROM book_grants WHERE book_id=$1 AND student_id IN ($2,$3)", bookB, direct, w.s1id) != 2 || e.count("SELECT count(*) FROM book_grants WHERE student_id=$1 AND book_id=$2", only, bookB) != 0 {
		t.Fatal("wrong access")
	}
	b["includeShared"] = true
	b["preview"] = true
	p = w.t1.post(path, b)
	want(t, p, 200, "override preview")
	b["preview"] = false
	b["confirm"] = p.body["effects"]
	want(t, w.t1.post(path, b), 200, "explicit override")
	if e.count("SELECT count(*) FROM book_grants WHERE book_id=$1", bookB) != 0 {
		t.Fatal("override failed")
	}
}

func TestBulkStudentRevokePreservesOtherClassGrant(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	classB := w.t1.post(v1+"groups", map[string]string{"name": "demo-class-b"}).body["id"].(string)
	want(t, w.t1.post(v1+"groups/"+classB+"/members", map[string]any{"add": []string{w.s1id}}), 200, "join class B")
	directOnly, _ := studentWithBooks(e, w.t1, "direct001", bookA, bookB)
	path := v1 + "book-access"
	// Grant bookB to s1 via class B only
	want(t, w.t1.post(path, map[string]any{"action": "grant", "groupId": classB, "bookIds": []string{bookB}}), 200, "grant via class B")

	// Direct revoke by studentIds without preview/confirm is rejected (no unguarded bypass)
	want(t, w.t1.post(path, map[string]any{"action": "revoke", "studentIds": []string{w.s1id, directOnly}, "bookIds": []string{bookB}}), 409, "direct revoke blocked")

	// Preview by studentIds shows s1 keeps bookB from class B while directOnly loses it
	prev := w.t1.post(path, map[string]any{"action": "revoke", "studentIds": []string{w.s1id, directOnly}, "bookIds": []string{bookB}, "preview": true})
	want(t, prev, 200, "studentIds preview")
	effects := prev.body["effects"].([]any)
	if len(effects) != 2 {
		t.Fatalf("expected 2 effects, got %d", len(effects))
	}
	for _, raw := range effects {
		ef := raw.(map[string]any)
		if ef["studentId"] == w.s1id {
			if ef["losesAccess"] != false || len(ef["otherGroupIds"].([]any)) != 1 || ef["otherGroupIds"].([]any)[0] != classB {
				t.Fatalf("expected s1 to keep class B grant: %v", ef)
			}
		} else if ef["studentId"] == directOnly {
			if ef["losesAccess"] != true {
				t.Fatalf("expected directOnly to lose bookB: %v", ef)
			}
		}
	}

	// Confirm without includeShared: directOnly loses bookB, s1 KEEPS class B's grant
	want(t, w.t1.post(path, map[string]any{
		"action":     "revoke",
		"studentIds": []string{w.s1id, directOnly},
		"bookIds":    []string{bookB},
		"preview":    false,
		"confirm":    effects,
	}), 200, "studentIds confirm default")
	if e.count("SELECT count(*) FROM book_grants WHERE student_id=$1 AND book_id=$2", w.s1id, bookB) != 1 {
		t.Fatal("class B grant was wrongly deleted")
	}
	if e.count("SELECT count(*) FROM book_grants WHERE student_id=$1 AND book_id=$2", directOnly, bookB) != 0 {
		t.Fatal("direct-only grant should be revoked")
	}

	// Explicit includeShared preview + confirm removes s1's class B grant too
	prevShared := w.t1.post(path, map[string]any{"action": "revoke", "studentIds": []string{w.s1id}, "bookIds": []string{bookB}, "preview": true, "includeShared": true})
	want(t, prevShared, 200, "includeShared preview")
	want(t, w.t1.post(path, map[string]any{
		"action":        "revoke",
		"studentIds":    []string{w.s1id},
		"bookIds":       []string{bookB},
		"preview":       false,
		"includeShared": true,
		"confirm":       prevShared.body["effects"],
	}), 200, "includeShared confirm")
	if e.count("SELECT count(*) FROM book_grants WHERE student_id=$1 AND book_id=$2", w.s1id, bookB) != 0 {
		t.Fatal("includeShared confirm did not remove grant")
	}
}

func TestDuplicateTask24hAndAuthUserHeader(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)

	// Gate 1: Every authenticated response names its account in X-Auth-User (including 200 and 403)
	me := w.t1.get(v1 + "auth/me")
	want(t, me, 200, "teacher me")
	teacherID := me.body["user"].(map[string]any)["id"].(string)
	tasksRes := w.t1.get(v1 + "tasks")
	want(t, tasksRes, 200, "teacher tasks")
	if got := tasksRes.header.Get("X-Auth-User"); got != "teacher:"+teacherID {
		t.Fatalf("expected X-Auth-User teacher:%s, got %q", teacherID, got)
	}
	st := e.client()
	want(t, st.loginStudent(w.s1num, w.s1pw), 200, "student login")
	forbidden := st.get(v1 + "tasks")
	want(t, forbidden, 403, "student cannot read teacher tasks")
	if got := forbidden.header.Get("X-Auth-User"); got != "student:"+w.s1id {
		t.Fatalf("expected X-Auth-User student:%s on 403, got %q", w.s1id, got)
	}

	// Gate 3: Identical task within 24h with a brand-new requestId (simulating page reload) returns 409 duplicate_task + existingTask
	first := taskInput([]string{w.s1id}, "read", "learn")
	first["groupId"] = w.group1
	r1 := w.t1.post(v1+"tasks", first)
	want(t, r1, 200, "first publish")
	firstID := r1.body["id"].(string)

	reloaded := taskInput([]string{w.s1id}, "read", "learn")
	reloaded["groupId"] = w.group1
	rDup := w.t1.post(v1+"tasks", reloaded)
	want(t, rDup, 409, "duplicate within 24h")
	if rDup.body["code"] != "duplicate_task" {
		t.Fatalf("expected duplicate_task, got %v", rDup.body)
	}
	existing, ok := rDup.body["existingTask"].(map[string]any)
	if !ok || existing["id"] != firstID {
		t.Fatalf("duplicate_task must return existingTask id=%s, got %v", firstID, rDup.body["existingTask"])
	}
	if e.count("SELECT count(*) FROM learning_tasks") != 1 {
		t.Fatal("duplicate_task created a second task")
	}

	// Explicit allowDuplicate: true creates a second task cleanly
	reloaded["requestId"] = uuid.NewString()
	reloaded["allowDuplicate"] = true
	rSecond := w.t1.post(v1+"tasks", reloaded)
	want(t, rSecond, 200, "explicit second task")
	if rSecond.body["id"] == firstID || e.count("SELECT count(*) FROM learning_tasks") != 2 {
		t.Fatal("allowDuplicate did not create second task")
	}
}

func TestClassErrorsAndTaskGrid(t *testing.T) {
	e := setupWithTimezone(t, "../../../content", nil, "Asia/Shanghai")
	w := makeWorld(e)
	second := w.t1.post(v1+"groups", map[string]string{"name": "demo-second"}).body["id"].(string)
	sid, pw := studentWithBooks(e, w.t1, "grid001", bookA)
	want(t, w.t1.post(v1+"groups/"+second+"/members", map[string]any{"add": []string{sid}}), 200, "second group")
	assign := func(group, id string) string {
		b := taskInput([]string{id}, "learn")
		b["groupId"] = group
		r := w.t1.post(v1+"tasks", b)
		want(t, r, 200, "assign")
		return r.body["id"].(string)
	}
	firstID := assign(w.group1, w.s1id)
	secondID := assign(second, sid)
	st := e.client()
	st.loginStudent("grid001", pw)
	e.setNow(e.clock().AddDate(0, 0, 1))
	want(t, st.post(v1+"me/attempts:batch", quizBatch(e.clock(), true)), 200, "answers")
	for _, tc := range []struct {
		group, day string
		errors     int
	}{{w.group1, "2026-12-02", 0}, {second, "2026-12-01", 0}, {second, "2026-12-02", 1}} {
		path := v1 + "tasks?groupId=" + tc.group + "&to=" + tc.day
		r := w.t1.get(path)
		want(t, r, 200, "class summary")
		if len(r.body["tasks"].([]any)) != 1 || len(r.body["weakWords"].([]any)) != tc.errors {
			t.Fatal("class/date leak")
		}
		want(t, w.t2.get(path), 404, "foreign class")
	}
	for _, id := range []string{firstID, secondID} {
		path := v1 + "tasks/" + id + "/units/" + unitID + "/words"
		want(t, w.t2.get(path), 404, "foreign grid")
		want(t, st.get(path), 403, "teacher only")
		r := w.t1.get(path)
		want(t, r, 200, "word grid")
		if len(r.body["rows"].([]any)) != 1 || len(r.body["words"].([]any)) != 13 {
			t.Fatal("wrong roster or unit")
		}
		row := objAt(r.body, "rows", 0)
		if id == firstID && (row["studentId"] != w.s1id || row["masteredCount"] != float64(0)) || id == secondID && (row["studentId"] != sid || row["masteredCount"] != float64(13)) {
			t.Fatal("wrong mastery")
		}
	}
}
