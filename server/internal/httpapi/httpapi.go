// Package httpapi wires the generated OpenAPI strict server to net/http and
// renders errors with the common api.Error schema.
package httpapi

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5/middleware"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// BaseURL is the prefix of all API routes (servers[0].url in openapi.yaml).
const BaseURL = "/api/v1"

// ErrNotImplemented is returned by handlers that do not exist yet.
var ErrNotImplemented = errors.New("not implemented")

// Register mounts the API routes for srv on mux.
func Register(mux *http.ServeMux, srv *Server, log *slog.Logger) {
	strict := api.NewStrictHandlerWithOptions(srv, []api.StrictMiddlewareFunc{srv.StrictMiddleware}, api.StrictHTTPServerOptions{
		RequestErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			WriteError(w, r, http.StatusBadRequest, "validation_failed", "请求格式不正确。")
		},
		ResponseErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			var he *HTTPError
			if errors.As(err, &he) {
				writeHTTPError(w, r, he)
				return
			}
			if errors.Is(err, ErrNotImplemented) {
				WriteError(w, r, http.StatusNotImplemented, "not_implemented", "这个功能还在开发中。")
				return
			}
			log.ErrorContext(r.Context(), "handler error", "err", err, "request_id", middleware.GetReqID(r.Context()))
			WriteError(w, r, http.StatusInternalServerError, "internal", "服务器出了点问题，请稍后再试。")
		},
	})
	api.HandlerWithOptions(strict, api.StdHTTPServerOptions{
		BaseURL:    BaseURL,
		BaseRouter: mux,
		ErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			WriteError(w, r, http.StatusBadRequest, "validation_failed", "请求参数不正确。")
		},
	})
}

// WriteError writes an api.Error JSON body.
func WriteError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	writeErrorBody(w, r, status, api.Error{Code: code, Message: message})
}

func writeErrorBody(w http.ResponseWriter, r *http.Request, status int, body api.Error) {
	if id := middleware.GetReqID(r.Context()); id != "" {
		body.RequestId = &id
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// Handler builds the complete HTTP stack (API + content + blobs + middleware), shared by
// cmd/server and the integration tests so both exercise exactly the same chain.
func Handler(srv *Server, log *slog.Logger, extra func(mux *http.ServeMux)) (http.Handler, error) {
	mux := http.NewServeMux()
	if extra != nil {
		extra(mux)
	}
	Register(mux, srv, log)
	mux.Handle("GET /content/", srv.ContentHandler())
	if h, ok := srv.recordings.(http.Handler); ok {
		mux.Handle("/blob/", h) // local backend: signed recording uploads and playback
	}
	h, err := RequestValidator(mux)
	if err != nil {
		return nil, err
	}
	h = middleware.Recoverer(h)
	h = SecurityHeaders(h, srv.cfg.StorageOrigins())
	h = WithClientIP(h)
	h = RequestID(h)
	return h, nil
}
