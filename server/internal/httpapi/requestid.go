package httpapi

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
)

// RequestID is a drop-in replacement for chi's middleware.RequestID that uses
// random UUIDs instead of "<hostname>/<random>-<seq>" (which would leak the
// server hostname in error bodies). It stores the ID under chi's
// middleware.RequestIDKey so middleware.GetReqID keeps working, and echoes it
// in the X-Request-Id response header. Client-supplied IDs are ignored.
func RequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := uuid.NewString()
		w.Header().Set(middleware.RequestIDHeader, id)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), middleware.RequestIDKey, id)))
	})
}
