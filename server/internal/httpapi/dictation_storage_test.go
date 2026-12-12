package httpapi_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/houx15/vocab-builder/server/internal/blob"
)

// Exercise real local file writes, including ambiguous failures where a
// remote store accepted the write but its response did not reach the API.
type faultyPhotoStore struct {
	blob.Store
	failPut    atomic.Bool
	failDelete atomic.Bool
	reads      atomic.Int32
}

func (s *faultyPhotoStore) Put(ctx context.Context, key string, r io.Reader, n int64, typ string) error {
	if typ != "image/jpeg" || !strings.HasPrefix(key, "dictations/") {
		return errors.New("unexpected storage path or type")
	}
	if err := s.Store.Put(ctx, key, r, n, typ); err != nil {
		return err
	}
	if strings.HasSuffix(key, "/2.jpg") && s.failPut.Swap(false) {
		return errors.New("lost object-store response")
	}
	return nil
}
func (s *faultyPhotoStore) Delete(ctx context.Context, key string) error {
	if s.failDelete.Swap(false) {
		return errors.New("object store temporarily unavailable")
	}
	return s.Store.Delete(ctx, key)
}
func (s *faultyPhotoStore) Read(ctx context.Context, key string) ([]byte, error) {
	s.reads.Add(1)
	return s.Store.Read(ctx, key)
}

func TestDictationObjectRecovery(t *testing.T) {
	ctx := t.Context()
	store := &faultyPhotoStore{Store: &blob.Local{Root: t.TempDir()}}
	e := setupStorage(t, "../../../content", store)
	w := makeWorld(e)
	c := e.client()
	want(t, c.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, c.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt(unitID+"-w001", "learn", "S1_view", true, 0, e.clock())}}), 200, "learn")
	r := w.t1.post(dicts, map[string]any{"studentIds": []string{w.s1id}, "title": "单元复习", "pace": "normal", "count": 1, "shuffle": false, "preview": false})
	want(t, r, 200, "assign")
	id := r.body["items"].([]any)[0].(map[string]any)["id"].(string)
	paper := dicts + "/" + id
	submit := myDicts + "/" + id + "/submit"
	body := map[string]any{"photos": []string{dictationPhoto(t, 40), dictationPhoto(t, 50)}}
	prefix := "dictations/" + w.s1id + "/" + id + "/"
	// Same store, different prefix. Dictation cleanup must never remove recordings.
	rec := "recordings/" + w.s1id + "/rec.webm"
	if err := store.Store.Put(ctx, rec, bytes.NewBufferString("audio"), 5, "audio/webm"); err != nil {
		t.Fatal(err)
	}

	store.failPut.Store(true)
	store.failDelete.Store(true)
	want(t, c.post(submit, body), 500, "failed upload")
	if e.count("SELECT count(*) FROM dictation_photos") != 0 || e.count("SELECT count(*) FROM dictation_photo_deletions") != 1 ||
		c.get(myDicts + "/" + id).body["status"] != "assigned" {
		t.Fatal("failed upload must roll back and retain only the failed delete")
	}
	var orphan string
	if err := e.pool.QueryRow(ctx, "SELECT storage_key FROM dictation_photo_deletions").Scan(&orphan); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(orphan, prefix) {
		t.Fatalf("wrong key: %s", orphan)
	}
	if _, err := store.Size(ctx, orphan); err != nil {
		t.Fatal("expected pending object", err)
	}

	want(t, c.post(submit, body), 200, "retry")
	want(t, c.post(submit, body), 200, "duplicate")
	keys := dictationKeys(t, e, id)
	if len(keys) != 2 || keys[0] == orphan || !strings.HasPrefix(keys[0], prefix) {
		t.Fatal("retry must use new keys")
	}
	want(t, w.t2.get(paper), 404, "isolation before object read")
	want(t, c.get(myDicts+"/"+id), 200, "student sees only summary")
	want(t, w.t1.get(dicts), 200, "teacher list")
	if store.reads.Load() != 0 {
		t.Fatal("unauthorized or list requests should not read objects")
	}
	want(t, w.t1.get(paper), 200, "authorized photo read")
	if store.reads.Load() != 2 {
		t.Fatal("the teacher should see both pages")
	}

	e.setNow(e.clock().Add(2 * time.Hour))
	if n, err := e.srv.PurgeExpiredDictationPhotos(ctx); n != 1 || err != nil {
		t.Fatal("retry orphan deletion", n, err)
	}
	if _, err := store.Size(ctx, orphan); !errors.Is(err, blob.ErrNotFound) {
		t.Fatal("orphan not deleted")
	}
	for _, k := range keys {
		if _, err := store.Size(ctx, k); err != nil {
			t.Fatal("live upload lost", err)
		}
	}

	store.failDelete.Store(true)
	e.setNow(e.clock().Add(90 * 24 * time.Hour))
	if n, err := e.srv.PurgeExpiredDictationPhotos(ctx); n != 1 || err == nil {
		t.Fatal("unavailable first object must not block second", n, err)
	}
	if n, err := e.srv.PurgeExpiredDictationPhotos(ctx); n != 1 || err != nil {
		t.Fatal("retry expiration", n, err)
	}
	for _, k := range keys {
		if _, err := store.Size(ctx, k); !errors.Is(err, blob.ErrNotFound) {
			t.Fatal("expired object not removed", err)
		}
	}
	if _, err := store.Size(ctx, rec); err != nil {
		t.Fatal("unrelated recording deleted")
	}
}

func dictationKeys(t *testing.T, e *env, id string) []string {
	t.Helper()
	rows, err := e.pool.Query(t.Context(), "SELECT storage_key FROM dictation_photos WHERE dictation_id=$1 ORDER BY page", id)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			t.Fatal(err)
		}
		keys = append(keys, k)
	}
	if rows.Err() != nil {
		t.Fatal(rows.Err())
	}
	return keys
}
