package httpapi

import (
	"context"
	"errors"
	"fmt"
	"github.com/houx15/vocab-builder/server/internal/blob"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
)

// Server implements api.StrictServerInterface.
type Server struct {
	Unimplemented // fallback (501) for anything not implemented yet
	cfg           config.Config
	pool          *pgxpool.Pool
	q             *db.Queries
	content       *content.Store
	recordings    blob.Store // private storage for read-along recordings
	reader        pageReader
	grader        photoGrader
	photos        blob.Store // private dictations/ objects, never exposed via signed URLs
	mp            mastery.Params
	log           *slog.Logger
	now           func() time.Time // injectable clock (tests simulate "tomorrow")
}

var _ api.StrictServerInterface = (*Server)(nil)

func New(cfg config.Config, pool *pgxpool.Pool, store *content.Store, recordings, photos blob.Store, log *slog.Logger) (*Server, error) {
	mp, err := mastery.ParamsFrom(cfg)
	if err != nil {
		return nil, err
	}
	if local, ok := recordings.(*blob.Local); ok {
		local.CheckUpload = func(ctx context.Context, key string, size int64) error {
			var allowed bool
			err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM recording_cleanup WHERE storage_key=$1 AND size_bytes=$2 AND size_bytes>0 AND isfinite(due_at))`, key, size).Scan(&allowed)
			if err != nil {
				return err
			}
			if !allowed {
				return blob.ErrNotFound
			}
			return nil
		}
	}
	return &Server{grader: photoConfig(), cfg: cfg, pool: pool, q: db.New(pool), content: store, recordings: recordings, photos: photos, mp: mp, log: log, now: time.Now}, nil
}

// SetClock overrides the server clock (tests only).
func (s *Server) SetClock(now func() time.Time) { s.now = now }

// tx runs fn in a transaction.
func (s *Server) tx(ctx context.Context, fn func(q *db.Queries) error) error {
	t, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = t.Rollback(ctx) }()
	if err := fn(s.q.WithTx(t)); err != nil {
		return err
	}
	return t.Commit(ctx)
}

// ---------------------------------------------------------------- errors

// HTTPError is returned by handlers and rendered as an api.Error body.
type HTTPError struct {
	Status       int
	Code         string
	Message      string
	RetryAfter   int // seconds, for 429
	Fields       []api.FieldError
	ExistingTask *api.LearningTask
}

func (e *HTTPError) Error() string { return fmt.Sprintf("%d %s: %s", e.Status, e.Code, e.Message) }

func errBadRequest(msg string) error {
	return &HTTPError{Status: 400, Code: "validation_failed", Message: msg}
}
func errUnauthorized() error {
	return &HTTPError{Status: 401, Code: "unauthorized", Message: "请先登录。"}
}
func errForbidden() error {
	return &HTTPError{Status: 403, Code: "forbidden", Message: "没有权限访问。"}
}
func errNotFound(what string) error {
	return &HTTPError{Status: 404, Code: "not_found", Message: "找不到" + what + "。"}
}
func errConflict(code, msg string) error { return &HTTPError{Status: 409, Code: code, Message: msg} }

// notFoundIfNoRows maps pgx.ErrNoRows (e.g. an ownership-scoped lookup) to 404.
func notFoundIfNoRows(err error, what string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound(what)
	}
	return err
}

func writeHTTPError(w http.ResponseWriter, r *http.Request, e *HTTPError) {
	if e.RetryAfter > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(e.RetryAfter))
	}
	body := api.Error{Code: e.Code, Message: e.Message}
	if e.RetryAfter > 0 {
		body.RetryAfterSeconds = &e.RetryAfter
	}
	if len(e.Fields) > 0 {
		body.FieldErrors = &e.Fields
	}
	if e.ExistingTask != nil {
		body.ExistingTask = e.ExistingTask
	}
	writeErrorBody(w, r, e.Status, body)
}
