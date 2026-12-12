package blob

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCleanKey(t *testing.T) {
	for _, k := range []string{"", "/abs", "../x", "a/../../x", "a//b", "a\\b", "."} {
		if _, ok := CleanKey(k); ok {
			t.Errorf("CleanKey(%q) accepted", k)
		}
	}
	if k, ok := CleanKey("tb1/u1/pack.abcdef12.json"); !ok || k != "tb1/u1/pack.abcdef12.json" {
		t.Errorf("valid key rejected")
	}
}

func TestImmutableAndCacheControl(t *testing.T) {
	if CacheControl("dictations/student/paper/upload/1.jpg") != "private, no-store" {
		t.Fatal("student photos must not be cached")
	}
	if !Immutable("tb/u/img/w.c64219acc1.webp") || Immutable("tb/index.json") {
		t.Fatal("Immutable")
	}
	if !strings.Contains(CacheControl("a/b.0123456789.mp3"), "immutable") || CacheControl("tb/index.json") != "private, no-cache" {
		t.Fatal("CacheControl")
	}
}

func TestWindowExpiryIsStableWithinAWindow(t *testing.T) {
	base := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	a, b := windowExpiry(base.Add(time.Minute), time.Hour), windowExpiry(base.Add(25*time.Minute), time.Hour)
	if !a.Equal(b) {
		t.Fatalf("same window, different expiry: %v %v", a, b)
	}
	if a.Sub(base.Add(25*time.Minute)) < time.Hour {
		t.Fatalf("expiry shorter than ttl: %v", a)
	}
}

func TestLocalSignedPutGetAndLimits(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	l := &Local{Root: t.TempDir(), RoutePrefix: "/blob/", Key: []byte(strings.Repeat("k", 32)), MaxPutBytes: 10, Now: func() time.Time { return now }}
	put, _ := l.SignURL(ctx, http.MethodPut, "recordings/s/1.webm", 15*time.Minute, "audio/webm")
	if put.Headers["Content-Type"] != "audio/webm" {
		t.Fatal("PUT must carry the content type")
	}
	do := func(method, url, body string) int {
		w := httptest.NewRecorder()
		l.ServeHTTP(w, httptest.NewRequest(method, url, strings.NewReader(body)))
		return w.Code
	}
	if c := do(http.MethodPut, put.URL, "hello"); c != http.StatusNoContent {
		t.Fatalf("put: %d", c)
	}
	if n, err := l.Size(ctx, "recordings/s/1.webm"); err != nil || n != 5 {
		t.Fatalf("size %d %v", n, err)
	}
	if c := do(http.MethodPut, put.URL, "far too long body"); c != http.StatusBadRequest {
		t.Fatalf("oversized put: %d", c)
	}
	get, _ := l.SignURL(ctx, http.MethodGet, "recordings/s/1.webm", 15*time.Minute, "")
	if c := do(http.MethodGet, get.URL, ""); c != http.StatusOK {
		t.Fatalf("get: %d", c)
	}
	if c := do(http.MethodPut, get.URL, "x"); c != http.StatusForbidden {
		t.Fatalf("GET signature used for PUT: %d", c)
	}
	now = now.Add(2 * time.Hour)
	if c := do(http.MethodGet, get.URL, ""); c != http.StatusForbidden {
		t.Fatalf("expired: %d", c)
	}
	if err := l.Delete(ctx, "recordings/s/1.webm"); err != nil {
		t.Fatal(err)
	}
	if _, err := l.Size(ctx, "recordings/s/1.webm"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("after delete: %v", err)
	}
	if dirs, _ := l.ListDirs(ctx, ""); len(dirs) != 1 || dirs[0] != "recordings" {
		t.Fatalf("ListDirs: %v", dirs)
	}
}

func TestCDNTypeA(t *testing.T) {
	got := CDNTypeA("domain.example.com", "/video/standard/1K.html", "aliyuncdnexp1234", time.Unix(1444435200, 0))
	if !strings.HasPrefix(got, "https://domain.example.com/video/standard/1K.html?auth_key=1444435200-0-0-") {
		t.Fatalf("got %s", got)
	}
	sum := md5.Sum([]byte("/video/standard/1K.html-1444435200-0-0-aliyuncdnexp1234"))
	if !strings.HasSuffix(got, hex.EncodeToString(sum[:])) {
		t.Fatalf("hash mismatch: %s", got)
	}
}
