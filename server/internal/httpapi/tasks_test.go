package httpapi_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

const v1 = "/api/v1/"

func taskInput(ids []string, modules ...string) map[string]any {
	return map[string]any{"requestId": uuid.NewString(), "studentIds": ids, "units": []any{map[string]any{"unitId": unitID, "modules": modules}}}
}

func objAt(m map[string]any, key string, i int) map[string]any {
	return m[key].([]any)[i].(map[string]any)
}

func TestTaskBoardAndReading(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st, other := e.client(), e.client()
	st.loginStudent(w.s1num, w.s1pw)
	other.loginStudent(w.s2num, w.s2pw)
	e.setNow(time.Date(2026, 3, 4, 15, 0, 0, 0, time.UTC))
	b := taskInput(nil, "read", "learn", "dictate")
	b["studentIds"] = []string{w.s1id}
	b["groupId"] = w.group1
	want(t, w.t2.post(v1+"tasks", b), 404, "foreign group")
	created := w.t1.post(v1+"tasks", b)
	want(t, created, 200, "create task")
	task := v1 + "tasks/" + created.body["id"].(string)
	due, _ := time.Parse(time.RFC3339, created.body["dueAt"].(string))
	if !due.Equal(time.Date(2026, 3, 12, 4, 0, 0, 0, time.UTC)) {
		t.Fatal(due)
	}
	want(t, w.t2.get(task), 404, "foreign task")
	want(t, w.t2.get(task+"/report"), 404, "foreign report")
	want(t, w.t2.get(v1+"students/"+w.s1id+"/report"), 404, "foreign pupil")
	want(t, other.get(task), 403, "wrong role")
	want(t, w.t1.post(task+"/recipients", map[string]any{"groupId": w.group1, "studentIds": []string{w.s2id}}), 404, "foreign recipient")
	if len(other.get(v1 + "me/tasks").body["tasks"].([]any)) != 0 {
		t.Fatal("foreign work")
	}
	receipt := func(at time.Time) map[string]any {
		return map[string]any{"id": uuid.NewString(), "unitId": unitID, "clientTs": at}
	}
	want(t, st.post(v1+"me/readings", receipt(e.clock().Add(-time.Minute))), 204, "prior reading")
	e.setNow(e.clock().Add(time.Hour))
	second := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read"))
	want(t, second, 200, "repeat unit")
	if second.body["done"] != float64(0) {
		t.Fatal("previous work counted")
	}
	e.setNow(due)
	late := receipt(due.Add(-time.Minute))
	for range 2 {
		want(t, st.post(v1+"me/readings", late), 204, "offline receipt")
	}
	var n int
	if err := e.pool.QueryRow(context.Background(), "SELECT count(*) FROM reading_receipts").Scan(&n); err != nil || n != 2 {
		t.Fatalf("receipts %d, %v", n, err)
	}
	mine := st.get(v1 + "me/tasks")
	want(t, mine, 200, "my tasks")
	if objAt(mine.body, "tasks", 0)["done"] != float64(1) || mine.body["reviewCount"] == nil {
		t.Fatal("missing credit or review")
	}
	a := w.t1.get(task)
	want(t, a, 200, "board")
	items := objAt(a.body, "recipients", 0)
	if objAt(items, "items", 0)["completedAt"] == nil || objAt(items, "items", 2)["total"] != float64(1) {
		t.Fatal("reading or paper missing")
	}
	if len(w.t1.get(v1 + "tasks").body["tasks"].([]any)) != 0 {
		t.Fatal("due midnight")
	}
	hist := w.t1.get(v1 + "tasks?from=2026-03-04&to=2026-03-04")
	want(t, hist, 200, "history")
	if objAt(hist.body, "tasks", 0)["done"] != float64(0) {
		t.Fatal("later credit in earlier period")
	}
	want(t, w.t1.get(v1+"tasks?from=2026-02-31"), 400, "bad date")
	want(t, w.t1.patch(task, map[string]any{"cancel": true}), 200, "cancel")
	paper := objAt(items, "items", 2)["dictationIds"].([]any)[0].(string)
	want(t, st.get(v1+"me/dictations/"+paper), 404, "withdrawn paper")
}

func quizBatch(at time.Time, miss bool) map[string]any {
	var attempts []any
	for i := 1; i <= 13; i++ {
		word := fmt.Sprintf("%s-w%03d", unitID, i)
		attempts = append(attempts, attempt(word, "learn", "S5_spell", true, 0, at), attempt(word, "unit_quiz", "MC_word_meaning", !miss || i != 1, 0, at))
	}
	return map[string]any{"attempts": attempts}
}

func TestTaskFirstAnswersPrivacyAndReports(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	var students []*client
	ids := []string{}
	for i := 0; i < 5; i++ {
		num := fmt.Sprintf("fixture%d", i)
		id, pw := studentWithBooks(e, w.t1, num, bookA)
		st := e.client()
		want(t, st.loginStudent(num, pw), 200, "login")
		students = append(students, st)
		ids = append(ids, id)
	}
	start := e.clock()
	first := w.t1.post(v1+"tasks", taskInput(ids, "learn"))
	want(t, first, 200, "task")
	id := first.body["id"].(string)
	rank := v1 + "me/tasks/" + id + "/units/" + unitID + "/ranking"
	outsider := e.client()
	outsider.loginStudent(w.s1num, w.s1pw)
	want(t, outsider.get(rank), 404, "not assigned")
	e.setNow(start.Add(time.Hour))
	secondIn := taskInput(ids, "learn")
	secondIn["allowDuplicate"] = true
	second := w.t1.post(v1+"tasks", secondIn)
	want(t, second, 200, "same unit")
	e.setNow(start.Add(3 * time.Hour))
	for i, st := range students {
		batch := quizBatch(start.Add(2*time.Hour), false)
		want(t, st.post(v1+"me/attempts:batch", batch), 200, "learn")
		if i == 2 && st.get(rank).body["visible"] != true {
			t.Fatal("three finishers should open ranking")
		}
		if i == 1 {
			r := st.get(rank)
			want(t, r, 200, "too few")
			if r.body["visible"] != false || r.body["accuracy"] == nil || r.body["place"] != nil || len(r.body["top"].([]any)) != 0 {
				t.Fatal("small cohort exposed")
			}
		}
	}
	wrong := attempt(unitID+"-w001", "unit_quiz", "MC_word_meaning", false, 0, start.Add(30*time.Minute))
	badSpell := attempt(unitID+"-w001", "learn", "S5_spell", false, 0, start.Add(30*time.Minute))
	badSpell["answer"] = "zzq"
	badSpell["responseMs"] = 1750
	for range 2 {
		want(t, students[0].post(v1+"me/attempts:batch", map[string]any{"attempts": []any{wrong, badSpell}}), 200, "late and repeated")
	}
	ranking := students[0].get(rank)
	want(t, ranking, 200, "ranking")
	if ranking.body["place"] != float64(5) || len(ranking.body["top"].([]any)) != 3 || ranking.body["change"] != nil || ranking.body["visible"] != true {
		t.Fatal(ranking.body)
	}
	for _, v := range ranking.body["top"].([]any) {
		row := v.(map[string]any)
		if !strings.HasPrefix(row["nickname"].(string), "学生fixture") || row["nickname"] == "学生fixture0" || row["studentId"] != nil || row["place"] != float64(1) {
			t.Fatal("ranking privacy")
		}
	}
	one := v1 + "tasks/" + id
	want(t, w.t1.patch(one, map[string]any{"note": "演示反馈", "studentId": ids[0]}), 200, "individual note")
	want(t, w.t1.patch(one, map[string]any{"note": "全班反馈"}), 200, "class note")
	r := w.t1.get(one + "/report?studentId=" + ids[0])
	want(t, r, 200, "pupil task report")
	recipient := objAt(r.body, "recipients", 0)
	stats := recipient["stats"].(map[string]any)
	if r.body["note"] != "全班反馈" || recipient["note"] != "演示反馈" || stats["responseMs"] != float64(1750) || stats["leaves"] != float64(13) || len(stats["words"].([]any)) != 13 || objAt(stats, "wrongWords", 0)["errors"] != float64(2) {
		t.Fatal(stats)
	}
	if objAt(stats, "wrongWords", 0)["spellings"].([]any)[0] != "zzq" {
		t.Fatal("misspelling missing")
	}
	board := w.t1.get(v1 + "tasks")
	want(t, board, 200, "summary")
	if objAt(board.body, "tasks", 0)["done"] != float64(5) || objAt(board.body, "tasks", 1)["done"] != float64(5) || objAt(board.body, "tasks", 0)["accuracy"] != float64(100) {
		t.Fatal("assignment boundaries")
	}
	if objAt(board.body, "weakWords", 0)["errors"] != float64(2) {
		t.Fatal("weak words")
	}
	pupil := w.t1.get(v1 + "students/" + ids[0] + "/report")
	want(t, pupil, 200, "pupil summary")
	if pupil.body["stats"].(map[string]any)["leaves"] != float64(13) {
		t.Fatal("overlapping assignments double-counted leaves")
	}
	want(t, w.t1.patch(one, map[string]any{"rankEnabled": false}), 200, "disable")
	if students[0].get(rank).body["visible"] != false {
		t.Fatal("disabled ranking")
	}
}

func TestGardenAndGrants(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	st := e.client()
	st.loginStudent(w.s1num, w.s1pw)
	garden := func() map[string]any { r := st.get(v1 + "me/garden"); want(t, r, 200, "garden"); return r.body }
	if g := garden(); g["sproutKind"] != nil || g["companion"] != "peach" || g["mood"] != "well" {
		t.Fatal(g)
	}
	want(t, st.put(v1+"me/sprout", map[string]string{"sproutKind": "sprout2"}), 204, "choose sprout")
	want(t, st.put(v1+"me/sprout", map[string]string{"sproutKind": "invalid"}), 400, "invalid sprout")
	want(t, st.post(v1+"me/attempts:batch", quizBatch(e.clock(), false)), 200, "practice")
	want(t, st.put(v1+"me/sprout", map[string]any{"sproutKind": "sprout1"}), 409, "blind overwrite refused")
	want(t, st.put(v1+"me/sprout", map[string]any{"sproutKind": "sprout1", "replace": true}), 204, "change sprout")
	if g := garden(); g["leaves"] != float64(13) || g["sproutKind"] != "sprout1" || g["days"] != float64(1) {
		t.Fatal(g)
	}
	if objAt(w.t1.get(v1+"students").body, "items", 0)["leaves"] != float64(13) {
		t.Fatal("missing leaf count")
	}
	e.setNow(e.clock().AddDate(0, 0, 2))
	if garden()["mood"] != "thirsty" {
		t.Fatal("one day")
	}
	e.setNow(e.clock().AddDate(0, 0, 2))
	if garden()["mood"] != "wilting" {
		t.Fatal("three days")
	}
	want(t, st.post(v1+"me/readings", map[string]any{"id": uuid.NewString(), "unitId": unitID, "clientTs": e.clock()}), 204, "return")
	if garden()["mood"] != "well" {
		t.Fatal("recovery")
	}
	access := v1 + "book-access"
	b := map[string]any{"groupId": w.group1, "bookIds": []string{bookB}, "action": "grant"}
	want(t, w.t2.post(access, b), 404, "wrong teacher")
	want(t, w.t1.post(access, b), 200, "grant group")
	if len(objAt(w.t1.get(access).body, "students", 0)["bookIds"].([]any)) != 2 {
		t.Fatal("grant matrix")
	}
	b["action"] = "revoke"
	b["preview"] = true
	preview := w.t1.post(access, b)
	want(t, preview, 200, "preview")
	b["preview"] = false
	b["confirm"] = preview.body["effects"]
	want(t, w.t1.post(access, b), 200, "revoke")
	b["bookIds"] = []string{bookA}
	b["includeShared"] = true
	b["preview"] = true
	b["confirm"] = w.t1.post(access, b).body["effects"]
	b["preview"] = false
	want(t, w.t1.post(access, b), 409, "used grant")
	want(t, st.get(access), 403, "teacher only")
}

func TestTaskSplitSubmissionAndMarking(t *testing.T) {
	dir := twoBookContent(t)
	var words []map[string]string
	for i := 1; i <= 51; i++ {
		words = append(words, map[string]string{"id": fmt.Sprintf("%s-w%03d", unitB1, i), "text": fmt.Sprintf("seed%d", i), "zh": "演示", "pos": "n."})
	}
	pack, err := json.Marshal(map[string]any{"packVersion": "b1", "words": words, "texts": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "tb1", unitB1, "pack.b1.json"), pack, 0600); err != nil {
		t.Fatal(err)
	}
	e := setupContent(t, dir)
	w := makeWorld(e)
	want(t, w.t1.post(v1+"students:grantBooks", map[string]any{"studentIds": []string{w.s1id}, "bookIds": []string{bookB}}), 200, "explicit grant")
	st := e.client()
	st.loginStudent(w.s1num, w.s1pw)
	b := map[string]any{"requestId": uuid.NewString(), "studentIds": []string{w.s1id}, "groupId": w.group1, "pace": "slow", "shuffle": true, "units": []any{map[string]any{"unitId": unitB1, "modules": []string{"dictate"}}}}
	r := w.t1.post(v1+"tasks", b)
	want(t, r, 200, "create papers")
	path := v1 + "tasks/" + r.body["id"].(string)
	item := func(r resp) map[string]any { return objAt(objAt(r.body, "recipients", 0), "items", 0) }
	ids := item(r)["dictationIds"].([]any)
	if len(ids) != 2 {
		t.Fatal("expected two papers")
	}
	e.setNow(e.clock().Add(time.Hour))
	b["requestId"] = uuid.NewString()
	b["allowDuplicate"] = true
	duplicate := w.t1.post(v1+"tasks", b)
	want(t, duplicate, 200, "second assignment")
	for i, id := range ids {
		p := v1 + "me/dictations/" + id.(string)
		detail := st.get(p)
		want(t, detail, 200, "paper")
		n := len(detail.body["words"].([]any))
		if detail.body["pace"] != "slow" || n != []int{50, 1}[i] {
			t.Fatal("pace or size")
		}
		e.setNow(e.clock().Add(time.Minute))
		want(t, st.post(p+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 20)}}), 200, "submit")
		view := w.t1.get(path)
		want(t, view, 200, "submitted")
		if len(item(view)["pendingMark"].([]any)) != 1 || item(view)["pendingMark"].([]any)[0] != id || view.body["done"] != float64(i) || len(view.body["pendingMark"].([]any)) != 1 || item(view)["marked"] != false {
			t.Fatal("submission state")
		}
		verdicts := []any{}
		for j := 0; j < n; j++ {
			score := "correct"
			if j == 0 {
				score = "wrong"
			}
			verdicts = append(verdicts, map[string]string{"spelling": score, "pos": "correct", "meaning": "correct"})
		}
		want(t, w.t1.post(v1+"dictations/"+id.(string)+"/publish", map[string]any{"verdicts": verdicts, "comment": ""}), 200, "manual grade")
	}
	for _, p := range []string{path, v1 + "tasks/" + duplicate.body["id"].(string)} {
		view := w.t1.get(p)
		want(t, view, 200, "marked")
		if view.body["done"] != float64(1) || item(view)["marked"] != true || len(view.body["mistakes"].([]any)) != 2 {
			t.Fatal("shared paper credit")
		}
	}
}

func TestTaskGroupSnapshotAttendanceAndMidnight(t *testing.T) {
	e := setupWithTimezone(t, "../../../content", nil, "Asia/Shanghai")
	w := makeWorld(e)
	b := map[string]any{"requestId": uuid.NewString(), "studentIds": []string{w.s1id}, "groupId": w.group1, "dueDate": "2026-12-01", "units": []any{map[string]any{"unitId": unitID, "modules": []string{"read", "learn"}}}}
	task := w.t1.post(v1+"tasks", b)
	want(t, task, 200, "group snapshot")
	id := task.body["id"].(string)
	lateID, _ := studentWithBooks(e, w.t1, "late001", bookA)
	want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"add": []string{lateID}}), 200, "join group")
	path := v1 + "tasks/" + id
	if w.t1.get(path).body["total"] != float64(1) {
		t.Fatal("automatic assignment")
	}
	e.setNow(e.clock().Add(time.Hour))
	for range 2 {
		r := w.t1.post(path+"/recipients", map[string]any{"groupId": w.group1, "studentIds": []string{lateID}})
		want(t, r, 200, "offer existing task")
		if r.body["total"] != float64(2) {
			t.Fatal("repeat recipient")
		}
	}
	want(t, w.t1.put(v1+"students/"+w.s1id+"/checkin", map[string]any{"day": "2026-12-01", "checkedIn": true}), 204, "attendance")
	if _, err := e.pool.Exec(t.Context(), "UPDATE students SET created_at=$1 WHERE id IN ($2,$3)", e.clock().Add(-96*time.Hour), lateID, w.s2id); err != nil {
		t.Fatal(err)
	}
	end := time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC)
	e.setNow(end.Add(-time.Second))
	board := w.t1.get(v1 + "tasks")
	want(t, board, 200, "before midnight")
	if len(board.body["tasks"].([]any)) != 1 || len(board.body["checkedIn"].([]any)) != 1 || len(board.body["inactive"].([]any)) != 1 {
		t.Fatal("summary")
	}
	inactive := objAt(board.body, "inactive", 0)
	if inactive["studentId"] != lateID || inactive["missedDays"] != float64(3) || inactive["neverStarted"] != true {
		t.Fatal(inactive)
	}
	e.setNow(end)
	if len(w.t1.get(v1 + "tasks").body["tasks"].([]any)) != 0 {
		t.Fatal("midnight")
	}
	want(t, w.t1.post(path+"/recipients", map[string]any{"groupId": w.group1, "studentIds": []string{lateID}}), 404, "closed task")
}

func TestTaskRankingChangeAndSproutThresholds(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	var ids []string
	var pupils []*client
	for i := 0; i < 5; i++ {
		number := fmt.Sprintf("rank%02d", i)
		id, pw := studentWithBooks(e, w.t1, number, bookB)
		pupil := e.client()
		want(t, pupil.loginStudent(number, pw), 200, "sign in")
		ids = append(ids, id)
		pupils = append(pupils, pupil)
	}
	input := map[string]any{"requestId": uuid.NewString(), "studentIds": ids, "units": []any{map[string]any{"unitId": unitB1, "modules": []string{"learn"}}, map[string]any{"unitId": unitB2, "modules": []string{"learn"}}}}
	task := w.t1.post(v1+"tasks", input)
	want(t, task, 200, "multiple units")
	for _, u := range []struct {
		unit string
		size int
	}{{unitB1, 4}, {unitB2, 2}} {
		e.setNow(e.clock().Add(time.Minute))
		for _, pupil := range pupils {
			var batch []any
			for i := 1; i <= u.size; i++ {
				a := attempt(fmt.Sprintf("%s-w%03d", u.unit, i), "unit_quiz", "MC_listen_spelling", u.unit == unitB2 || i > 1, 0, e.clock())
				a["unitId"] = u.unit
				batch = append(batch, a)
			}
			want(t, pupil.post(v1+"me/attempts:batch", map[string]any{"attempts": batch}), 200, "quiz")
		}
	}
	rank := pupils[0].get(v1 + "me/tasks/" + task.body["id"].(string) + "/units/" + unitB2 + "/ranking")
	want(t, rank, 200, "previous unit")
	if rank.body["change"] != float64(25) {
		t.Fatalf("change %v", rank.body["change"])
	}
	for stage, n := range []int{99, 100, 300, 500, 800, 1000} {
		if _, err := e.pool.Exec(t.Context(), `INSERT INTO leaf_awards(student_id,unit_id,spelling,meaning,earned_at)
 SELECT $1,$2,'demo'||i,'fixture',$3 FROM generate_series(1,$4::int) i ON CONFLICT DO NOTHING`, ids[0], unitB1, e.clock(), n); err != nil {
			t.Fatal(err)
		}
		g := pupils[0].get(v1 + "me/garden")
		want(t, g, 200, "growth")
		if g.body["stage"] != float64(stage) {
			t.Fatalf("threshold %d", n)
		}
	}
}

func TestTaskRoundMissingBreakdownAndNextDictation(t *testing.T) {
	// 1. Learn module reports real word count (not 2*size) and exact missingSpellWords vs missingQuizWords (Codex 6, Walk 5).
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	id, pw := studentWithBooks(e, w.t1, "round01", bookB)
	st := e.client()
	want(t, st.loginStudent("round01", pw), 200, "login")

	// Assign unitB1 (4 words) learn module
	task := w.t1.post(v1+"tasks", map[string]any{
		"requestId":  uuid.NewString(),
		"studentIds": []string{id},
		"units":      []any{map[string]any{"unitId": unitB1, "modules": []string{"learn"}}},
	})
	want(t, task, 200, "create task")

	// Pupil does ONLY unit_quiz (4 words) after task was set, missing all 4 S5_spell attempts (Codex 6)
	e.setNow(e.clock().Add(time.Minute))
	var quizOnly []any
	for i := 1; i <= 4; i++ {
		a := attempt(fmt.Sprintf("%s-w%03d", unitB1, i), "unit_quiz", "MC_word_meaning", true, 0, e.clock())
		a["unitId"] = unitB1
		quizOnly = append(quizOnly, a)
	}
	want(t, st.post(v1+"me/attempts:batch", map[string]any{"attempts": quizOnly}), 200, "quiz only")

	mine := st.get(v1 + "me/tasks")
	want(t, mine, 200, "me/tasks")
	item := objAt(objAt(objAt(mine.body, "tasks", 0), "recipients", 0), "items", 0)
	if item["total"] != float64(4) {
		t.Fatalf("expected total=4 words (not 8), got %v", item["total"])
	}
	if item["done"] != float64(0) || item["spellDone"] != float64(0) || item["quizDone"] != float64(4) {
		t.Fatalf("unexpected spell/quiz breakdown: done=%v spellDone=%v quizDone=%v", item["done"], item["spellDone"], item["quizDone"])
	}
	if len(item["missingSpellWords"].([]any)) != 4 || len(item["missingQuizWords"].([]any)) != 0 {
		t.Fatalf("expected 4 missingSpellWords and 0 missingQuizWords, got %v / %v", item["missingSpellWords"], item["missingQuizWords"])
	}
	if item["completedAt"] != nil {
		t.Fatalf("must not be completed while spelling is missing")
	}

	// 2. Multi-part dictation (> 50 words -> 2 parts): nextDictationId advances from part 1 to part 2 after part 1 submit (Codex 5).
	big := twoBookContent(t)
	var fiftyTwo []map[string]string
	for i := 1; i <= 52; i++ {
		fiftyTwo = append(fiftyTwo, map[string]string{"id": fmt.Sprintf("%s-w%03d", unitB1, i), "text": fmt.Sprintf("word%d", i), "zh": fmt.Sprintf("词%d", i), "pos": "n."})
	}
	rawPack, err := json.Marshal(map[string]any{"packVersion": "b1", "words": fiftyTwo, "texts": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(big, "tb1", unitB1, "pack.b1.json"), rawPack, 0o600); err != nil {
		t.Fatal(err)
	}
	e2 := setupContent(t, big)
	w2 := makeWorld(e2)
	id2, pw2 := studentWithBooks(e2, w2.t1, "split01", bookB)
	st2 := e2.client()
	want(t, st2.loginStudent("split01", pw2), 200, "login split")
	splitTask := w2.t1.post(v1+"tasks", map[string]any{
		"requestId":  uuid.NewString(),
		"studentIds": []string{id2},
		"units":      []any{map[string]any{"unitId": unitB1, "modules": []string{"dictate"}}},
	})
	want(t, splitTask, 200, "create split dictation task")
	b1 := st2.get(v1 + "me/tasks")
	want(t, b1, 200, "before submit")
	dItem1 := objAt(objAt(objAt(b1.body, "tasks", 0), "recipients", 0), "items", 0)
	dIds := dItem1["dictationIds"].([]any)
	if len(dIds) != 2 || dItem1["nextDictationId"] != dIds[0] {
		t.Fatalf("expected 2 papers with nextDictationId=part1, got ids=%v next=%v", dIds, dItem1["nextDictationId"])
	}
	photo := dictationPhoto(t, 40)
	// Submit part 1 -> nextDictationId must switch to part 2!
	want(t, st2.post(v1+"me/dictations/"+dIds[0].(string)+"/submit", map[string]any{"photos": []string{photo}}), 200, "submit part 1")
	b2 := st2.get(v1 + "me/tasks")
	want(t, b2, 200, "after part 1")
	dItem2 := objAt(objAt(objAt(b2.body, "tasks", 0), "recipients", 0), "items", 0)
	if dItem2["nextDictationId"] != dIds[1] {
		t.Fatalf("expected nextDictationId=part2 (%v), got %v", dIds[1], dItem2["nextDictationId"])
	}
	// Submit part 2 -> nextDictationId becomes nil and completedAt is set
	want(t, st2.post(v1+"me/dictations/"+dIds[1].(string)+"/submit", map[string]any{"photos": []string{photo}}), 200, "submit part 2")
	b3 := st2.get(v1 + "me/tasks")
	want(t, b3, 200, "after part 2")
	dItem3 := objAt(objAt(objAt(b3.body, "tasks", 0), "recipients", 0), "items", 0)
	if dItem3["nextDictationId"] != nil || dItem3["completedAt"] == nil {
		t.Fatalf("expected nextDictationId=nil and completedAt set, got next=%v completedAt=%v", dItem3["nextDictationId"], dItem3["completedAt"])
	}
}

func TestSetSproutRefusesBlindOverwriteUnlessReplaceTrue(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st := e.client()
	want(t, st.loginStudent(w.s1num, w.s1pw), 200, "login")

	// First choice succeeds without replace flag
	want(t, st.put(v1+"me/sprout", map[string]any{"sproutKind": "sprout1"}), 204, "first choice")
	// Blind second choice without replace=true MUST return 409 sprout_already_chosen and keep sprout1!
	conflict := st.put(v1+"me/sprout", map[string]any{"sproutKind": "sprout2"})
	want(t, conflict, 409, "blind overwrite refused")
	g1 := st.get(v1 + "me/garden")
	want(t, g1, 200, "garden still sprout1")
	if g1.body["sproutKind"] != "sprout1" {
		t.Fatalf("expected sprout1 preserved, got %v", g1.body["sproutKind"])
	}
	// Explicit 换一颗芽 (replace=true) succeeds and updates to sprout3
	want(t, st.put(v1+"me/sprout", map[string]any{"sproutKind": "sprout3", "replace": true}), 204, "explicit replace")
	g2 := st.get(v1 + "me/garden")
	want(t, g2, 200, "garden now sprout3")
	if g2.body["sproutKind"] != "sprout3" {
		t.Fatalf("expected sprout3 after replace, got %v", g2.body["sproutKind"])
	}
}

func TestGetPupilHomeBundle(t *testing.T) {
	e := setupContent(t, twoBookContent(t))
	w := makeWorld(e)
	var ids []string
	var pupils []*client
	for i := 0; i < 5; i++ {
		num := fmt.Sprintf("bundle%02d", i)
		id, pw := studentWithBooks(e, w.t1, num, bookB)
		p := e.client()
		want(t, p.loginStudent(num, pw), 200, "login")
		ids = append(ids, id)
		pupils = append(pupils, p)
	}
	task := w.t1.post(v1+"tasks", map[string]any{
		"requestId":   uuid.NewString(),
		"studentIds":  ids,
		"rankEnabled": true,
		"units":       []any{map[string]any{"unitId": unitB1, "modules": []string{"learn"}}},
	})
	want(t, task, 200, "create ranked task")

	// An earlier-due read-only task must never mask the word ranking.
	want(t, w.t1.post(v1+"tasks", map[string]any{
		"requestId": uuid.NewString(), "studentIds": ids, "rankEnabled": true,
		"dueDate": e.clock().Add(36 * time.Hour).Format("2006-01-02"),
		"units":   []any{map[string]any{"unitId": unitB1, "modules": []string{"read"}}},
	}), 200, "read-only task")
	// Before 3rd pupil completes, bundle returns home+garden+tasks+dictations with ranking.visible=false
	b1 := pupils[0].get(v1 + "me/pupil-home")
	want(t, b1, 200, "pupil-home before ranking")
	if b1.body["home"] == nil || b1.body["garden"] == nil || b1.body["tasks"] == nil || b1.body["dictations"] == nil {
		t.Fatalf("missing bundle fields: %v", b1.body)
	}
	if b1.body["ranking"].(map[string]any)["visible"] != false {
		t.Fatalf("expected ranking hidden before 3 finishers")
	}

	// All 5 complete unit_quiz -> next single pupil-home call returns ranking.visible=true keyed to task!
	e.setNow(e.clock().Add(time.Minute))
	for _, p := range pupils {
		var batch []any
		for i := 1; i <= 4; i++ {
			a := attempt(fmt.Sprintf("%s-w%03d", unitB1, i), "unit_quiz", "MC_word_meaning", true, 0, e.clock())
			a["unitId"] = unitB1
			batch = append(batch, a)
		}
		want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": batch}), 200, "quiz")
	}
	b2 := pupils[0].get(v1 + "me/pupil-home")
	want(t, b2, 200, "pupil-home with ranking")
	if b2.body["rankingTaskId"] != task.body["id"] || b2.body["rankingUnitId"] != unitB1 {
		t.Fatalf("unexpected ranking keys: %v / %v", b2.body["rankingTaskId"], b2.body["rankingUnitId"])
	}
	if b2.body["ranking"].(map[string]any)["visible"] != true {
		t.Fatalf("expected ranking visible after 5 finishers")
	}
}

func TestPupilProgressRounds(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st, other := e.client(), e.client()
	st.loginStudent(w.s1num, w.s1pw)
	other.loginStudent(w.s2num, w.s2pw)
	path := v1 + "me/units/" + unitID + "/progress"
	task := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read", "learn"))
	want(t, task, 200, "task")
	now := e.clock()
	want(t, st.put(path, map[string]any{"clientTs": now, "position": map[string]any{"stepIndex": 42}}), 200, "self")
	body := map[string]any{"clientTs": now, "position": map[string]any{"stepIndex": 1}, "taskId": task.body["id"], "timeSpentDeltaMs": 10, "eventId": uuid.NewString()}
	want(t, other.put(path, body), 404, "another pupil")
	for i := 0; i < 2; i++ {
		r := st.put(path, body)
		want(t, r, 200, "task save and replay")
		if r.body["timeSpentMs"] != float64(10) {
			t.Fatal("counted twice")
		}
	}
	for i, read := range [][]int{{1}, {0}, {0, 1}} {
		body["position"] = map[string]any{"reading": map[string]any{"key": "two", "read": read, "total": 2}}
		body["eventId"] = uuid.NewString()
		body["readingComplete"] = i == 2
		r := st.put(path, body)
		want(t, r, 200, "merge")
		if i == 1 && len(r.body["position"].(map[string]any)["reading"].(map[string]any)["read"].([]any)) != 2 {
			t.Fatal("lost other device")
		}
	}
	want(t, st.put(path, body), 200, "receipt replay")
	if e.count("SELECT count(*) FROM reading_receipts") != 1 {
		t.Fatal("duplicate receipt")
	}
	home := st.get(v1 + "me/home")
	for _, it := range home.body["units"].([]any) {
		u := it.(map[string]any)
		if u["unitId"] == unitID && u["position"].(map[string]any)["stepIndex"] != float64(42) {
			t.Fatal("moved self cursor")
		}
	}
	pupil := objAt(objAt(st.get(v1+"me/tasks").body, "tasks", 0), "recipients", 0)
	if objAt(pupil, "items", 0)["position"].(map[string]any)["stepIndex"] != float64(1) {
		t.Fatal("lost task cursor")
	}
}

func TestDeviceSessionReplacement(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	c := e.client()
	c.loginStudent(w.s1num, w.s1pw)
	if e.count("SELECT count(*) FROM sessions WHERE user_type='student'") != 1 {
		t.Fatal("initial login")
	}
	c.loginStudent(w.s2num, w.s2pw)
	if e.count("SELECT count(*) FROM sessions WHERE user_type='student'") != 1 {
		t.Fatal("previous session still live")
	}
	r := c.post(v1+"auth/logout", nil)
	want(t, r, 204, "logout")
	if len(r.header.Values("Set-Cookie")) != 0 {
		t.Fatal("late response would clear a newer session")
	}
	want(t, c.get(v1+"auth/me"), 401, "ended on server")
}

func TestTeacherClassCountsPeopleWordsAndAttempts(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	ids := []string{w.s1id}
	clients := []*client{e.client()}
	want(t, clients[0].loginStudent(w.s1num, w.s1pw), 200, "login")
	for _, num := range []string{"count02", "count03"} {
		id, pw := studentWithBooks(e, w.t1, num, bookA)
		st := e.client()
		want(t, st.loginStudent(num, pw), 200, "login")
		ids = append(ids, id)
		clients = append(clients, st)
	}
	want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"add": ids[1:]}), 200, "join")
	body := taskInput(ids, "learn")
	body["groupId"] = w.group1
	created := w.t1.post(v1+"tasks", body)
	want(t, created, 200, "class task")
	id := created.body["id"].(string)
	at := e.clock().Add(time.Minute)
	e.setNow(at.Add(time.Minute))
	for i, st := range clients {
		batch := quizBatch(at, false)
		for _, j := range [][]int{{0, 1, 2, 3, 4, 6, 8}, {0}, {4}}[i] {
			batch["attempts"].([]any)[j].(map[string]any)["correct"] = false
		}
		want(t, st.post(v1+"me/attempts:batch", batch), 200, "answers")
	}
	board := w.t1.get(v1 + "tasks").body
	card := objAt(board, "tasks", 0)
	p := objAt(card, "attention", 0)
	if p["errors"] != float64(7) || p["wrongWordCount"] != float64(5) || card["accuracy"] != 100*float64(69)/78 {
		t.Errorf("first pupil made 7 errors on 5 words, class correct 69 of 78: %v", card)
	}
	for _, suffix := range []string{"", "/report"} {
		detail := w.t1.get(v1 + "tasks/" + id + suffix).body
		m := objAt(detail, "mistakes", 0)
		if m["errors"] != float64(3) || m["attempts"] != float64(6) || len(m["studentIds"].([]any)) != 2 {
			t.Fatalf("two pupils, three errors, six answers: %v", m)
		}
		// Two wrong answers each, but only the third word affected two pupils.
		second, third := objAt(detail, "mistakes", 1), objAt(detail, "mistakes", 2)
		if len(second["studentIds"].([]any)) != 2 || second["errors"] != float64(2) || len(third["studentIds"].([]any)) != 1 {
			t.Errorf("expected two pupils before one: %v, %v", second, third)
		}
		if detail["rankThreshold"] != float64(3) || board["rankThreshold"] != detail["rankThreshold"] {
			t.Error("teacher threshold differs from three finishers")
		}
	}
	pupil := objAt(w.t1.get(v1+"students/"+ids[0]+"/report").body, "tasks", 0)
	if pupil["id"] != id || pupil["groupId"] != w.group1 || len(pupil["recipients"].([]any)) != 1 {
		t.Fatal("class task missing or wrong roster")
	}
}

func TestTaskTurns(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	task := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read", "learn")).body["id"].(string)
	path := v1 + "tasks/" + task + "/report?studentId=" + w.s1id
	summary := func() map[string]any { return objAt(w.t1.get(path).body, "recipients", 0)["summary"].(map[string]any) }
	if summary()["readings"] != nil {
		t.Fatal("historical work must not imply audio")
	}
	for i := 0; i < 12; i++ {
		turn := i % 10
		body := map[string]any{"eventId": uuid.NewString(), "taskId": task, "clientTs": e.clock(), "position": map[string]any{"reading": map[string]any{"key": "mock", "read": []int{turn}, "total": 12}}, "playedTurn": map[string]any{"id": fmt.Sprint(turn), "total": 12, "page": 6 + turn/5}}
		for range 2 {
			want(t, p.put(v1+"me/units/"+unitID+"/progress", body), 200, "replay")
		}
	}
	want(t, w.t2.get(path), 404, "private")
	s := summary()
	if lenOrZero(s["readings"]) != 1 {
		t.Fatal("missing sentence evidence")
	}
	r := objAt(s, "readings", 0)
	if r["heard"] != float64(10) || r["total"] != float64(12) || lenOrZero(r["pages"]) != 2 || objAt(r, "pages", 0)["heard"] != float64(5) {
		t.Fatal(r)
	}
	for i := 10; i <= 12; i++ {
		total, key := 12, "mock"
		if i == 12 {
			total, key = 22, "expanded"
		}
		read := []int{i}
		if i == 11 {
			read = []int{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11}
		}
		body := map[string]any{"eventId": uuid.NewString(), "taskId": task, "clientTs": e.clock(), "readingComplete": i == 11,
			"position":   map[string]any{"reading": map[string]any{"key": key, "read": read, "total": total}},
			"playedTurn": map[string]any{"id": fmt.Sprint(i), "total": total, "page": 9}}
		want(t, p.put(v1+"me/units/"+unitID+"/progress", body), 200, "edition change")
	}
	if r := objAt(summary(), "readings", 0); r["heard"] != float64(12) || r["total"] != float64(12) {
		t.Fatal(r)
	}
}

func TestPartialReadingEvidence(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	task := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read")).body["id"].(string)
	for i := 0; i < 35; i++ {
		turn := map[string]any{"id": fmt.Sprint(i % 33), "total": 65}
		if i == 33 {
			turn["voiceMs"] = 820
		}
		if i == 34 {
			turn["selfReported"] = true
		}
		b := map[string]any{"eventId": uuid.NewString(), "taskId": task, "clientTs": e.clock(), "position": map[string]any{"reading": map[string]any{"key": "test", "read": []int{i % 33}, "total": 65}}, "playedTurn": turn}
		for range 2 {
			want(t, p.put(v1+"me/units/"+unitID+"/progress", b), 200, "play")
		}
		if i == 0 {
			delete(b, "taskId")
			b["eventId"] = uuid.NewString()
			want(t, p.put(v1+"me/units/"+unitID+"/progress", b), 200, "self")
		}
	}
	detail := objAt(w.t1.get(v1+"tasks/"+task).body, "recipients", 0)
	item := objAt(detail, "items", 0)
	if item["heard"] != float64(33) || item["turnTotal"] != float64(65) || item["started"] != true {
		t.Fatal(item)
	}
	if objAt(w.t1.get(v1+"tasks").body, "tasks", 0)["inProgress"] != float64(1) {
		t.Fatal("overview")
	}
	r := objAt(w.t1.get(v1+"tasks/"+task+"/report?studentId="+w.s1id).body, "recipients", 0)["summary"].(map[string]any)
	a := objAt(r, "readings", 0)
	if a["heard"] != float64(33) || a["aloud"] != float64(1) || a["manual"] != float64(1) {
		t.Fatal(a)
	}
	log := p.get(v1 + "me/study-log?includePartial=true").body
	if log["totalDays"] != float64(1) || lenOrZero(log["events"]) != 1 || objAt(log, "events", 0)["status"] != "in_progress" {
		t.Fatal(log)
	}
	if lenOrZero(p.get(v1 + "me/study-log").body["events"]) != 0 {
		t.Fatal("old client would call partial reading complete")
	}
	if objAt(w.t1.get(v1+"students/"+w.s1id+"/overview").body, "selfReadings", 0)["heard"] != float64(1) {
		t.Fatal("self")
	}
}

func TestStudyJitter(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	start := e.clock()
	for i := 1; i <= 10; i++ {
		end := start.Add(time.Duration(i) * 5 * time.Second)
		e.setNow(end.Add(time.Duration(i%2) * time.Second))
		x := map[string]any{"id": uuid.NewString(), "part": "read", "durationMs": 5000, "ageMs": 0, "endedAt": end}
		want(t, p.post(v1+"me/study-time/batch", map[string]any{"slices": []any{x}}), 200, "arrival")
	}
	if got := e.count("select sum(extract(epoch from end_at-start_at))::int from study_intervals"); got != 50 {
		t.Fatal(got)
	}
}

func TestIndependentPartSeconds(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	task := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "read", "learn")).body["id"].(string)
	for i, part := range []string{"read", "learn"} {
		start := e.clock()
		e.setNow(start.Add(1600 * time.Millisecond))
		want(t, p.post(v1+"me/study-time", map[string]any{"start": start, "end": e.clock(), "part": part, "unitId": unitID, "taskId": task}), 200, "part")
		summary := objAt(w.t1.get(v1+"tasks/"+task+"/report?studentId="+w.s1id).body, "recipients", 0)["summary"].(map[string]any)
		if summary["seconds"] != float64(2*(i+1)) || objAt(summary, "activity", i)["seconds"] != float64(2) {
			t.Fatal(summary)
		}
	}
}
