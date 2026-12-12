// Package blob is the object storage behind content packs and student recordings
// (decisions.md #67). Two backends share one interface:
//
//   - Local: a directory on disk. Used in development and end-to-end tests; signed URLs
//     are HMAC-signed paths served by the API itself.
//   - OSS: an Aliyun OSS bucket. Signed URLs are OSS presigned URLs, so the browser talks
//     to OSS directly for content and recordings. Dictation photos are
//     validated and served only by the API via Put/Read.
//
// Keys are slash-separated paths such as "pep-test/pep-test-g3a-u1/pack.<hash>.json" or
// "recordings/<student>/<id>.webm".
package blob

import (
	"context"
	"errors"
	"io"
	"mime"
	"path"
	"regexp"
	"strings"
	"time"
)

// ErrNotFound is returned when a key does not exist.
var ErrNotFound = errors.New("blob: not found")

// Signed is a URL the browser can use directly, with the headers it must send.
type Signed struct {
	URL     string
	Method  string
	Headers map[string]string
	Expires time.Time
}

type Store interface {
	// Read returns the whole object (small files: indexes and packs).
	Read(ctx context.Context, key string) ([]byte, error)
	// Size returns the object's size, or ErrNotFound.
	Size(ctx context.Context, key string) (int64, error)
	// Put stores an object; contentType and Cache-Control are kept with it.
	Put(ctx context.Context, key string, body io.Reader, size int64, contentType string) error
	Delete(ctx context.Context, key string) error
	// ListDirs returns the immediate "sub-directories" under prefix ("" = top level),
	// without the trailing slash.
	ListDirs(ctx context.Context, prefix string) ([]string, error)
	// SignURL returns a short-lived GET or PUT URL. For PUT, contentType is part of the
	// signature and must be sent as the Content-Type header.
	SignURL(ctx context.Context, method, key string, ttl time.Duration, contentType string) (Signed, error)
	// LocalPath is the file on disk for the local backend (served directly); false otherwise.
	LocalPath(key string) (string, bool)
}

var hashedName = regexp.MustCompile(`\.[0-9a-f]{8,}\.[a-z0-9]+$`)

// Immutable reports whether a key carries a content hash (it never changes once written).
func Immutable(key string) bool { return hashedName.MatchString(key) }

// CacheControl for an object: content-hashed files are cached forever; "private" keeps them
// out of shared caches (content is login-only).
func CacheControl(key string) string {
	if strings.HasPrefix(key, "dictations/") {
		return "private, no-store"
	}
	if Immutable(key) {
		return "private, max-age=31536000, immutable"
	}
	return "private, no-cache"
}

// ContentType guesses a media type from the key's extension.
func ContentType(key string) string {
	ext := strings.ToLower(path.Ext(key))
	switch ext {
	case ".json":
		return "application/json"
	case ".webp":
		return "image/webp"
	case ".mp3":
		return "audio/mpeg"
	case ".svg":
		return "image/svg+xml"
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}

// CleanKey rejects keys that could escape the store ("..", absolute, empty segments).
func CleanKey(key string) (string, bool) {
	if key == "" || strings.HasPrefix(key, "/") || strings.Contains(key, "\\") {
		return "", false
	}
	c := path.Clean(key)
	if c != key || c == "." || strings.HasPrefix(c, "../") || c == ".." {
		return "", false
	}
	return c, true
}

// windowExpiry rounds expiry up to a fixed window so the same object gets the same signed
// URL for a while; repeat requests then hit the browser's HTTP cache.
func windowExpiry(now time.Time, ttl time.Duration) time.Time {
	win := ttl / 2
	if win <= 0 {
		return now.Add(ttl)
	}
	return now.Truncate(win).Add(ttl + win)
}
