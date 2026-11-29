package webapp

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHandler(t *testing.T) {
	dir := t.TempDir()
	must := func(name, body string) {
		p := filepath.Join(dir, name)
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	must("index.html", "<html>shell</html>")
	must("assets/app.abc123.js", "js")
	must("sw.js", "sw")
	h, err := Handler(dir)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		path, body, cache string
		code              int
	}{
		{"/", "shell", "no-cache", 200},
		{"/unit/tb1-g3a-u1", "shell", "no-cache", 200},
		{"/teacher/classes/x/data", "shell", "no-cache", 200},
		{"/assets/app.abc123.js", "js", "immutable", 200},
		{"/sw.js", "sw", "no-cache", 200},
		{"/missing.png", "", "", 404},
		{"/../etc/passwd", "shell", "no-cache", 200},
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", c.path, nil))
		if rec.Code != c.code {
			t.Errorf("%s: code %d want %d", c.path, rec.Code, c.code)
			continue
		}
		if !strings.Contains(rec.Body.String(), c.body) || !strings.Contains(rec.Header().Get("Cache-Control"), c.cache) {
			t.Errorf("%s: body %q cache %q", c.path, rec.Body.String(), rec.Header().Get("Cache-Control"))
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("POST", "/", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST: %d", rec.Code)
	}
}
