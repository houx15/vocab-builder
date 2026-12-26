package httpapi_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/blob"
	"github.com/houx15/vocab-builder/server/internal/httpapi"
)

const dicts = "/api/v1/dictations"
const myDicts = "/api/v1/me/dictations"

func TestDictationUploadLimit(t *testing.T) {
	h, err := httpapi.RequestValidator(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("oversized request reached the handler")
	}))
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", myDicts+"/"+uuid.NewString()+"/submit", strings.NewReader("{}"))
	r.Header.Set("Content-Type", "application/json")
	r.ContentLength = (17 << 20) + 1
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 before JSON validation, got %d", w.Code)
	}
}

func dictationPhoto(t *testing.T, width int) string {
	t.Helper()
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewGray(image.Rect(0, 0, width, 20)), nil); err != nil {
		t.Fatal(err)
	}
	b.WriteString("private metadata")
	return base64.StdEncoding.EncodeToString(b.Bytes())
}

func TestDictation(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	sc, other := e.client(), e.client()
	want(t, sc.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, other.loginStudent(w.s2num, w.s2pw), 200, "login other")
	create := map[string]any{"studentIds": []string{w.s1id}, "title": "单元复习", "pace": "normal", "count": 20, "shuffle": false, "preview": true}
	want(t, e.client().get(dicts), 401, "anonymous")
	want(t, sc.post(dicts, create), 403, "student cannot assign")
	want(t, w.t2.post(dicts, create), 404, "other teacher cannot assign")
	want(t, w.t1.do("POST", dicts, create, false), 403, "CSRF")
	r := w.t1.post(dicts, create)
	want(t, r, 200, "preview empty")
	if len(r.body["items"].([]any)[0].(map[string]any)["words"].([]any)) != 0 {
		t.Fatal("students with no learning history must not get words")
	}
	create["preview"] = false
	want(t, w.t1.post(dicts, create), 400, "cannot assign empty")
	first, second := unitID+"-w001", unitID+"-w002"
	r = sc.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{
		attempt(first, "learn", "S5_spell", true, 0, e.clock()), attempt(second, "learn", "S5_spell", true, 0, e.clock()),
		attempt(first, "learn", "D_spell", true, 0, e.clock()), attempt(second, "dictation", "D_spell", true, 0, e.clock()),
	}})
	want(t, r, 200, "learn two words")
	if len(r.body["acceptedIds"].([]any)) != 2 || len(r.body["rejected"].([]any)) != 2 {
		t.Fatal("dictation attempts are server-only")
	}
	id, _ := studentWithBooks(e, w.t1, "4011", bookA)
	create["studentIds"] = []string{w.s1id, id}
	want(t, w.t1.post(dicts, create), 400, "all or none")
	create["studentIds"] = []string{w.s1id}
	create["preview"] = true
	r = w.t1.post(dicts, create)
	want(t, r, 200, "preview")
	preview := r.body["items"].([]any)[0].(map[string]any)
	if preview["id"] != uuid.Nil.String() || len(preview["words"].([]any)) != 2 || len(w.t1.get(dicts).body["items"].([]any)) != 0 {
		t.Fatalf("preview must not persist: %s", r.raw)
	}
	create["preview"] = false
	r = w.t1.post(dicts, create)
	want(t, r, 200, "publish assignment")
	item := r.body["items"].([]any)[0].(map[string]any)
	words := item["words"].([]any)
	if item["status"] != "assigned" || len(words) != 2 || words[0].(map[string]any)["pos"] != "n." || words[0].(map[string]any)["wordId"] != first {
		t.Fatalf("unexpected assignment %s", r.raw)
	}
	did := item["id"].(string)
	teacher, student := dicts+"/"+did, myDicts+"/"+did
	if len(sc.get(myDicts).body["items"].([]any)) != 1 || len(other.get(myDicts).body["items"].([]any)) != 0 || len(w.t2.get(dicts).body["items"].([]any)) != 0 {
		t.Fatal("list isolation")
	}
	want(t, w.t2.get(teacher), 404, "teacher isolation")
	want(t, other.get(student), 404, "student isolation")
	want(t, sc.get(teacher), 403, "teacher role")
	photo := dictationPhoto(t, 20)
	upload := map[string]any{"photos": []string{photo, photo}}
	grade := map[string]any{"verdicts": []any{
		map[string]string{"spelling": "blank", "meaning": "correct", "pos": "correct"},
		map[string]string{"spelling": "correct", "meaning": "close", "pos": "blank"},
	}, "comment": "继续加油！"}
	want(t, w.t1.post(teacher+"/publish", grade), 409, "grade before submission")
	want(t, w.t1.post(teacher+"/redo", nil), 409, "redo before grading")
	want(t, other.post(student+"/submit", upload), 404, "another student's paper")
	for _, photos := range [][]string{{}, {photo, "not a photo"}, {dictationPhoto(t, 1601)}, {base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0}, (2<<20)+1))}, {photo, photo, photo, photo, photo, photo, photo}} {
		want(t, sc.post(student+"/submit", map[string]any{"photos": photos}), 400, "invalid photo batch")
	}
	if e.count("SELECT count(*) FROM dictation_photos") != 0 {
		t.Fatal("invalid upload partially saved")
	}
	handedIn := e.clock()
	for _, r := range doublePost(sc, student+"/submit", upload) {
		want(t, r, 200, "submit")
		if r.body["status"] != "submitted" || r.body["photoCount"] != float64(2) || r.body["photos"] != nil {
			t.Fatal("submission should be idempotent and omit photos")
		}
	}
	want(t, sc.post(student+"/submit", map[string]any{"photos": []string{photo}}), 409, "conflicting photos")
	want(t, w.t2.get(teacher), 404, "another teacher's photo")
	for _, res := range []resp{w.t1.get(dicts), sc.get(myDicts), sc.get(student)} {
		if bytes.Contains(res.raw, []byte(`"photos"`)) {
			t.Fatal("photos outside teacher detail")
		}
	}
	r = w.t1.get(teacher)
	want(t, r, 200, "teacher detail")
	photos := r.body["photos"].([]any)
	stored, err := base64.StdEncoding.DecodeString(photos[0].(string))
	if err != nil || len(photos) != 2 || bytes.Contains(stored, []byte("private metadata")) {
		t.Fatal("expected two sanitized JPEGs")
	}
	if _, err = jpeg.Decode(bytes.NewReader(stored)); err != nil {
		t.Fatal(err)
	}
	want(t, w.t2.post(teacher+"/publish", grade), 404, "another teacher's paper")
	want(t, w.t1.post(teacher+"/publish", map[string]any{"verdicts": grade["verdicts"].([]any)[:1], "comment": ""}), 400, "missing verdict")
	e.setNow(e.clock().Add(time.Hour))
	for _, r := range doublePost(w.t1, teacher+"/publish", grade) {
		want(t, r, 200, "publish once")
	}
	grade["comment"] = "changed"
	want(t, w.t1.post(teacher+"/publish", grade), 409, "already published")
	r = sc.get(student)
	if r.body["status"] != "published" || len(r.body["verdicts"].([]any)) != 2 || r.body["comment"] != "继续加油！" {
		t.Fatalf("student result: %s", r.raw)
	}
	if e.count("SELECT count(*) FROM attempts WHERE context='dictation' AND activity='D_spell'") != 2 ||
		e.count("SELECT count(*) FROM word_states WHERE word_id=$1 AND needs_relearn AND lapse_count=1", first) != 1 ||
		e.count("SELECT count(*) FROM word_states WHERE word_id=$1 AND review_stage=0 AND last_correct_at=$2 AND next_review_at=$3", second, handedIn, e.clock().Add(23*time.Hour)) != 1 {
		t.Fatal("only wrong spellings trigger relearn; right answer must not advance schedule")
	}
	retries := doublePost(w.t1, teacher+"/redo", nil)
	r = retries[0]
	want(t, r, 200, "redo")
	want(t, retries[1], 200, "redo replay")
	if retries[1].body["id"] != r.body["id"] {
		t.Fatal("duplicate retry should not create two assignments")
	}
	if r.body["id"] == did || len(r.body["words"].([]any)) != 1 || r.body["words"].([]any)[0].(map[string]any)["wordId"] != first {
		t.Fatalf("redo: %s", r.raw)
	}
	create["preview"] = true
	r = w.t1.post(dicts, create)
	if len(r.body["items"].([]any)[0].(map[string]any)["words"].([]any)) != 1 {
		t.Fatal("correct word should be on cooldown")
	}
	if n, err := e.srv.PurgeExpiredDictationPhotos(context.Background()); n != 0 || err != nil {
		t.Fatal("early purge", n, err)
	}
	e.setNow(e.clock().Add(90 * 24 * time.Hour))
	w.t1.loginTeacher("teacher1", "password-one!")
	if r = w.t1.get(teacher); r.body["photoCount"] != float64(0) || r.body["photos"] != nil {
		t.Fatal("expired photos must not be served")
	}
	if n, err := e.srv.PurgeExpiredDictationPhotos(context.Background()); n != 2 || err != nil {
		t.Fatal("purge", n, err)
	}
	r = w.t1.get(teacher)
	if r.body["status"] != "published" || len(r.body["verdicts"].([]any)) != 2 {
		t.Fatal("grading must survive photo expiry")
	}
	want(t, sc.loginStudent(w.s1num, w.s1pw), 200, "login again")
	redoID := retries[0].body["id"].(string)
	want(t, sc.post(myDicts+"/"+redoID+"/submit", upload), 200, "submit second paper")
	queue := w.t1.get(dicts + "/queue")
	want(t, queue, 200, "marking queue")
	if len(queue.body["items"].([]any)) != 1 || objAt(queue.body, "items", 0)["id"] != redoID || objAt(queue.body, "items", 0)["redoOf"] != did || w.t1.get(v1 + "tasks").body["pendingMark"] != float64(1) {
		t.Fatal("standalone redo missing")
	}
	archive := w.t1.get(dicts + "/queue?status=published")
	if len(archive.body["items"].([]any)) != 1 || objAt(archive.body, "items", 0)["id"] != did {
		t.Fatal("old result missing")
	}
	w.t2.loginTeacher("teacher2", "password-two!")
	if len(w.t2.get(dicts + "/queue").body["items"].([]any)) != 0 {
		t.Fatal("foreign paper")
	}
	want(t, sc.get(dicts+"/queue"), 403, "student queue")
	keys := dictationKeys(t, e, redoID)
	if len(keys) != 2 {
		t.Fatal("expected two uploaded objects")
	}
	for _, key := range keys {
		if _, err := e.photos.Size(t.Context(), key); err != nil {
			t.Fatal(err)
		}
		want(t, w.t1.get("/blob/"+key), 403, "no unsigned public photo URL")
	}
	want(t, w.t1.del("/api/v1/students/"+w.s1id+"?erase=true"), 204, "erase")
	for _, key := range keys {
		if _, err := e.photos.Size(t.Context(), key); !errors.Is(err, blob.ErrNotFound) {
			t.Fatal("photo still present after erasure", err)
		}
	}
	if e.count("SELECT count(*) FROM dictations") != 0 || e.count("SELECT count(*) FROM dictation_photos") != 0 {
		t.Fatal("dictation data left after erasure")
	}
}

// A second tap may arrive while a previous request is waiting for a response.
func doublePost(c *client, path string, body any) [2]resp {
	done := make(chan resp, 1)
	go func() { defer close(done); done <- c.post(path, body) }()
	return [2]resp{c.post(path, body), <-done}
}

func TestDictationMultipleStudents(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	secondID, pw := studentWithBooks(e, w.t1, "5111", bookA)
	a, b := e.client(), e.client()
	want(t, a.loginStudent(w.s1num, w.s1pw), 200, "first student")
	want(t, b.loginStudent("5111", pw), 200, "second student")
	for i, c := range []*client{a, b} {
		word := []string{unitID + "-w001", unitID + "-w002"}[i]
		want(t, c.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt(word, "learn", "S1_view", true, 0, e.clock())}}), 200, "start learning")
	}
	request := map[string]any{"studentIds": []string{secondID, w.s1id}, "title": "纸笔听写", "pace": "slow", "count": 51, "shuffle": true, "preview": false}
	want(t, w.t1.post(dicts, request), 400, "too many words")
	request["count"] = 50
	r := w.t1.post(dicts, request)
	want(t, r, 200, "assign both")
	items := r.body["items"].([]any)
	if len(items) != 2 {
		t.Fatal("expected two separate papers")
	}
	first := items[1].(map[string]any)
	second := items[0].(map[string]any)
	if first["studentId"] != w.s1id || first["words"].([]any)[0].(map[string]any)["wordId"] != unitID+"-w001" ||
		second["studentId"] != secondID || second["words"].([]any)[0].(map[string]any)["wordId"] != unitID+"-w002" {
		t.Fatalf("each paper should use the student's own words: %s", r.raw)
	}
	path := "/" + first["id"].(string)
	want(t, b.get(myDicts+path), 404, "same teacher, different student")
	want(t, b.post(myDicts+path+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 40)}}), 404, "cannot submit a classmate's paper")
	image := dictationPhoto(t, 1600)
	want(t, a.post(myDicts+path+"/submit", map[string]any{"photos": []string{image, image, image, image, image, image}}), 200, "six pages")
	grade := map[string]any{"verdicts": []any{map[string]string{"spelling": "correct", "meaning": "wrong", "pos": "blank"}}, "comment": ""}
	want(t, w.t1.post(dicts+path+"/publish", grade), 200, "perfect spelling")
	want(t, w.t1.post(dicts+path+"/redo", nil), 409, "no misspellings")
	want(t, w.t1.del("/api/v1/students/"+w.s1id), 204, "soft delete")
	want(t, w.t1.get(dicts+path), 404, "no access to deleted student's photos")
	if len(w.t1.get(dicts).body["items"].([]any)) != 1 {
		t.Fatal("soft-deleted student in list")
	}
}
