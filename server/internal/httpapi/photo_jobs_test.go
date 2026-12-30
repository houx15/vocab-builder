package httpapi_test

import (
	"context"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
	"testing"
)

type photoTestGrader struct {
	calls  int
	unread bool
}

func (f *photoTestGrader) Grade(ctx context.Context, reserve dictationreader.Reserve, pages [][]byte, words []api.DictationItem) ([]dictationreader.Mark, error) {
	f.calls++
	settle, err := reserve(ctx, 90000)
	if err != nil {
		return nil, err
	}
	settle(25000)
	out := make([]dictationreader.Mark, len(words))
	if f.unread {
		return out, nil
	}
	for i, w := range words {
		out[i] = dictationreader.Mark{Verdict: api.DictationVerdict{Spelling: "correct", Pos: "correct", Meaning: "correct"}, Reading: api.PaperReading{English: &w.Text}, Box: &api.PaperBox{X: 50, Y: i * 50, Width: 100, Height: 40}}
	}
	out[0].Verdict.Spelling = "wrong"
	out[1].Verdict.Spelling = "unclear"
	out[3].Verdict.Pos = "blank"
	return out, nil
}
func TestBackgroundPaperAppeal(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st := e.client()
	st.loginStudent(w.s1num, w.s1pw)
	g := &photoTestGrader{}
	e.srv.SetPhotoGrader(g)
	r := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "dictate"))
	id := objAt(objAt(r.body, "recipients", 0), "items", 0)["dictationIds"].([]any)[0].(string)
	mine, teacher := myDicts+"/"+id, dicts+"/"+id
	submit := map[string]any{"photos": []string{dictationPhoto(t, 120)}}
	result := st.post(mine+"/submit", submit)
	want(t, result, 200, "submit")
	if result.body["marking"] != "working" || g.calls != 0 {
		t.Fatal("submission must not wait on recognition")
	}
	t.Setenv("DICTATION_WEEKLY_YUAN", "0")
	if !e.srv.ProcessPhoto(t.Context()) || st.get(mine).body["marking"] != "waiting" {
		t.Fatal("budget")
	}
	t.Setenv("DICTATION_WEEKLY_YUAN", "200")
	if _, err := e.pool.Exec(t.Context(), "UPDATE dictations SET marking_after=now() WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	if !e.srv.ProcessPhoto(t.Context()) || e.srv.ProcessPhoto(t.Context()) {
		t.Fatal("one job")
	}
	d := st.get(mine).body
	if d["status"] != "published" || d["photos"] == nil || d["readings"] == nil || e.count("SELECT count(*) FROM attempts WHERE context='dictation'") != 12 {
		t.Fatalf("result missing %v %v %v", d["status"], d["marking"], g.calls)
	}
	want(t, w.t2.get(teacher), 404, "private")
	appeal := func(i int, withdraw bool) resp {
		return st.post(mine+"/appeal", map[string]any{"index": i, "withdraw": withdraw})
	}
	want(t, appeal(0, false), 200, "appeal")
	want(t, appeal(0, false), 409, "once")
	queue := objAt(w.t1.get(dicts+"/queue").body, "items", 0)
	if lenOrZero(queue["wordLabels"]) != 13 || lenOrZero(queue["appeals"]) != 1 || lenOrZero(queue["uncertain"]) != 1 {
		t.Fatal(queue)
	}
	resolve := func(d map[string]any) resp {
		objAt(d, "verdicts", 0)["spelling"] = "correct"
		return w.t1.post(teacher+"/publish", map[string]any{"revision": d["revision"], "verdicts": d["verdicts"], "resolve": 0, "comment": ""})
	}
	want(t, resolve(d), 409, "stale")
	want(t, resolve(w.t1.get(teacher).body), 200, "correct")
	want(t, appeal(0, true), 409, "already resolved")
	want(t, appeal(2, false), 200, "appeal second")
	want(t, appeal(2, true), 200, "withdraw")
	want(t, appeal(2, false), 409, "once even if withdrawn")
	if objAt(st.get(mine).body, "readings", 0)["appeal"] != "corrected" || e.count("SELECT count(*) FROM attempts WHERE context='dictation' AND correct") != 12 {
		t.Fatal("correction not reflected")
	}
	want(t, appeal(3, false), 200, "appeal missing part")
	current := w.t1.get(teacher).body
	objAt(current, "verdicts", 3)["pos"] = "wrong"
	want(t, w.t1.post(teacher+"/publish", map[string]any{"revision": current["revision"], "verdicts": current["verdicts"], "resolve": 3, "comment": ""}), 200, "keep omission")
	reviewed := st.get(mine).body
	if objAt(reviewed, "readings", 3)["appeal"] != "upheld" || objAt(reviewed, "verdicts", 3)["pos"] != "blank" {
		t.Fatal("a missing part was not corrected")
	}
	// No transcription in the first slot. Another slot still needs a teacher.
	if _, err := e.pool.Exec(t.Context(), `UPDATE dictations SET verdicts=jsonb_set(
	  (partial_marks #- '{0,reading}'), '{1,spelling}', '"correct"'), published_at=now(), partial_marks=NULL WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(t.Context(), `UPDATE dictations SET verdicts=jsonb_set(verdicts,'{1,pos}','"unclear"') WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	if len(w.t1.get(dicts + "/queue").body["items"].([]any)) != 1 {
		t.Fatal("missing POS review when first word had no reading")
	}
}

func TestUnreadableRetakeSharesWeek(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st := e.client()
	st.loginStudent(w.s1num, w.s1pw)
	g := &photoTestGrader{unread: true}
	e.srv.SetPhotoGrader(g)
	r := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "dictate"))
	id := objAt(objAt(r.body, "recipients", 0), "items", 0)["dictationIds"].([]any)[0].(string)
	mine := myDicts + "/" + id
	send := func(n int) {
		want(t, st.post(mine+"/submit", map[string]any{"photos": []string{dictationPhoto(t, n)}}), 200, "submit")
		if !e.srv.ProcessPhoto(t.Context()) {
			t.Fatal("job not scheduled")
		}
	}
	t.Setenv("DICTATION_WEEKLY_YUAN", "0.10")
	send(120)
	d := st.get(mine).body
	if d["marking"] != "unreadable" || lenOrZero(d["verdicts"]) != 0 || e.count("SELECT count(*) FROM attempts WHERE context='dictation'") != 0 {
		t.Fatal("unreadable must not be graded")
	}
	var oldKey string
	if err := e.pool.QueryRow(t.Context(), "SELECT storage_key FROM dictation_photos WHERE dictation_id=$1", id).Scan(&oldKey); err != nil {
		t.Fatal(err)
	}
	g.unread = false
	send(125)
	var queued int
	if err := e.pool.QueryRow(t.Context(), "SELECT count(*) FROM dictation_photo_deletions WHERE storage_key=$1", oldKey).Scan(&queued); err != nil || queued != 1 {
		t.Fatal("retake should enqueue the old photo once", err, queued)
	}
	if st.get(mine).body["marking"] != "waiting" || e.count("SELECT count(*) FROM marking_spend WHERE micro_yuan=25000") != 1 {
		t.Fatal("retake cannot exceed shared weekly budget")
	}
}
