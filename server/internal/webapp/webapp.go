// Package webapp serves the built single-page app (web/dist) with SPA fallback.
package webapp

import (
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// Handler serves files from dir. Unknown paths without a file extension fall back to
// index.html (client-side routes). Hashed build assets are cached forever; the shell,
// service worker and manifest are always revalidated so a deploy is picked up at once.
func Handler(dir string) (http.Handler, error) {
	if _, err := os.Stat(filepath.Join(dir, "index.html")); err != nil {
		return nil, err
	}
	fs := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := path.Clean("/" + r.URL.Path)
		if p != "/" {
			if st, err := os.Stat(filepath.Join(dir, filepath.FromSlash(p))); err != nil || st.IsDir() {
				if path.Ext(p) != "" {
					http.NotFound(w, r)
					return
				}
				p = "/" // client-side route
			}
		}
		switch {
		case strings.HasPrefix(p, "/assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		case p == "/" || p == "/index.html" || p == "/sw.js" || p == "/registerSW.js" || strings.HasSuffix(p, ".webmanifest"):
			w.Header().Set("Cache-Control", "no-cache")
		default:
			w.Header().Set("Cache-Control", "public, max-age=3600")
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = p
		if p == "/" {
			http.ServeFile(w, r2, filepath.Join(dir, "index.html"))
			return
		}
		fs.ServeHTTP(w, r2)
	}), nil
}
