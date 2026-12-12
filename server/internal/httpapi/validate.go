package httpapi

import (
	"context"
	"net/http"
	"strings"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/getkin/kin-openapi/openapi3filter"
	"github.com/getkin/kin-openapi/routers"
	"github.com/getkin/kin-openapi/routers/gorillamux"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// RequestValidator validates every /api/v1 request (params + body) against openapi.yaml
// before it reaches a handler (SPEC 10.9 输入校验). Authentication is enforced separately
// by StrictMiddleware, so security requirements are skipped here.
func RequestValidator(next http.Handler) (http.Handler, error) {
	spec, err := api.GetSwagger()
	if err != nil {
		return nil, err
	}
	spec.Servers = nil // match paths without the /api/v1 prefix
	router, err := gorillamux.NewRouter(spec)
	if err != nil {
		return nil, err
	}
	opts := &openapi3filter.Options{
		AuthenticationFunc: func(context.Context, *openapi3filter.AuthenticationInput) error { return nil },
		MultiError:         false,
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, BaseURL+"/") {
			next.ServeHTTP(w, r)
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = strings.TrimPrefix(r.URL.Path, BaseURL)
		r2.URL.RawPath = ""
		route, params, err := router.FindRoute(r2)
		if err != nil {
			if err == routers.ErrMethodNotAllowed {
				WriteError(w, r, http.StatusMethodNotAllowed, "method_not_allowed", "不支持的操作。")
			} else {
				WriteError(w, r, http.StatusNotFound, "not_found", "接口不存在。")
			}
			return
		}
		if route.Operation.OperationID == "SubmitDictation" {
			// Six 2 MiB JPEGs become 16 MiB in base64. Bound reads before
			// OpenAPI buffers the JSON, even for chunked requests.
			const maxUpload = 17 << 20
			if r.ContentLength > maxUpload {
				WriteError(w, r, http.StatusRequestEntityTooLarge, "too_large", "照片太大了，请重新拍照。")
				return
			}
			r2.Body = http.MaxBytesReader(w, r2.Body, maxUpload)
		}
		in := &openapi3filter.RequestValidationInput{Request: r2, PathParams: params, Route: route, Options: opts}
		if err := openapi3filter.ValidateRequest(r.Context(), in); err != nil {
			writeHTTPError(w, r, validationError(err))
			return
		}
		// ValidateRequest consumed and restored the body on r2; hand it back to the real request
		r.Body = r2.Body
		next.ServeHTTP(w, r)
	}), nil
}

func validationError(err error) *HTTPError {
	he := &HTTPError{Status: http.StatusBadRequest, Code: "validation_failed", Message: "请求内容不正确。"}
	var field string
	switch e := err.(type) {
	case *openapi3filter.RequestError:
		if e.Parameter != nil {
			field = e.Parameter.Name
		} else if se, ok := e.Err.(*openapi3.SchemaError); ok {
			field = strings.Join(se.JSONPointer(), ".")
		}
	}
	if field != "" {
		he.Fields = []api.FieldError{{Field: field, Code: "invalid", Message: "格式不正确。"}}
	}
	return he
}
