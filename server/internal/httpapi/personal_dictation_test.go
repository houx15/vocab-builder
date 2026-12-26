package httpapi_test

import (
	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/migrate"
	"reflect"
	"testing"
	"time"
)

func TestPersonalFrozenPapers(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	b, pw := studentWithBooks(e, w.t1, "3512", bookA)
	c, _ := studentWithBooks(e, w.t1, "3513", bookA)
	add := func(id string, n int) {
		if _, err := e.pool.Exec(t.Context(), `INSERT INTO word_states(student_id,word_id,unit_id,needs_relearn) VALUES($1,$2::text||'-w00'||$3::int,$2,true)`, id, unitID, n); err != nil {
			t.Fatal(err)
		}
	}
	add(w.s1id, 1)
	add(b, 1)
	path := v1 + "personal-dictation"
	input := map[string]any{"requestId": uuid.NewString(), "studentIds": []string{w.s1id, b, c}, "count": 5, "shuffle": true, "pace": "slow"}
	preview := w.t1.post(path, input)
	want(t, preview, 200, "preview")
	want(t, w.t2.post(path, input), 404, "foreign")
	input["previewToken"] = preview.body["previewToken"]
	add(w.s1id, 2)
	want(t, w.t1.post(path, input), 409, "changed")
	delete(input, "previewToken")
	preview = w.t1.post(path, input)
	want(t, preview, 200, "refresh")
	sizes := map[string]int{w.s1id: 2, b: 1, c: 0}
	for _, v := range preview.body["items"].([]any) {
		r := v.(map[string]any)
		if len(r["words"].([]any)) != sizes[r["studentId"].(string)] {
			t.Fatal("weak count")
		}
	}
	input["previewToken"] = preview.body["previewToken"]
	published := w.t1.post(path, input)
	want(t, published, 200, "publish")
	if !reflect.DeepEqual(preview.body["items"], published.body["items"]) {
		t.Fatal("published order changed")
	}
	id := published.body["taskId"].(string)
	if w.t1.post(path, input).body["taskId"] != id {
		t.Fatal("retry")
	}
	task := v1 + "tasks/" + id
	detail := w.t1.get(task)
	want(t, detail, 200, "detail")
	papers := map[string]string{}
	for _, v := range detail.body["recipients"].([]any) {
		r := v.(map[string]any)
		papers[r["studentId"].(string)] = objAt(r, "items", 0)["dictationIds"].([]any)[0].(string)
	}
	if len(papers) != 2 || papers[c] != "" {
		t.Fatal("zero must be skipped")
	}
	st, other := e.client(), e.client()
	st.loginStudent(w.s1num, w.s1pw)
	other.loginStudent("3512", pw)
	want(t, st.get(v1+"me/dictations/"+papers[b]), 404, "sibling")
	want(t, st.get(v1+"me/tasks"), 200, "student")
	e.setNow(e.clock().Add(time.Minute))
	paper := papers[w.s1id]
	want(t, st.post(v1+"me/dictations/"+paper+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 20)}}), 200, "submit")
	e.setNow(e.clock().Add(time.Minute))
	want(t, w.t1.patch(task, map[string]bool{"cancel": true}), 200, "withdraw")
	want(t, other.get(v1+"me/dictations/"+papers[b]), 404, "withdrawn")
	want(t, st.get(v1+"me/dictations/"+paper), 200, "kept")
	grades := []any{}
	for _, g := range []string{"wrong", "correct"} {
		grades = append(grades, map[string]string{"spelling": g, "pos": "correct", "meaning": "correct"})
	}
	want(t, w.t1.post(v1+"dictations/"+paper+"/publish", map[string]any{"verdicts": grades, "comment": ""}), 200, "grade submitted")
	card := objAt(w.t1.get(v1+"tasks?view=history").body, "tasks", 0)
	if card["done"] != float64(1) || card["total"] != float64(2) || card["accuracy"] != float64(50) {
		t.Fatal(card)
	}
	report := w.t1.get(task + "/report?studentId=" + w.s1id)
	want(t, report, 200, "report")
	if objAt(report.body, "recipients", 0)["summary"].(map[string]any)["dictationTotal"] != float64(2) {
		t.Fatal("denominator")
	}
}

func TestPersonalAcrossBooksAndReissue(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	a, _ := studentWithBooks(e, w.t1, "3611", bookA, bookB)
	b, _ := studentWithBooks(e, w.t1, "3612", bookA)
	path := v1 + "personal-dictation"
	input := map[string]any{"studentIds": []string{a, b}, "requestId": uuid.NewString(), "count": 5, "shuffle": false, "pace": "normal"}
	preview := w.t1.post(path, input)
	want(t, preview, 200, "empty preview")
	if len(preview.body["items"].([]any)) != 2 {
		t.Fatal("missing skipped pupils")
	}
	input["previewToken"] = preview.body["previewToken"]
	want(t, w.t1.post(path, input), 400, "nobody eligible")
	seed := func(id, unit string, n int) {
		if _, err := e.pool.Exec(t.Context(), `INSERT INTO word_states(student_id,unit_id,word_id,needs_relearn) VALUES($1,$2,$2::text||'-w00'||$3::int,true)`, id, unit, n); err != nil {
			t.Fatal(err)
		}
	}
	seed(a, unitID, 1)
	seed(a, unitB1, 3)
	seed(b, unitB1, 2)
	delete(input, "previewToken")
	preview = w.t1.post(path, input)
	want(t, preview, 200, "two books")
	input["previewToken"] = preview.body["previewToken"]
	pub := w.t1.post(path, input)
	want(t, pub, 200, "publish both")
	id := pub.body["taskId"].(string)
	if e.count("SELECT count(*) FROM task_papers WHERE task_id=$1", id) != 2 || e.count("SELECT count(DISTINCT dictation_id) FROM task_papers WHERE task_id=$1", id) != 1 {
		t.Fatal("one shared physical paper across two units")
	}
	if e.count("SELECT count(*) FROM task_recipients WHERE task_id=$1", id) != 1 {
		t.Fatal("book access")
	}
	if e.count(`SELECT count(*) FROM dictations d WHERE id IN (SELECT dictation_id FROM task_papers WHERE task_id=$1) AND words->0->>'wordId'=$2`, id, unitID+"-w001") != 1 {
		t.Fatal("unstable order")
	}
	seed(a, unitID, 2)
	seed(b, unitID, 3)
	for range 2 {
		detail := w.t1.post(v1+"tasks/"+id+"/recipients", map[string]any{"studentIds": []string{a, b}})
		want(t, detail, 200, "reissue")
		if len(detail.body["recipients"].([]any)) != 2 || len(objAt(detail.body, "recipients", 0)["items"].([]any)) != 1 {
			t.Fatal("duplicate module")
		}
	}
	if e.count("SELECT count(*) FROM dictations WHERE student_id=$1 AND jsonb_array_length(words)=2", a) != 1 || e.count("SELECT count(*) FROM dictations WHERE student_id=$1", b) != 1 {
		t.Fatal("paper replaced")
	}
}

// Exercise 14 -> current with real old links, a standalone paper, a class
// transfer and one late receipt credited to two overlapping assignments.
func TestPersonalUpgradeKeepsHistory(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	ctx := t.Context()
	if err := fixtureDownTo(ctx, e.pool, 14); err != nil {
		t.Fatal(err)
	}
	midnight := time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC)
	e.setNow(midnight.Add(-time.Minute))
	old := uuid.NewString()
	_, err := e.pool.Exec(ctx, `INSERT INTO dictations(id,teacher_id,student_id,title,pace,words,created_at)
 SELECT $1,teacher_id,id,'旧卷','normal',jsonb_build_array(jsonb_build_object('wordId',$2::text||'-w001','unitId',$2,'text','sample','zh','示例','pos','')),$3 FROM students WHERE id=$4`, old, unitID, e.clock(), w.s1id)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, student := range []string{w.s1id, w.s1id, w.s2id} {
		id := uuid.NewString()
		ids = append(ids, id)
		_, err = e.pool.Exec(ctx, `WITH t AS (INSERT INTO learning_tasks(id,teacher_id,assigned_at,due_at,group_id)
 SELECT $1,teacher_id,$2,$3,CASE WHEN id=$4 THEN $5::uuid END FROM students WHERE id=$6 RETURNING id),
 m AS (INSERT INTO task_modules SELECT id,$7,'read',0,'v1','{}' FROM t)
 INSERT INTO task_recipients SELECT id,$6,$2,'' FROM t`, id, e.clock(), midnight, w.s1id, w.group1, student, unitID)
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := migrate.Up(ctx, e.pool); err != nil {
		t.Fatal(err)
	}
	st := e.client()
	st.loginStudent(w.s1num, w.s1pw)
	want(t, st.get(myDicts+"/"+old), 200, "old standalone")
	want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"remove": []string{w.s1id}}), 200, "transfer")
	e.setNow(midnight.Add(2 * time.Minute))
	want(t, st.post(v1+"me/readings", map[string]any{"id": uuid.NewString(), "unitId": unitID, "clientTs": midnight.Add(time.Second)}), 204, "late")
	want(t, st.post(v1+"me/study-time", map[string]any{"taskId": ids[0], "part": "read", "start": midnight.Add(-time.Second), "end": midnight}), 200, "old task")
	for _, id := range ids[:2] {
		report := w.t1.get(v1 + "tasks/" + id + "/report?studentId=" + w.s1id)
		want(t, report, 200, "old task")
		summary := objAt(report.body, "recipients", 0)["summary"].(map[string]any)
		if summary["seconds"] != nil || summary["readUnits"] != float64(1) {
			t.Fatal("old task altered")
		}
	}
	want(t, w.t1.get(v1+"tasks/"+ids[2]), 404, "second teacher")
	board := w.t1.get(v1 + "tasks?view=history")
	if len(board.body["tasks"].([]any)) != 2 || objAt(board.body, "tasks", 0)["onTime"] != float64(0) {
		t.Fatal("late or roster")
	}
}
