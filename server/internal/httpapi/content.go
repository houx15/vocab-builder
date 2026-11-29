package httpapi

import (
	"context"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

var hashedName = regexp.MustCompile(`\.[0-9a-f]{8,}\.[a-z0-9]+$`)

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
		top, _, _ := strings.Cut(rel, "/")
		if top != "shared" && !s.canReadTextbook(r.Context(), *p, top) {
			WriteError(w, r, http.StatusForbidden, "forbidden", "没有权限访问。")
			return
		}
		full := filepath.Join(s.content.Root(), filepath.FromSlash(rel))
		if fi, err := os.Stat(full); err != nil || fi.IsDir() {
			WriteError(w, r, http.StatusNotFound, "not_found", "找不到文件。")
			return
		}
		if hashedName.MatchString(rel) {
			// content-hashed file names never change (SPEC 10.11); "private" keeps shared caches out
			w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "private, no-cache")
		}
		http.ServeFile(w, r, full)
	})
}

func (s *Server) canReadTextbook(ctx context.Context, p Principal, textbookID string) bool {
	if p.Type == "student" {
		st, err := s.q.GetActiveStudentByID(ctx, p.ID)
		if err != nil {
			return false
		}
		c, err := s.q.GetClassByID(ctx, st.ClassID)
		return err == nil && c.TextbookID == textbookID
	}
	classes, err := s.q.ListClassesForTeacher(ctx, p.ID)
	if err != nil {
		return false
	}
	for _, c := range classes {
		if c.TextbookID == textbookID {
			return true
		}
	}
	return false
}

// studentClass returns the current student's row and class.
func (s *Server) studentClass(ctx context.Context) (db.Student, db.Class, error) {
	st, err := s.q.GetActiveStudentByID(ctx, mustStudent(ctx))
	if err != nil {
		return st, db.Class{}, errUnauthorized()
	}
	c, err := s.q.GetClassByID(ctx, st.ClassID)
	return st, c, err
}

// ---------------------------------------------------------------- content API

func (s *Server) ListUnits(ctx context.Context, req api.ListUnitsRequestObject) (api.ListUnitsResponseObject, error) {
	p, _ := principalFrom(ctx)
	var textbookID string
	if p.Type == "student" {
		_, c, err := s.studentClass(ctx)
		if err != nil {
			return nil, err
		}
		textbookID = c.TextbookID
	} else {
		if req.Params.ClassId == nil {
			return nil, errBadRequest("请指定班级。")
		}
		c, err := s.ownClass(ctx, *req.Params.ClassId)
		if err != nil {
			return nil, err
		}
		textbookID = c.TextbookID
	}
	tb, ok := s.content.Textbook(textbookID)
	if !ok {
		return nil, errNotFound("教材")
	}
	out := api.UnitCatalog{Textbook: api.TextbookRef{Id: tb.ID, Name: tb.Name}, Books: []api.BookEntry{}}
	for _, u := range tb.Units {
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
	if !s.canReadTextbook(ctx, p, u.TextbookID) {
		return nil, errForbidden()
	}
	return api.GetUnitManifest200JSONResponse(api.UnitManifest{
		UnitId: u.ID, PackVersion: u.PackVersion, SchemaVersion: "1.0",
		PackUrl: "/content/" + u.PackPath, AssetBaseUrl: "/content/",
		ExpiresAt: p.ExpiresAt, // access is tied to the session
	}), nil
}

// ---------------------------------------------------------------- transport middleware

// SecurityHeaders sets the standard response headers (SPEC 10.9). CSP / HSTS for the
// HTML app are set by the front proxy that serves it; these cover API + content responses.
// AppCSP is the policy for the web app itself: everything same-origin; inline style
// attributes are needed by the animation library; blob: for recorded audio playback.
const AppCSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self' data:; " +
	"worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"

func SecurityHeaders(next http.Handler) http.Handler {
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
			h.Set("Content-Security-Policy", AppCSP)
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
