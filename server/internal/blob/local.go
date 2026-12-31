package blob

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Local stores objects under Root. Signed URLs point at RoutePrefix + key on the API and
// are checked by ServeHTTP (mount it at RoutePrefix).
type Local struct {
	Root        string
	RoutePrefix string                                     // e.g. "/blob/"
	Key         []byte                                     // HMAC key
	MaxPutBytes int64                                      // upload limit for signed PUTs
	CheckUpload func(context.Context, string, int64) error // optional per-object reservation
	Now         func() time.Time
}

func (l *Local) now() time.Time {
	if l.Now != nil {
		return l.Now()
	}
	return time.Now()
}

func (l *Local) file(key string) (string, error) {
	k, ok := CleanKey(key)
	if !ok {
		return "", ErrNotFound
	}
	return filepath.Join(l.Root, filepath.FromSlash(k)), nil
}

func (l *Local) Read(_ context.Context, key string) ([]byte, error) {
	f, err := l.file(key)
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(f)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrNotFound
	}
	return b, err
}

func (l *Local) Size(_ context.Context, key string) (int64, error) {
	f, err := l.file(key)
	if err != nil {
		return 0, err
	}
	fi, err := os.Stat(f)
	if errors.Is(err, fs.ErrNotExist) || (err == nil && fi.IsDir()) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	return fi.Size(), nil
}

func (l *Local) Put(_ context.Context, key string, body io.Reader, _ int64, _ string) error {
	f, err := l.file(key)
	if err != nil {
		return err
	}
	return writeAtomic(f, body, -1)
}

func writeAtomic(full string, body io.Reader, limit int64) error {
	if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
		return err
	}
	tmp := full + ".part"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return err
	}
	r := body
	if limit > 0 {
		r = io.LimitReader(body, limit+1)
	}
	n, err := io.Copy(f, r)
	_ = f.Close()
	if err == nil && limit > 0 && (n > limit || n == 0) {
		err = errTooLarge
	}
	if err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, full)
}

var errTooLarge = errors.New("blob: upload empty or too large")

func (l *Local) Delete(_ context.Context, key string) error {
	f, err := l.file(key)
	if err != nil {
		return nil
	}
	if err := os.Remove(f); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func (l *Local) ListDirs(_ context.Context, prefix string) ([]string, error) {
	dir := l.Root
	if prefix != "" {
		f, err := l.file(strings.TrimSuffix(prefix, "/"))
		if err != nil {
			return nil, err
		}
		dir = f
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var out []string
	for _, e := range entries {
		if e.IsDir() {
			out = append(out, e.Name())
		}
	}
	sort.Strings(out)
	return out, nil
}

func (l *Local) LocalPath(key string) (string, bool) {
	f, err := l.file(key)
	return f, err == nil
}

func (l *Local) sig(method, key string, exp int64) string {
	m := hmac.New(sha256.New, l.Key)
	m.Write([]byte("blob\n" + method + "\n" + key + "\n" + strconv.FormatInt(exp, 10)))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (l *Local) SignURL(_ context.Context, method, key string, ttl time.Duration, contentType string) (Signed, error) {
	if _, ok := CleanKey(key); !ok {
		return Signed{}, ErrNotFound
	}
	exp := windowExpiry(l.now(), ttl)
	q := url.Values{"exp": {strconv.FormatInt(exp.Unix(), 10)}, "sig": {l.sig(method, key, exp.Unix())}}
	s := Signed{URL: l.RoutePrefix + key + "?" + q.Encode(), Method: method, Expires: exp, Headers: map[string]string{}}
	if method == http.MethodPut && contentType != "" {
		s.Headers["Content-Type"] = contentType
	}
	return s, nil
}

// ServeHTTP handles signed GET/HEAD (download) and PUT (upload) requests.
func (l *Local) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.URL.Path, l.RoutePrefix)
	exp, err := strconv.ParseInt(r.URL.Query().Get("exp"), 10, 64)
	method := r.Method
	if method == http.MethodHead {
		method = http.MethodGet
	}
	full, ferr := l.file(key)
	if err != nil || ferr != nil || l.now().Unix() > exp || !hmac.Equal([]byte(r.URL.Query().Get("sig")), []byte(l.sig(method, key, exp))) {
		http.Error(w, `{"code":"forbidden","message":"链接已失效。"}`, http.StatusForbidden)
		return
	}
	switch r.Method {
	case http.MethodPut:
		limit := l.MaxPutBytes
		if l.CheckUpload != nil {
			if err := l.CheckUpload(r.Context(), key, r.ContentLength); err != nil {
				if errors.Is(err, ErrNotFound) {
					http.Error(w, "invalid recording reservation", http.StatusRequestEntityTooLarge)
				} else {
					http.Error(w, "upload unavailable", http.StatusServiceUnavailable)
				}
				return
			}
			limit = r.ContentLength
		}
		if err := writeAtomic(full, r.Body, limit); err != nil {
			if errors.Is(err, errTooLarge) {
				http.Error(w, `{"code":"upload_failed","message":"文件太大或为空。"}`, http.StatusBadRequest)
				return
			}
			http.Error(w, `{"code":"internal","message":"保存失败。"}`, http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case http.MethodGet, http.MethodHead:
		w.Header().Set("Cache-Control", "private, max-age=300")
		http.ServeFile(w, r, full)
	default:
		http.Error(w, `{"code":"method_not_allowed","message":"不支持的操作。"}`, http.StatusMethodNotAllowed)
	}
}
