package httpapi

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os"
	"path"
	"strings"
	"time"

	"github.com/houx15/vocab-builder/server/internal/blob"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// ContentHandler serves content packs and assets from CONTENT_DIR to logged-in users only
// (SPEC 10.9 "内容包访问"). Access is checked against the session on every request, which
// is stricter than a signed URL; a CDN deployment would switch to signed cookies (decisions.md #39).
func (s *Server) ContentHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p, err := s.authenticate(r.Context(), r)
		if err != nil || p == nil {
			WriteError(w, r, http.StatusUnauthorized, "unauthorized", "请先登录。")
			return
		}
		rel := strings.TrimPrefix(path.Clean("/"+strings.TrimPrefix(r.URL.Path, "/content/")), "/")
		if rel == "" || strings.Contains(rel, "..") {
			WriteError(w, r, http.StatusNotFound, "not_found", "找不到文件。")
			return
		}
		top, rest, _ := strings.Cut(rel, "/")
		if top != "shared" && !s.canReadContentPath(r.Context(), *p, top, rest) {
			WriteError(w, r, http.StatusForbidden, "forbidden", "没有权限访问。")
			return
		}
		files := s.content.Files()
		preview := strings.HasPrefix(rest, "preview/")
		if full, ok := files.LocalPath(rel); ok {
			// local backend (development, e2e): serve the file
			if fi, err := os.Stat(full); err != nil || fi.IsDir() {
				WriteError(w, r, http.StatusNotFound, "not_found", "找不到文件。")
				return
			}
			if preview {
				w.Header().Set("Cache-Control", "private, no-store")
			} else {
				w.Header().Set("Cache-Control", blob.CacheControl(rel))
			}
			http.ServeFile(w, r, full)
			return
		}
		// object storage: send the browser to a short-lived signed URL (decisions.md #67).
		// The service worker caches the result under this /content/ path.
		signed, err := files.SignURL(r.Context(), http.MethodGet, rel, s.cfg.ContentURLTTL, "")
		if err != nil {
			WriteError(w, r, http.StatusNotFound, "not_found", "找不到文件。")
			return
		}
		if left := time.Until(signed.Expires) - 2*time.Minute; !preview && left > 0 {
			w.Header().Set("Cache-Control", fmt.Sprintf("private, max-age=%d", int(left.Seconds())))
		} else {
			w.Header().Set("Cache-Control", "no-store")
		}
		http.Redirect(w, r, signed.URL, http.StatusFound)
	})
}

// canReadTextbook: a student reads only their own textbook; teachers may preview every textbook
// (the 教材内容 page, decisions.md #66).
func (s *Server) canReadTextbook(ctx context.Context, p Principal, textbookID string) bool {
	if p.Type == "student" {
		st, err := s.q.GetActiveStudentByID(ctx, p.ID)
		return err == nil && st.TextbookID == textbookID
	}
	return p.Type == "teacher"
}

// canReadContentPath: <textbook>/<unit>/... files are readable by a student only when the
// unit's book is granted to them (decisions.md #75); textbook-level files (index.json) follow
// canReadTextbook. Teachers read everything.
func (s *Server) canReadContentPath(ctx context.Context, p Principal, textbookID, rest string) bool {
	if !s.canReadTextbook(ctx, p, textbookID) {
		return false
	}
	if p.Type != "student" {
		return true
	}
	dir, tail, nested := strings.Cut(rest, "/")
	if dir == "preview" {
		bookID, key, ok := strings.Cut(tail, "/")
		tb, exists := s.content.Textbook(textbookID)
		if !ok || key == "" || !exists || !tb.HasBook(bookID) {
			return false
		}
		has, err := s.q.HasBookGrant(ctx, db.HasBookGrantParams{StudentID: p.ID, BookID: bookID})
		return err == nil && has
	}
	if !nested {
		return true // a file at the textbook level
	}
	u, ok := s.content.Unit(dir)
	if !ok || u.TextbookID != textbookID {
		return true // not a unit directory (shared textbook assets)
	}
	has, err := s.q.HasBookGrant(ctx, db.HasBookGrantParams{StudentID: p.ID, BookID: u.BookID})
	return err == nil && has
}

// canReadUnit: like canReadContentPath, for API calls about one unit.
func (s *Server) canReadUnit(ctx context.Context, p Principal, u *content.Unit) bool {
	return s.canReadContentPath(ctx, p, u.TextbookID, u.ID+"/x")
}

// currentStudent returns the logged-in student's row.
func (s *Server) currentStudent(ctx context.Context) (db.Student, error) {
	st, err := s.q.GetActiveStudentByID(ctx, mustStudent(ctx))
	if err != nil {
		return st, errUnauthorized()
	}
	return st, nil
}

// ---------------------------------------------------------------- content API

func (s *Server) ListUnits(ctx context.Context, req api.ListUnitsRequestObject) (api.ListUnitsResponseObject, error) {
	p, _ := principalFrom(ctx)
	var textbookID string
	var grants grantSet // students: only granted books are listed
	if p.Type == "student" {
		st, err := s.currentStudent(ctx)
		if err != nil {
			return nil, err
		}
		textbookID = st.TextbookID
		if grants, err = s.grantsOf(ctx, s.q, st.ID); err != nil {
			return nil, err
		}
	} else if req.Params.TextbookId != nil {
		textbookID = *req.Params.TextbookId
	} else {
		textbookID = s.content.DefaultTextbookID()
	}
	tb, ok := s.content.Textbook(textbookID)
	if !ok {
		return nil, errNotFound("教材")
	}
	out := api.UnitCatalog{Textbook: api.TextbookRef{Id: tb.ID, Name: tb.Name}, Books: []api.BookEntry{}}
	for _, u := range tb.Units {
		if grants != nil && !grants.has(u.BookID) {
			continue
		}
		if len(out.Books) == 0 || out.Books[len(out.Books)-1].Id != u.BookID {
			out.Books = append(out.Books, api.BookEntry{Id: u.BookID, Name: u.BookName, Order: len(out.Books) + 1, Units: []api.UnitEntry{}})
		}
		b := &out.Books[len(out.Books)-1]
		b.Units = append(b.Units, api.UnitEntry{Id: u.ID, Title: u.Title, Order: u.Order, WordCount: len(u.Words), TextCount: u.TextCount, PackVersion: u.PackVersion})
	}
	return api.ListUnits200JSONResponse(out), nil
}

func (s *Server) GetUnitManifest(ctx context.Context, req api.GetUnitManifestRequestObject) (api.GetUnitManifestResponseObject, error) {
	p, _ := principalFrom(ctx)
	u, ok := s.content.Unit(req.UnitId)
	if !ok {
		return nil, errNotFound("单元")
	}
	if !s.canReadUnit(ctx, p, u) {
		return nil, errForbidden()
	}
	return api.GetUnitManifest200JSONResponse(api.UnitManifest{
		UnitId: u.ID, PackVersion: u.PackVersion, SchemaVersion: "1.0",
		PackUrl: "/content/" + u.PackPath, AssetBaseUrl: "/content/",
		ExpiresAt: p.ExpiresAt, // access is tied to the session
	}), nil
}

// ---------------------------------------------------------------- transport middleware

// SecurityHeaders sets the standard response headers (SPEC 10.9), including the app's CSP; HSTS for the
// HTML app is set by the front proxy.
// AppCSP is the policy for the web app itself: same-origin plus the object storage origins
// (content and recordings are fetched, shown and played from OSS / the CDN after the /content
// and recording-URL redirects, decisions.md #67); inline style attributes are needed by the
// animation library; blob: for recorded audio playback.
func AppCSP(storageOrigins []string) string {
	extra := ""
	for _, o := range storageOrigins {
		extra += " " + o
	}
	return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
		"img-src 'self' data: blob:" + extra + "; media-src 'self' blob:" + extra + "; connect-src 'self'" + extra + "; " +
		"font-src 'self' data:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
}

func SecurityHeaders(next http.Handler, storageOrigins []string) http.Handler {
	appCSP := AppCSP(storageOrigins)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("X-Frame-Options", "DENY")
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/"):
			h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
			h.Set("Cache-Control", "no-store")
		case strings.HasPrefix(r.URL.Path, "/content/"), strings.HasPrefix(r.URL.Path, "/blob/"):
			h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		default: // the web app shell (WEB_DIR)
			h.Set("Content-Security-Policy", appCSP)
		}
		next.ServeHTTP(w, r)
	})
}

// realIP prefers X-Real-IP when the direct peer is the local reverse proxy.
func realIP(r *http.Request) string {
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		ip = r.RemoteAddr
	}
	if parsed := net.ParseIP(ip); parsed != nil && parsed.IsLoopback() {
		if xr := strings.TrimSpace(r.Header.Get("X-Real-IP")); xr != "" {
			return xr
		}
	}
	return ip
}
