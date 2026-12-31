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
	emptyTask := w.t1.post(v1+"tasks", other)
	want(t, emptyTask, 200, "second pilot task")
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
		if objAt(board.body, "tasks", 1-index)["done"] != float64(1) {
			t.Fatal("no words left to require")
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
}
