// Command server runs the Vocab Builder HTTP API.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // distroless images have no zoneinfo; APP_TIMEZONE must still resolve

	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/httpapi"
	"github.com/houx15/vocab-builder/server/internal/migrate"
	"github.com/houx15/vocab-builder/server/internal/webapp"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server exited", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	log := newLogger(cfg.LogLevel)
	slog.SetDefault(log)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	if cfg.AutoMigrate {
		if err := migrate.Up(ctx, pool); err != nil {
			return err
		}
		log.Info("migrations applied")
	}

	contentFiles, recordings := cfg.Stores()
	store, err := content.Load(ctx, contentFiles)
	if err != nil {
		return err
	}
	log.Info("content loaded", "backend", cfg.StorageBackend, "textbooks", store.TextbookIDs())
	apiSrv, err := httpapi.New(*cfg, pool, store, recordings, cfg.DictationStore(), log)
	if err != nil {
		return err
	}
	// one-off data jobs that need the content index (book grants for existing students, decisions.md #75)
	if err := apiSrv.RunBackfills(ctx); err != nil {
		return err
	}
	// SIGHUP re-reads the content catalog after `vbadmin publish-content` (decisions.md #67).
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	go func() {
		for range hup {
			if err := store.Reload(ctx); err != nil {
				log.Error("content reload failed; keeping the previous catalog", "err", err)
			} else {
				log.Info("content reloaded", "textbooks", store.TextbookIDs())
			}
		}
	}()
	// DEV_CLOCK_OFFSET (e.g. "25h") shifts the server clock for end-to-end tests of
	// next-day review (SPEC 10.10.4). Never set in production.
	if off := os.Getenv("DEV_CLOCK_OFFSET"); off != "" {
		d, err := time.ParseDuration(off)
		if err != nil {
			return err
		}
		log.Warn("server clock is shifted for testing", "offset", d.String())
		apiSrv.SetClock(func() time.Time { return time.Now().Add(d) })
	}
	go apiSrv.RunRetention(ctx) // after the clock is set: it reads apiSrv's clock
	go apiSrv.RunMarking(ctx)
	var webHandler http.Handler
	if cfg.WebDir != "" {
		if webHandler, err = webapp.Handler(cfg.WebDir); err != nil {
			return err
		}
		log.Info("serving web app", "dir", cfg.WebDir)
	}
	handler, err := httpapi.Handler(apiSrv, log, func(mux *http.ServeMux) {
		mux.HandleFunc("GET /healthz", healthz(pool))
		if webHandler != nil {
			mux.Handle("/", webHandler)
		}
	})
	if err != nil {
		return err
	}
	handler = requestLogger(log)(handler)

	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Info("listening", "addr", cfg.ListenAddr)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		log.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownGrace)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			return err
		}
	}
	return nil
}

func newLogger(level string) *slog.Logger {
	var lv slog.Level
	_ = lv.UnmarshalText([]byte(level)) // validated by config
	return slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: lv}))
}

// requestLogger logs one structured line per request. It never logs headers,
// cookies or bodies (no passwords or session tokens in logs; SPEC 10.4).
func requestLogger(log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(ww, r)
			if r.URL.Path == "/healthz" {
				return
			}
			log.InfoContext(r.Context(), "http request",
				"request_id", middleware.GetReqID(r.Context()),
				"method", r.Method,
				"path", r.URL.Path,
				"status", ww.Status(),
				"bytes", ww.BytesWritten(),
				"duration_ms", time.Since(start).Milliseconds(),
			)
		})
	}
}

// healthz reports 200 when the database is reachable, 503 otherwise.
func healthz(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		status, code := "ok", http.StatusOK
		if err := pool.Ping(ctx); err != nil {
			status, code = "db_unavailable", http.StatusServiceUnavailable
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(map[string]string{"status": status})
	}
}
