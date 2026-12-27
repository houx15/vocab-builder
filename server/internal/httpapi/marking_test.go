package httpapi_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"testing"
	"time"
)

type testTranscription []dictationreader.Line

func (p testTranscription) Read(context.Context, []byte) ([]dictationreader.Line, dictationreader.Usage, error) {
	return p, dictationreader.Usage{}, nil
}

func TestMarkingAndCorrections(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	st := e.client()
	want(t, st.loginStudent(w.s1num, w.s1pw), 200, "login")
	r := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "dictate"))
	want(t, r, 200, "task")
	task := v1 + "tasks/" + r.body["id"].(string)
	id := objAt(objAt(r.body, "recipients", 0), "items", 0)["dictationIds"].([]any)[0].(string)
	mine, teacher := myDicts+"/"+id, dicts+"/"+id
	d := st.get(mine).body
	lines := testTranscription{}
	for i := range 13 {
		lines = append(lines, dictationreader.Line{N: i + 1, EN: objAt(d, "words", i)["text"].(string), Box: []int{10, 10 + i*50, 300, 40}})
	}
	lines[0].Unclear = true
	lines[1].EN = "incorrect"
	lines[1].Box = []int{-1, 200, 100, 100}
	e.srv.SetPaperReader(lines)
	e.setNow(e.clock().Add(time.Minute))
	photo := map[string]any{"photos": []string{markedForm(t)}}
	submitted := st.post(mine+"/submit", photo)
	want(t, submitted, 200, "submit")
	if submitted.body["status"] != "published" || objAt(submitted.body, "verdicts", 0)["spelling"] != "unclear" {
		t.Fatal("missing immediate grade")
	}
	check := func(right, total int) {
		t.Helper()
		report := w.t1.get(task + "/report?studentId=" + w.s1id)
		want(t, report, 200, "report")
		summary := objAt(report.body, "recipients", 0)["summary"].(map[string]any)
		if summary["dictationCorrect"] != float64(right) || summary["dictationTotal"] != float64(total) {
			t.Fatalf("wrong rate: %v/%v", summary["dictationCorrect"], summary["dictationTotal"])
		}
		for _, view := range []*client{st, w.t1} {
			url := teacher
			if view == st {
				url = mine
			}
			data := view.get(url).body
			hits, n := 0, 0
			for _, v := range data["verdicts"].([]any) {
				switch v.(map[string]any)["spelling"] {
				case "correct":
					hits++
					n++
				case "unclear":
				default:
					n++
				}
			}
			if n != total || hits != right {
				t.Fatal("paper disagrees")
			}
		}
		detail := w.t1.get(task).body
		if objAt(objAt(detail, "recipients", 0), "items", 0)["accuracy"] != 100*float64(right)/float64(total) {
			t.Fatal("task disagrees")
		}
		// All partial answers are visible above, including on the pupil side.
		// A rollback publisher must not materialize any answer twice.
		if total < 13 {
			total, right = 0, 0
		}
		var count, hits int
		if err := e.pool.QueryRow(t.Context(), "SELECT count(*),count(*) FILTER(WHERE correct) FROM attempts WHERE context='dictation'").Scan(&count, &hits); err != nil || count != total || hits != right {
			t.Fatal(count, hits, err)
		}
	}
	check(11, 12)
	var pending bool
	if err := e.pool.QueryRow(t.Context(), "SELECT published_at IS NULL AND verdicts='[]'::jsonb FROM dictations WHERE id=$1", id).Scan(&pending); err != nil || !pending {
		t.Error("old program would treat partial as published")
	}
	for _, path := range []string{"tasks?view=desk", "tasks?view=history&dueFrom=2099-01-01"} {
		if w.t1.get(v1 + path).body["pendingMark"] != float64(1) {
			t.Fatal("global inbox missing on " + path)
		}
	}
	if len(w.t1.get(dicts + "/queue").body["items"].([]any)) != 1 {
		t.Fatal("missing pending paper")
	}
	e.setNow(e.clock().Add(24 * time.Hour))
	original := w.t1.get(teacher).body
	boxes, _ := original["boxes"].(map[string]any)
	if boxes["0"] == nil || boxes["1"] != nil {
		t.Fatal("bounds")
	}
	grade := map[string]any{"revision": original["revision"], "comment": "", "verdicts": original["verdicts"]}
	objAt(grade, "verdicts", 0)["spelling"] = "correct"
	url := teacher + "/publish"
	want(t, w.t2.post(url, grade), 404, "other teacher")
	res := w.t1.post(url, grade)
	want(t, res, 200, "resolve")
	check(12, 13)
	if len(w.t1.get(dicts + "/queue").body["items"].([]any)) != 0 {
		t.Fatal("still pending")
	}
	objAt(grade, "verdicts", 1)["spelling"] = "correct"
	want(t, w.t1.post(url, grade), 409, "stale editor")
	grade["revision"] = res.body["revision"]
	res = w.t1.post(url, grade)
	want(t, res, 200, "correct")
	check(13, 13)
	objAt(grade, "verdicts", 1)["spelling"] = "wrong"
	grade["revision"] = res.body["revision"]
	want(t, w.t1.post(url, grade), 200, "undo")
	want(t, st.post(mine+"/submit", photo), 200, "replay")
	check(12, 13)
	var n int
	if err := e.pool.QueryRow(t.Context(), "SELECT count(*) FROM leaf_awards WHERE student_id=$1", w.s1id).Scan(&n); err != nil || n != 12 {
		t.Errorf("leaves after undo: %d", n)
	}
	// A leaf earned earlier cannot be retracted by correcting this paper.
	w0 := objAt(d, "words", 0)
	if _, err := e.pool.Exec(t.Context(), "update leaf_awards set earned_at=earned_at-interval '1 day' where student_id=$1 and spelling=lower($2::text)", w.s1id, w0["text"]); err != nil {
		t.Fatal(err)
	}
	grade["revision"] = w.t1.get(teacher).body["revision"]
	objAt(grade, "verdicts", 0)["spelling"] = "wrong"
	want(t, w.t1.post(url, grade), 200, "another source")
	if err := e.pool.QueryRow(t.Context(), "SELECT count(*) FROM leaf_awards WHERE student_id=$1", w.s1id).Scan(&n); err != nil || n != 12 {
		t.Errorf("earlier award lost: %d", n)
	}
}

func markedForm(t *testing.T) string {
	pic := image.NewGray(image.Rect(0, 0, 760, 640))
	rect := func(x, y, w, h int, b uint8) {
		draw.Draw(pic, image.Rect(x, y, x+w, y+h), image.NewUniform(color.Gray{Y: b}), image.Point{}, draw.Src)
	}
	rect(0, 0, 760, 640, 255)
	for _, x := range []int{0, 744} {
		for _, y := range []int{121, 624} {
			rect(x, y, 16, 16, 0)
		}
	}
	rect(4, 125, 8, 8, 255)
	for i := 0; i <= 3; i++ {
		rect(22+i*238, 143, 2, 475, 50)
	}
	for i := 0; i <= 5; i++ {
		rect(22, 143+i*95, 716, 2, 50)
	}
	for i := 0; i < 5; i++ {
		for j := 0; j < 3; j++ {
			rect(29+j*238, 150+i*95, 6, 11, 60)
		}
	}
	rect(262, 525, 480, 98, 255)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, pic, nil); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

type observeReader struct{ width int }

func (r *observeReader) Read(_ context.Context, p []byte) ([]dictationreader.Line, dictationreader.Usage, error) {
	c, _ := jpeg.DecodeConfig(bytes.NewReader(p))
	r.width = c.Width
	return nil, dictationreader.Usage{}, nil
}
func TestUnreadAndCrop(t *testing.T) {
	for _, printed := range []bool{false, true} {
		e := setup(t)
		w := makeWorld(e)
		st := e.client()
		want(t, st.loginStudent(w.s1num, w.s1pw), 200, "login")
		r := w.t1.post(v1+"tasks", taskInput([]string{w.s1id}, "dictate"))
		id := objAt(objAt(r.body, "recipients", 0), "items", 0)["dictationIds"].([]any)[0].(string)
		reader := new(observeReader)
		e.srv.SetPaperReader(reader)
		photo := dictationPhoto(t, 20)
		if printed {
			photo = markedForm(t)
		}
		res := st.post(myDicts+"/"+id+"/submit", map[string]any{"photos": []string{photo}})
		want(t, res, 200, "submit")
		if res.body["status"] != "submitted" || res.body["automatic"] == true || len(res.body["verdicts"].([]any)) != 0 {
			t.Error("unread answers published")
		}
		if (!printed && reader.width != 0) || (printed && (reader.width < 700 || reader.width > 720)) {
			t.Errorf("outbound width %d", reader.width)
		}
	}
}
