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

// Register mounts the API routes for impl on mux.
func Register(mux *http.ServeMux, impl api.StrictServerInterface, log *slog.Logger) {
	strict := api.NewStrictHandlerWithOptions(impl, nil, api.StrictHTTPServerOptions{
		RequestErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			WriteError(w, r, http.StatusBadRequest, "validation_failed", "请求格式不正确。")
		},
		ResponseErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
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
	body := api.Error{Code: code, Message: message}
	if id := middleware.GetReqID(r.Context()); id != "" {
		body.RequestId = &id
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
