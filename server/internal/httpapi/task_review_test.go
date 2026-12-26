package httpapi_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/migrate"
)

func TestLearningCalendarIgnoresViewsAndVisits(t *testing.T) {
	e := setup(t) // Deliberately run in a different server time zone.
	w := makeWorld(e)
	st := e.client()
	want(t, st.loginStudent(w.s1num, w.s1pw), 200, "login")
	monday := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	for _, day := range []int{0, -1} {
		want(t, st.post(v1+"me/readings", map[string]any{"unitId": unitID, "id": uuid.NewString(), "clientTs": monday.AddDate(0, 0, day)}), 204, "read")
	}
	if st.get(v1 + "me/garden").body["streak"] != float64(2) {
		t.Fatal("two learning days")
	}
	for _, activity := range []string{"S1_view", "FLASHCARD_self", "T2_view"} {
		if _, err := e.pool.Exec(t.Context(), `INSERT INTO attempts(id,student_id,unit_id,activity,context,correct,client_ts) VALUES(gen_random_uuid(),$1,$2,$3,'learn',true,$4)`, w.s1id, unitID, activity, monday.Add(75*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		offset time.Duration
		mood   string
		away   int
	}{{88*time.Hour - time.Second, "thirsty", 0}, {88 * time.Hour, "wilting", 1}} {
		e.setNow(monday.Add(tc.offset))
		want(t, st.loginStudent(w.s1num, w.s1pw), 200, "visit")
		g := st.get(v1 + "me/garden")
		if g.body["days"] != float64(2) || g.body["streak"] != float64(0) || g.body["mood"] != tc.mood {
			t.Fatal(g.body)
		}
		board := w.t1.get(v1 + "tasks")
		if len(board.body["inactive"].([]any)) != tc.away {
			t.Fatal("attendance diverged")
		}
		if tc.away == 1 {
			a := objAt(board.body, "inactive", 0)
			if a["studentId"] != w.s1id || a["missedDays"] != float64(3) || a["neverStarted"] != false {
				t.Fatal(a)
			}
		}
	}
}

func TestLeafBackfillOnlyInsertsMissingRowsInOneStatement(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	if _, err := e.pool.Exec(t.Context(), `INSERT INTO word_states(student_id,word_id,unit_id,has_mastered_once)
 SELECT $1,$2::text||'-w00'||n,$2,true FROM generate_series(1,3)n`, w.s1id, unitID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(t.Context(), `CREATE TABLE backfill_checks (kind text);
 CREATE FUNCTION log_leaf() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO backfill_checks VALUES(TG_LEVEL); RETURN NEW; END $$;
 CREATE TRIGGER statements BEFORE INSERT ON leaf_awards FOR EACH STATEMENT EXECUTE FUNCTION log_leaf();
 CREATE TRIGGER rows BEFORE INSERT ON leaf_awards FOR EACH ROW EXECUTE FUNCTION log_leaf();`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := e.srv.RunBackfills(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	var statements, rows int
	if err := e.pool.QueryRow(t.Context(), `SELECT count(*) FILTER(WHERE kind='STATEMENT'),count(*) FILTER(WHERE kind='ROW') FROM backfill_checks`).Scan(&statements, &rows); err != nil || statements != 2 || rows != 3 {
		t.Fatalf("statements=%d rows=%d err=%v", statements, rows, err)
	}
}

func gradeSheet(n int) map[string]any {
	vals := []any{}
	for i := 0; i < n; i++ {
		v := "correct"
		if i == 0 {
			v = "wrong"
		}
		vals = append(vals, map[string]string{"spelling": v, "meaning": "correct", "pos": "correct"})
	}
	return map[string]any{"verdicts": vals}
}

func TestUnitPracticePromotionAndLateGrade(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st, other := e.client(), e.client()
	st.loginStudent(w.s1num, w.s1pw)
	other.loginStudent(w.s2num, w.s2pw)
	start := func() map[string]any {
		r := st.post(v1+"me/dictations/start", map[string]string{"unitId": unitID})
		want(t, r, 200, "start")
		return objAt(r.body, "items", 0)
	}
	want(t, st.post(v1+"me/dictations/start", map[string]string{"unitId": "missing"}), 404, "access")
	first := start()
	id := first["id"].(string)
	if first["selfCheck"] != true || start()["id"] != id {
		t.Fatal("resume")
	}
	check := v1 + "me/dictations/" + id + "/check"
	want(t, other.post(check, gradeSheet(13)), 404, "foreign")
	want(t, st.post(check, gradeSheet(1)), 400, "partial")
	for range 2 {
		want(t, st.post(check, gradeSheet(13)), 200, "check")
	}
	if len(w.t1.get(v1 + "dictations").body["items"].([]any)) != 0 {
		t.Fatal("practice in queue")
	}
	g := st.get(v1 + "me/garden")
	if g.body["days"] != float64(1) || g.body["leaves"] != float64(12) {
		t.Fatal(g.body)
	}
	e.setNow(e.clock().Add(time.Hour))
	id = start()["id"].(string)
	assign := func(dup bool) string {
		in := taskInput([]string{w.s1id}, "dictate")
		if dup {
			in["allowDuplicate"] = true
		}
		r := w.t1.post(v1+"tasks", in)
		want(t, r, 200, "assign")
		if objAt(objAt(r.body, "recipients", 0), "items", 0)["dictationIds"].([]any)[0] != id || r.body["done"] != float64(0) {
			t.Fatal("paper not reused or prior credit")
		}
		return v1 + "tasks/" + r.body["id"].(string)
	}
	a, b := assign(false), assign(true)
	if start()["selfCheck"] != false {
		t.Fatal("teacher must mark")
	}
	want(t, st.post(v1+"me/dictations/"+id+"/check", gradeSheet(13)), 409, "assigned")
	want(t, w.t1.patch(a, map[string]any{"cancel": true}), 200, "first withdrawn")
	e.setNow(e.clock().Add(time.Minute))
	want(t, st.post(v1+"me/dictations/"+id+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 20)}}), 200, "submit")
	e.setNow(e.clock().Add(time.Minute))
	want(t, w.t1.patch(b, map[string]any{"cancel": true}), 200, "second withdrawn")
	e.setNow(e.clock().Add(time.Hour))
	grade := gradeSheet(13)
	grade["comment"] = ""
	want(t, w.t1.post(v1+"dictations/"+id+"/publish", grade), 200, "grade")
	for _, path := range []string{b, b + "/report"} {
		r := w.t1.get(path)
		want(t, r, 200, "detail")
		item := objAt(objAt(r.body, "recipients", 0), "items", 0)
		if r.body["done"] != float64(1) || len(r.body["pendingMark"].([]any)) != 0 || item["marked"] != true || item["accuracy"] == nil || len(r.body["mistakes"].([]any)) != 1 {
			t.Fatal("late grade missing")
		}
	}
	if w.t1.get(a).body["done"] != float64(0) {
		t.Fatal("post-withdrawal credit")
	}
	for _, card := range w.t1.get(v1 + "tasks?scope=all").body["tasks"].([]any) {
		c := card.(map[string]any)
		if c["pendingMark"] != float64(0) || c["done"] == float64(1) && c["accuracy"] == nil {
			t.Fatal(c)
		}
	}
}

func TestLegacyDuplicatePapers(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st := e.client()
	st.loginStudent(w.s1num, w.s1pw)
	for i := range 2 {
		in := taskInput([]string{w.s1id}, "dictate")
		if i > 0 {
			in["allowDuplicate"] = true
		}
		want(t, w.t1.post(v1+"tasks", in), 200, "assign")
	}
	if err := migrate.DownTo(t.Context(), e.pool, 9); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(t.Context(), `WITH extra AS (INSERT INTO dictations(id,teacher_id,student_id,title,pace,words,created_at)
 SELECT gen_random_uuid(),teacher_id,student_id,title,pace,words,created_at+interval '1 second' FROM dictations RETURNING id)
 UPDATE task_papers SET dictation_id=(SELECT id FROM extra) WHERE task_id=(SELECT task_id FROM task_papers LIMIT 1)`); err != nil {
		t.Fatal(err)
	}
	if err := migrate.Up(t.Context(), e.pool); err != nil {
		t.Fatal(err)
	}
	papers := st.get(v1 + "me/dictations")
	if len(papers.body["items"].([]any)) != 1 {
		t.Fatal("duplicate open papers")
	}
	id := objAt(papers.body, "items", 0)["id"].(string)
	want(t, st.post(v1+"me/dictations/"+id+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 20)}}), 200, "hand in")
	for _, r := range []resp{st.get(v1 + "me/dictations"), w.t1.get(v1 + "dictations")} {
		if len(r.body["items"].([]any)) != 1 || objAt(r.body, "items", 0)["status"] != "submitted" {
			t.Fatal("orphan")
		}
	}
	board := w.t1.get(v1 + "tasks")
	if board.body["pendingMark"] != float64(1) {
		t.Fatal("double counted")
	}
	for _, v := range board.body["tasks"].([]any) {
		if v.(map[string]any)["done"] != float64(1) {
			t.Fatal("credit")
		}
	}
}

// Reproduce the review load on loopback, including repeated units and three
// attempts per question. Timing is logged, not asserted on shared CI hosts.
func TestTaskOverviewScale(t *testing.T) {
	e := setupWithTimezone(t, "../../../content", nil, "Asia/Shanghai")
	e.createTeacher("overview", "overview-pass")
	c := e.client()
	c.loginTeacher("overview", "overview-pass")
	conn, err := e.pool.Acquire(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	_, err = conn.Exec(t.Context(), `
 CREATE TEMP TABLE cohort AS SELECT i,gen_random_uuid() AS gid,id AS teacher FROM teachers CROSS JOIN generate_series(1,3)i;
 INSERT INTO student_groups(id,teacher_id,name) SELECT gid,teacher,'group'||i FROM cohort;
 CREATE TEMP TABLE pupils AS SELECT gid,teacher,gen_random_uuid() sid,(i-1)*50+n AS num FROM cohort CROSS JOIN generate_series(1,50)n;
 INSERT INTO students(id,teacher_id,student_number,display_name,password_hash,textbook_id)
 SELECT sid,teacher,'demo'||num,'demo'||num,'disabled','demo' FROM pupils;
 INSERT INTO student_group_members(group_id,student_id) SELECT gid,sid FROM pupils;
 CREATE TEMP TABLE tasks AS SELECT gen_random_uuid() tid,gid,teacher,n FROM cohort JOIN generate_series(1,40)n ON i=1+(n-1)%3;
 INSERT INTO learning_tasks(id,teacher_id,group_id,group_name,assigned_at,due_at)
 SELECT tid,teacher,gid,'demo','2026-11-28','2026-12-05' FROM tasks;
 INSERT INTO task_recipients(task_id,student_id,assigned_at) SELECT tid,sid,'2026-11-28' FROM tasks JOIN pupils USING(gid);
 INSERT INTO task_modules(task_id,unit_id,module,ordinal,version,word_ids)
 SELECT tid,'demo',module,ord,'v',ARRAY(SELECT 'w'||w FROM generate_series(1,13)w)
 FROM tasks CROSS JOIN unnest(ARRAY['learn','read','dictate']) WITH ORDINALITY AS m(module,ord);
 INSERT INTO attempts(id,student_id,word_id,unit_id,context,activity,correct,client_ts)
 SELECT gen_random_uuid(),sid,'w'||w,'demo',ctx,act,(num+w)%5<>0,'2026-11-29'::timestamptz+n*interval '1 minute'
 FROM pupils CROSS JOIN generate_series(1,13)w CROSS JOIN generate_series(1,3)n
 CROSS JOIN (VALUES('learn','S5_spell'),('unit_quiz','MC_word_meaning')) AS a(ctx,act);
 CREATE TEMP TABLE papers AS SELECT gen_random_uuid() did,teacher,tid,sid FROM tasks JOIN pupils USING(gid,teacher);
 INSERT INTO dictations(id,teacher_id,student_id,title,pace,words,created_at)
 SELECT did,teacher,sid,'demo','normal',(SELECT jsonb_agg(jsonb_build_object('wordId','w'||w)) FROM generate_series(1,13)w),'2026-11-28' FROM papers;
 INSERT INTO unit_papers(dictation_id,student_id,unit_id,version,part) SELECT did,sid,'demo','v',1 FROM papers;
 INSERT INTO task_papers(task_id,student_id,unit_id,part,dictation_id) SELECT tid,sid,'demo',1,did FROM papers;
 ANALYZE attempts; ANALYZE students; ANALYZE dictations; ANALYZE task_papers; ANALYZE task_modules; ANALYZE task_recipients; ANALYZE learning_tasks;`)
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"tasks", "tasks?scope=all", "tasks", "tasks", "tasks"} {
		start := time.Now()
		r := c.get(v1 + path)
		elapsed := time.Since(start)
		want(t, r, 200, "overview")
		t.Logf("%s %d bytes %v", path, len(r.raw), elapsed)
		if len(r.raw) >= 300000 || len(r.body["tasks"].([]any)) != 40 || len(r.body["weakWords"].([]any)) != 10 {
			t.Fatal("overview size")
		}
		for _, entry := range r.body["tasks"].([]any) {
			card := entry.(map[string]any)
			if card["total"] != float64(50) || card["inProgress"] != float64(50) || card["recipients"] != nil || len(card["attention"].([]any)) != 3 || card["accuracy"] != float64(80) {
				t.Fatal(card)
			}
		}
		if objAt(r.body, "weakWords", 0)["attempts"] != float64(300) {
			t.Fatal("overlapping events double counted")
		}
	}

	// The original roster has its 2,000 allocations. Also exercise a pupil in
	// every class with 4,000 missing assignments across the same 150 pupils.
	for _, allClasses := range []bool{false, true} {
		if allClasses {
			if _, err := conn.Exec(t.Context(), `INSERT INTO student_group_members(group_id,student_id) SELECT c.gid,p.sid FROM cohort c CROSS JOIN pupils p ON CONFLICT DO NOTHING`); err != nil {
				t.Fatal(err)
			}
		}
		start := time.Now()
		r := c.get(v1 + "students")
		want(t, r, 200, "student roster")
		t.Logf("students allClasses=%t %d bytes %v", allClasses, len(r.raw), time.Since(start))
		missing := 0
		for _, item := range r.body["items"].([]any) {
			missing += len(item.(map[string]any)["missingTaskIds"].([]any))
		}
		if len(r.body["items"].([]any)) != 150 || len(r.raw) >= 300000 || (!allClasses && missing != 0) || (allClasses && missing != 4000) {
			t.Fatalf("missing=%d bytes=%d", missing, len(r.raw))
		}
	}
}

func TestMissingClassTasksForLateJoiner(t *testing.T) {
	e := setupWithTimezone(t, "../../../content", nil, "Asia/Shanghai")
	w := makeWorld(e)
	group := w.t1.post(v1+"groups", map[string]string{"name": "demo-two"})
	want(t, group, 201, "second class")
	second := group.body["id"].(string)
	join := func(g, id string) {
		want(t, w.t1.post(v1+"groups/"+g+"/members", map[string]any{"add": []string{id}}), 200, "join")
	}
	join(second, w.s1id)
	assign := func(group, day string) string {
		b := taskInput(nil, "read")
		b["studentIds"] = []string{w.s1id}
		b["groupId"] = group
		b["dueDate"] = day
		r := w.t1.post(v1+"tasks", b)
		want(t, r, 200, "class task")
		return r.body["id"].(string)
	}
	endsToday := assign(w.group1, "2026-12-01")
	later := assign(second, "2026-12-03")
	withdrawn := assign(second, "2026-12-02")
	want(t, w.t1.patch(v1+"tasks/"+withdrawn, map[string]bool{"cancel": true}), 200, "cancel")
	want(t, w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read")), 200, "individual task")
	late, _ := studentWithBooks(e, w.t1, "late-two", bookA)
	join(w.group1, late)
	join(second, late)
	assertMissing := func(expected ...string) {
		t.Helper()
		r := w.t1.get(v1 + "students?groupId=" + w.group1)
		want(t, r, 200, "roster")
		if len(r.body["items"].([]any)) != 2 {
			t.Fatal("roster size")
		}
		for _, entry := range r.body["items"].([]any) {
			pupil := entry.(map[string]any)
			got := pupil["missingTaskIds"].([]any)
			if pupil["id"] == w.s1id && len(got) == 0 {
				continue
			}
			if pupil["id"] != late || len(got) != len(expected) {
				t.Fatalf("unexpected missing tasks %v", got)
			}
			for i, id := range expected {
				if got[i] != id {
					t.Fatalf("missing tasks %v", got)
				}
			}
		}
	}
	assertMissing(endsToday, later)
	want(t, w.t2.get(v1+"students?groupId="+w.group1), 404, "other class")
	foreign := w.t2.get(v1 + "students")
	if len(foreign.body["items"].([]any)) != 1 || len(objAt(foreign.body, "items", 0)["missingTaskIds"].([]any)) != 0 {
		t.Fatal("other teacher")
	}
	e.setNow(time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC))
	assertMissing(later)
	want(t, w.t1.post(v1+"tasks/"+later+"/recipients", map[string]any{"groupId": second, "studentIds": []string{late}}), 200, "offer")
	assertMissing()
}
