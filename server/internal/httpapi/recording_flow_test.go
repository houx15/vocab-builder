package httpapi_test

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestRecordingDevicesAndPrivacy(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	a, b := e.client(), e.client()
	for _, p := range []*client{a, b} {
		want(t, p.loginStudent(w.s1num, w.s1pw), 200, "login")
	}
	const endpoint = "/api/v1/me/recordings"
	list := "/api/v1/students/" + w.s1id + "/recordings"
	submit := func(c *client, at time.Time, text, format string) map[string]any {
		id := uuid.NewString()
		r := c.post(endpoint+":upload-url", map[string]any{"recordingId": id, "unitId": unitID, "sentenceId": "s", "textId": text, "activity": "T3_readalong", "sizeBytes": 4, "contentType": format})
		want(t, r, 200, "sign")
		req, _ := http.NewRequest("PUT", e.ts.URL+r.body["uploadUrl"].(string), strings.NewReader("take"))
		for k, v := range r.body["headers"].(map[string]any) {
			req.Header.Set(k, v.(string))
		}
		res, err := c.http.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode >= 300 {
			t.Fatal(res.StatusCode)
		}
		body := map[string]any{"unitId": unitID, "textId": text, "sentenceId": "s", "activity": "T3_readalong", "id": id, "storageKey": r.body["storageKey"], "clientTs": at}
		want(t, c.post(endpoint, body), 201, "register")
		return body
	}
	now := e.clock()
	latest := submit(a, now, "page:", "audio/mp4")
	want(t, a.post(endpoint, latest), 200, "idempotent")
	submit(b, now.Add(-time.Minute), "page:", "audio/wav")
	submit(a, now, "page:"+uuid.NewString(), "audio/wav")
	want(t, w.t2.get(list), 404, "foreign teacher")
	items := w.t1.get(list).body["items"].([]any)
	if len(items) != 2 {
		t.Fatal(len(items))
	}
	var link string
	for _, v := range items {
		r := v.(map[string]any)
		if r["id"] == latest["id"] {
			link = r["playUrl"].(string)
		}
	}
	if link == "" || !strings.Contains(link, "exp=") {
		t.Fatal("lost newer take or unsigned")
	}
	want(t, w.t1.get(link), 200, "hear")
	want(t, w.t1.del("/api/v1/students/"+w.s1id+"?erase=true"), 204, "erase")
	want(t, w.t1.get(link), 404, "gone")
	var n int
	if err := e.pool.QueryRow(context.Background(), "select count(*) from recording_cleanup").Scan(&n); err != nil || n != 0 {
		t.Fatal(err, n)
	}
}

func TestRecordingDeleteRetry(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	ctx := context.Background()
	key := "recordings/" + w.s1id + "/retry.wav"
	path := filepath.Join(e.storage, key)
	if err := os.MkdirAll(path, 0700); err != nil {
		t.Fatal(err)
	}
	// A non-empty directory simulates a storage failure, even when running as root.
	marker := filepath.Join(path, "blocked")
	if err := os.WriteFile(marker, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(ctx, `INSERT INTO recordings(id,student_id,unit_id,text_id,sentence_id,activity,storage_key,client_ts,server_ts) VALUES(gen_random_uuid(),$1,$2,'t','s','T3_readalong',$3,$4,$4)`, w.s1id, unitID, key, e.clock().Add(-90*24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	n, err := e.srv.PurgeExpiredRecordings(ctx)
	if err == nil || n != 1 || e.count("select count(*) from recording_cleanup") != 1 {
		t.Fatal(n, err)
	}
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	if _, err = e.srv.PurgeExpiredRecordings(ctx); err != nil || e.count("select count(*) from recording_cleanup") != 0 {
		t.Fatal(err)
	}
}

func TestRecordingCapacity(t *testing.T) {
	e := setup(t)
	w := makeWorld(e)
	a, b := e.client(), e.client()
	for _, c := range []*client{a, b} {
		want(t, c.loginStudent(w.s1num, w.s1pw), 200, "login")
	}
	// Leave six bytes. Two simultaneous four-byte reservations cannot both fit.
	_, err := e.pool.Exec(context.Background(), "INSERT INTO recording_cleanup(storage_key,due_at,size_bytes) VALUES ('held','infinity',3999999994)")
	if err != nil {
		t.Fatal(err)
	}
	sign := func(c *client, id string) resp {
		return c.post(v1+"me/recordings:upload-url", map[string]any{"recordingId": id, "unitId": unitID, "sentenceId": "s", "textId": "t", "activity": "T3_readalong", "sizeBytes": 4, "contentType": "audio/mp4"})
	}
	results := make(chan resp, 2)
	for _, c := range []*client{a, b} {
		go func() { results <- sign(c, uuid.NewString()) }()
	}
	ok, full := <-results, <-results
	if ok.status != 200 {
		ok, full = full, ok
	}
	want(t, ok, 200, "one fits")
	want(t, full, 413, "quota")
	if full.body["code"] != "recording_capacity" {
		t.Fatal("not a capacity response")
	}
	req, _ := http.NewRequest("PUT", e.ts.URL+ok.body["uploadUrl"].(string), strings.NewReader("larger"))
	res, err := a.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 413 {
		t.Fatal("declared size exceeded", res.StatusCode)
	}
	if _, err = e.pool.Exec(context.Background(), "DELETE FROM recording_cleanup WHERE storage_key='held'"); err != nil {
		t.Fatal(err)
	}
	id := uuid.NewString()
	first := sign(a, id)
	want(t, first, 200, "space available again")
	e.setNow(e.clock().Add(25 * time.Hour))
	retry := sign(a, id)
	want(t, retry, 200, "renew expired pending reservation")
	if retry.body["storageKey"] != first.body["storageKey"] || e.count("SELECT count(*) FROM recording_cleanup WHERE storage_key=$1 AND due_at>$2 AND isfinite(due_at)", first.body["storageKey"], e.clock()) != 1 {
		t.Fatal("reservation not renewed")
	}
}
