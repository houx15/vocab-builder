package httpapi_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
)

// Synthetic content with exactly 15 distinct spellings and meanings.
func fifteenWords(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "tb1", unitID), 0700); err != nil {
		t.Fatal(err)
	}
	write := func(path string, v any) {
		raw, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(dir, path), raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	var words []any
	for i := 1; i <= 15; i++ {
		words = append(words, map[string]any{"id": fmt.Sprintf("%s-w%03d", unitID, i), "text": fmt.Sprintf("sprig%02d", i), "zh": fmt.Sprintf("模拟词%02d", i)})
	}
	pack := "tb1/" + unitID + "/pack.json"
	write(pack, map[string]any{"packVersion": "v1", "words": words, "texts": []any{}})
	write("tb1/index.json", map[string]any{"textbook": map[string]string{"id": "tb1", "name": "模拟教材"}, "units": []any{map[string]any{"unit": map[string]any{"id": unitID, "title": "Unit 1 · 模拟练习", "order": 1}, "book": map[string]string{"id": bookA, "name": "模拟册"}, "pack": pack}}})
	return dir
}

func currentWordsFixture(t *testing.T) (*env, *world, *client, string) {
	e := setupWithTimezone(t, fifteenWords(t), nil, "Asia/Shanghai")
	w := makeWorld(e)
	p := e.client()
	p.loginStudent(w.s1num, w.s1pw)
	if _, err := e.pool.Exec(t.Context(), "UPDATE student_group_members SET created_at=$1", e.clock().Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	input := taskInput([]string{w.s1id}, "learn")
	input["groupId"] = w.group1
	r := w.t1.post(v1+"tasks", input)
	want(t, r, 200, "publish")
	at := e.clock()
	e.setNow(at.Add(time.Minute))
	var answers []any
	for i := 1; i <= 15; i++ {
		word := fmt.Sprintf("%s-w%03d", unitID, i)
		answers = append(answers, attempt(word, "learn", "S5_spell", true, 0, at.Add(time.Second)), attempt(word, "unit_quiz", "MC_word_meaning", i > 2, 0, at.Add(2*time.Second)))
		if i > 2 && i <= 7 {
			answers = append(answers, attempt(word, "practice", "MC_word_meaning", false, 0, at.Add(3*time.Second)))
		}
	}
	want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": answers}), 200, "score")
	return e, w, p, r.body["id"].(string)
}

func TestCurrentWordsAcrossPages(t *testing.T) {
	e, w, p, id := currentWordsFixture(t)
	path := v1 + "tasks/" + id
	check := func(mastered, weak, consolidating int) {
		t.Helper()
		home := p.get(v1 + "me/home")
		details := w.t1.get(v1 + "students/" + w.s1id + "/progress")
		for _, response := range []resp{home, details} {
			for _, list := range []string{"books", "units"} {
				counts := objAt(response.body, list, 0)["wordCounts"].(map[string]any)
				if counts["mastered"].(float64)+counts["graduated"].(float64) != float64(mastered) {
					t.Errorf("%s mastery %v", list, counts)
				}
			}
		}
		words := p.get(v1 + "me/books/" + bookA + "/word-states")
		learned := 0
		for _, v := range words.body["items"].([]any) {
			st := v.(map[string]any)["status"]
			if st == "mastered" || st == "graduated" {
				learned++
			}
		}
		if learned != mastered {
			t.Errorf("book list mastered=%d", learned)
		}
		bank := p.get(v1 + "me/word-bank").body["summary"].(map[string]any)
		profile := w.t1.get(v1 + "students/" + w.s1id + "/overview")
		for _, summary := range []map[string]any{bank, profile.body["words"].(map[string]any)} {
			if summary["mastered"] != float64(mastered) || summary["tricky"] != float64(weak) || summary["consolidating"] != float64(consolidating) {
				t.Fatalf("bank %+v", summary)
			}
		}
		if n := lenOrZero(w.t1.get(v1 + "groups/" + w.group1 + "/overview").body["weakWords"]); n != weak {
			t.Errorf("class weak=%d", n)
		}
		report := objAt(w.t1.get(path+"/report?studentId="+w.s1id).body, "recipients", 0)
		if n := lenOrZero(report["stats"].(map[string]any)["wrongWords"]); n != 2 {
			t.Errorf("historical errors=%d", n)
		}
		s := report["summary"].(map[string]any)
		if a, b := lenOrZero(s["newWords"]), lenOrZero(s["weakWords"]); a != mastered || b != weak {
			t.Errorf("report new=%d weak=%d", a, b)
		}
		var right, wrong int
		states := map[string]int{}
		for _, item := range s["wordDetails"].([]any) {
			w := item.(map[string]any)
			right += int(w["correct"].(float64))
			wrong += int(w["wrong"].(float64))
			states[w["status"].(string)]++
		}
		if right != 28 || wrong != 2 || states["mastered"] != mastered || states["tricky"] != weak || states["consolidating"] != consolidating {
			t.Fatalf("word details %d/%d %+v", right, wrong, states)
		}
		seen := map[string]bool{}
		for _, field := range []string{"newWords", "weakWords"} {
			list, _ := s[field].([]any)
			for _, item := range list {
				k := item.(map[string]any)["text"].(string)
				if seen[k] {
					t.Fatal("duplicate across columns")
				}
				seen[k] = true
			}
		}
		row := objAt(w.t1.get(path+"/units/"+unitID+"/words").body, "rows", 0)
		counts := map[string]int{}
		for _, cell := range row["current"].([]any) {
			counts[cell.(string)]++
		}
		if counts["tricky"] != weak || counts["consolidating"] != consolidating || counts["mastered"] != mastered {
			t.Errorf("grid status %v", counts)
		}
		if row["masteredCount"] != float64(mastered) {
			t.Errorf("grid mastered=%v", row["masteredCount"])
		}
		if e.count("SELECT count(*) FROM leaf_awards") != 15 {
			t.Fatal("permanent leaves changed")
		}
	}
	check(8, 7, 0)
	for range 2 {
		e.setNow(e.clock().Add(time.Second))
		want(t, p.post(v1+"me/attempts:batch", map[string]any{"attempts": []any{attempt(unitID+"-w001", "practice", "MC_word_meaning", true, 0, e.clock())}}), 200, "repair")
	}
	check(9, 6, 0)
	if _, err := e.pool.Exec(t.Context(), "UPDATE word_states SET needs_relearn=true WHERE student_id=$1 AND word_id=$2", w.s1id, unitID+"-w015"); err != nil {
		t.Fatal(err)
	}
	check(8, 6, 1)
}

func TestSkippedPersonalIsNotMissing(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	skipped, _ := studentWithBooks(e, w.t1, "5881", bookA)
	late, _ := studentWithBooks(e, w.t1, "5882", bookA)
	join := func(id string) {
		want(t, w.t1.post(v1+"groups/"+w.group1+"/members", map[string]any{"add": []string{id}}), 200, "join")
	}
	join(skipped)
	if _, err := e.pool.Exec(t.Context(), "UPDATE student_group_members SET created_at=$1", e.clock().Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(t.Context(), "INSERT INTO word_states(student_id,unit_id,word_id,needs_relearn) VALUES($1,$2,$3,true)", w.s1id, unitID, unitID+"-w001"); err != nil {
		t.Fatal(err)
	}
	path := v1 + "personal-dictation"
	in := map[string]any{"requestId": uuid.NewString(), "groupId": w.group1, "studentIds": []string{w.s1id, skipped}, "count": 5, "shuffle": false, "pace": "normal"}
	in["previewToken"] = w.t1.post(path, in).body["previewToken"]
	published := w.t1.post(path, in)
	want(t, published, 200, "publish")
	join(late)
	if _, err := e.pool.Exec(t.Context(), "UPDATE student_group_members SET created_at=$1 WHERE student_id=$2", e.clock().Add(time.Second), late); err != nil {
		t.Fatal(err)
	}
	e.setNow(e.clock().Add(time.Minute))
	for _, x := range w.t1.get(v1 + "students").body["items"].([]any) {
		if row := x.(map[string]any); row["id"] == late && len(row["missingTaskIds"].([]any)) != 0 {
			t.Error("a late arrival without candidates cannot receive the personal task")
		}
	}
	if _, err := e.pool.Exec(t.Context(), "INSERT INTO word_states(student_id,unit_id,word_id,needs_relearn) VALUES($1,$2,$3,true)", late, unitID, unitID+"-w001"); err != nil {
		t.Fatal(err)
	}
	for _, x := range w.t1.get(v1 + "students").body["items"].([]any) {
		row := x.(map[string]any)
		missing, _ := row["missingTaskIds"].([]any)
		if row["id"] == late {
			if len(missing) != 1 || missing[0] != published.body["taskId"] {
				t.Error("late arrival missing")
			}
		} else if len(missing) != 0 {
			t.Error("offered resend to skipped pupil")
		}
	}
}
