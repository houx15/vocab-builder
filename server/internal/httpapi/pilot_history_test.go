package httpapi_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPilotHistoryWithFullUnits(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "tb1")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	write := func(name string, v any) {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	units := []string{unitID, bookA + "-u2"}
	stage := func(full bool) {
		var entries []any
		for i, uid := range units {
			var words, history []map[string]string
			add := func(j int) map[string]string {
				return map[string]string{"id": fmt.Sprintf("%s-w%d", uid, j), "text": fmt.Sprintf("demo%d", j), "zh": fmt.Sprint(j)}
			}
			n := 4
			if full {
				n = 20 - 2*i
			}
			for j := 0; j < n; j++ {
				k := j
				if full && j < 2+2*i {
					k += 100
					history = append(history, add(j))
				}
				words = append(words, add(k))
			}
			file := uid + ".json"
			write(file, map[string]any{"packVersion": "test", "words": words})
			entries = append(entries, map[string]any{"unit": map[string]any{"id": uid, "order": i + 1, "title": uid}, "book": map[string]string{"id": bookA, "name": "demo"}, "pack": "tb1/" + file, "historyWords": history})
		}
		write("index.json", map[string]any{"textbook": map[string]string{"id": "tb1", "name": "demo"}, "units": entries})
	}
	stage(false)
	e := setupContent(t, root)
	w := makeWorld(e)
	p := e.client()
	want(t, p.loginStudent(w.s1num, w.s1pw), 200, "login")
	var answers []any
	for i, j := range []int{0, 0, 0, 1, 1} {
		answers = append(answers, attempt(fmt.Sprintf("%s-w%d", unitID, j), "learn", "S5_spell", true, 0, e.clock().Add(time.Duration(i-6)*time.Minute)))
	}
	batch := map[string]any{"attempts": answers}
	want(t, p.post(v1+"me/attempts:batch", batch), 200, "practice")
	check := func() {
		for table, wantCount := range map[string]int{"attempts": 5, "word_states": 2, "leaf_awards": 2} {
			if got := e.count("select count(*) from "+table+" where student_id=$1", w.s1id); got != wantCount {
				t.Fatalf("%s got %d", table, got)
			}
		}
		for i, n := range []int{3, 2} {
			r := p.get(fmt.Sprintf("%sme/word-bank/%s-w%d/history", v1, unitID, i))
			want(t, r, 200, "history")
			if r.body["totalAttempts"] != float64(n) {
				t.Fatal("wrong attempt count")
			}
		}
	}
	check()
	assigned := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "learn"))
	want(t, assigned, 200, "pilot task")
	path := v1 + "tasks/" + assigned.body["id"].(string)
	other := taskInput([]string{w.s1id}, "learn")
	other["units"].([]any)[0].(map[string]any)["unitId"] = units[1]
	replacementTask := w.t1.post(v1+"tasks", other)
	want(t, replacementTask, 200, "second pilot task")
	e.setNow(e.clock().Add(time.Minute))
	stage(true)
	if err := e.catalog.Reload(context.Background()); err != nil {
		t.Fatal(err)
	}
	for i, id := range units {
		u, ok := e.catalog.PublishedUnit(id)
		if !ok || len(u.Words) != 20-i*2 || u.HasWord(id+"-w0") {
			t.Fatal("lesson includes retired words")
		}
	}
	check()

	// A delayed mistake must keep its label but cannot substitute for a required word.
	delayed := attempt(unitID+"-w0", "learn", "S5_spell", false, 0, e.clock())
	delayed["answer"] = "typo"
	sync := p.post(v1+"me/attempts:batch", map[string]any{"attempts": []any{delayed}})
	want(t, sync, 200, "offline sync")
	if len(sync.body["acceptedIds"].([]any)) != 1 {
		t.Fatal("retired attempt refused")
	}
	progress := func(done float64) {
		r := w.t1.get(path)
		want(t, r, 200, "task detail")
		item := objAt(objAt(r.body, "recipients", 0), "items", 0)
		if item["total"] != float64(2) || item["done"] != done || (item["completedAt"] != nil) != (done == 2) || len(item["missingSpellWords"].([]any)) != 2-int(done) {
			t.Fatal(item)
		}
		if objAt(r.body, "mistakes", 0)["word"] != "demo0" {
			t.Fatal("missing historical label")
		}
		board := w.t1.get(v1 + "tasks")
		want(t, board, 200, "overview")
		index := 0
		if objAt(board.body, "tasks", 0)["id"] != assigned.body["id"] {
			index = 1
		}
		if objAt(board.body, "tasks", 1-index)["done"] != float64(0) {
			t.Fatal("untouched replacement task completed")
		}
		if (objAt(board.body, "tasks", index)["done"] == float64(1)) != (done == 2) {
			t.Fatal("inconsistent overview")
		}
	}
	progress(0)
	var current []any
	for _, id := range []string{unitID + "-w2", unitID + "-w3"} {
		current = append(current, attempt(id, "learn", "S5_spell", true, 0, e.clock()), attempt(id, "unit_quiz", "MC_word_meaning", true, 0, e.clock()))
	}
	want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": current}), 200, "remaining words")
	progress(2)
	report := w.t1.get(path + "/report?studentId=" + w.s1id)
	want(t, report, 200, "history in pupil report")
	summary := objAt(report.body, "recipients", 0)["summary"].(map[string]any)
	if len(summary["wordDetails"].([]any)) != 3 || objAt(summary, "wordDetails", 0)["text"] != "demo0" {
		t.Fatal(summary)
	}
	ranking := p.get(v1 + "me/tasks/" + assigned.body["id"].(string) + "/units/" + unitID + "/ranking")
	want(t, ranking, 200, "ranking")
	if ranking.body["accuracy"] != float64(100) {
		t.Fatal("retired word blocked ranking")
	}

	// Every original word of the second task was retired. Delayed answers
	// still carry the actual time the learner finished the old edition.
	replacementID := replacementTask.body["id"].(string)
	inspect := func(total int, started bool, finished time.Time) {
		t.Helper()
		detail := w.t1.get(v1 + "tasks/" + replacementID + "/report?studentId=" + w.s1id)
		want(t, detail, 200, "replacement report")
		recipient := objAt(detail.body, "recipients", 0)
		item := objAt(recipient, "items", 0)
		if item["total"] != float64(total) || item["started"] != started {
			t.Fatal(item)
		}
		if finished.IsZero() {
			if item["completedAt"] != nil || item["done"] != float64(0) {
				t.Fatal(item)
			}
			return
		}
		at, err := time.Parse(time.RFC3339Nano, item["completedAt"].(string))
		if err != nil || !at.Equal(finished) || item["done"] != float64(total) {
			t.Fatal(item)
		}
		rank := p.get(v1 + "me/tasks/" + replacementID + "/units/" + units[1] + "/ranking")
		want(t, rank, 200, "replacement ranking")
		if rank.body["accuracy"] != float64(100) {
			t.Fatal(rank.body)
		}
	}
	send := func(ids []string, at time.Time) {
		t.Helper()
		var batch []any
		for _, id := range ids {
			for _, a := range []map[string]any{attempt(id, "learn", "S5_spell", true, 0, at), attempt(id, "unit_quiz", "MC_word_meaning", true, 0, at)} {
				a["unitId"] = units[1]
				batch = append(batch, a)
			}
		}
		res := p.post(v1+"me/attempts:batch", map[string]any{"attempts": batch})
		want(t, res, 200, "replacement answers")
		if len(res.body["acceptedIds"].([]any)) != len(batch) {
			t.Fatal(res.body)
		}
	}
	inspect(18, false, time.Time{})
	oldEnd := e.clock().Add(-time.Second)
	send([]string{units[1] + "-w0", units[1] + "-w1"}, oldEnd)
	inspect(18, true, time.Time{})
	u, _ := e.catalog.Unit(units[1])
	send(u.WordIDs(), e.clock())
	inspect(18, true, e.clock())
	send([]string{units[1] + "-w2", units[1] + "-w3"}, oldEnd)
	inspect(4, true, oldEnd)
}

func TestLeafIdentityAcrossGlossEdits(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "tb1")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	write := func(name string, data any) {
		b, err := json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	a, b := unitID+"-a", unitID+"-b"
	stage := func(gloss string) {
		entry := map[string]any{"unit": map[string]any{"id": unitID, "order": 1}, "book": map[string]any{"id": bookA}, "pack": "tb1/pack.json"}
		if gloss != "sense A" {
			entry["leafMeanings"] = map[string]string{a: "sense A"}
		}
		write("pack.json", map[string]any{"packVersion": "test", "words": []map[string]string{{"id": a, "text": "sample", "zh": gloss}, {"id": b, "text": "sample", "zh": "sense B"}}})
		write("index.json", map[string]any{"textbook": map[string]string{"id": "tb1"}, "units": []any{entry}})
	}
	stage("sense A")
	e := setupContent(t, root)
	w := makeWorld(e)
	p := e.client()
	want(t, p.loginStudent(w.s1num, w.s1pw), 200, "login")
	task := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "learn"))
	want(t, task, 200, "task")
	answer := func(id string) {
		e.setNow(e.clock().Add(time.Minute))
		want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": []any{attempt(id, "learn", "S5_spell", true, 0, e.clock())}}), 200, "answer")
	}
	check := func() {
		if e.count("select count(*) from leaf_awards where student_id=$1", w.s1id) != 2 {
			t.Fatal("gloss edit duplicated a leaf or folded distinct senses")
		}
	}
	answer(a)
	answer(b)
	check()
	stage("sense A revised")
	for range 2 {
		if err := e.catalog.Reload(t.Context()); err != nil {
			t.Fatal(err)
		}
		if err := e.srv.RunBackfills(t.Context()); err != nil {
			t.Fatal(err)
		}
		check()
	}
	answer(a)
	check()
	r := w.t1.get(v1 + "tasks/" + task.body["id"].(string) + "/report?studentId=" + w.s1id)
	want(t, r, 200, "report")
	summary := objAt(r.body, "recipients", 0)["summary"].(map[string]any)
	for _, key := range []string{"newWords", "wordDetails"} {
		seen := map[string]bool{}
		for _, row := range summary[key].([]any) {
			word := row.(map[string]any)
			if word["text"] != "sample" {
				t.Fatal(word)
			}
			seen[word["meaning"].(string)] = true
		}
		if len(summary[key].([]any)) != 2 || !seen["sense A revised"] || !seen["sense B"] {
			t.Fatal(summary)
		}
	}
	bank := p.get(v1 + "me/word-bank")
	want(t, bank, 200, "word bank")
	for i, id := range []string{a, b} {
		h := p.get(v1 + "me/word-bank/" + id + "/history")
		want(t, h, 200, "word history")
		word := objAt(bank.body, "items", i)
		if h.body["totalAttempts"] != float64(2-i) || word["text"] != "sample" || word["hasLeaf"] != true {
			t.Fatal(h.body)
		}
	}
}
