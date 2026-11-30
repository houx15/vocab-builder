package blob

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Prefixed keeps a store's objects under a key prefix, so content and recordings can share
// one bucket ("content/…", "recordings/…").
type Prefixed struct {
	Store
	Prefix string // e.g. "content/"
}

func (p Prefixed) k(key string) string { return p.Prefix + key }

func (p Prefixed) Read(ctx context.Context, key string) ([]byte, error) {
	return p.Store.Read(ctx, p.k(key))
}
func (p Prefixed) Size(ctx context.Context, key string) (int64, error) {
	return p.Store.Size(ctx, p.k(key))
}
func (p Prefixed) Put(ctx context.Context, key string, body io.Reader, size int64, contentType string) error {
	return p.Store.Put(ctx, p.k(key), body, size, contentType)
}
func (p Prefixed) Delete(ctx context.Context, key string) error {
	return p.Store.Delete(ctx, p.k(key))
}
func (p Prefixed) ListDirs(ctx context.Context, prefix string) ([]string, error) {
	return p.Store.ListDirs(ctx, p.k(prefix))
}
func (p Prefixed) SignURL(ctx context.Context, method, key string, ttl time.Duration, contentType string) (Signed, error) {
	return p.Store.SignURL(ctx, method, p.k(key), ttl, contentType)
}
func (p Prefixed) LocalPath(key string) (string, bool) { return p.Store.LocalPath(p.k(key)) }

// CDN sends downloads through an Aliyun CDN domain whose origin is the (private) bucket,
// using CDN URL authentication type A. Uploads and everything else go to the bucket.
// The CDN's auth validity must be set to TTL in the CDN console.
type CDN struct {
	Store
	Domain  string        // e.g. cdn.example.com
	AuthKey string        // the CDN's type A primary key
	TTL     time.Duration // the CDN's auth validity (link expiry = timestamp + TTL)
	Prefix  string        // the key prefix in the bucket (Prefixed wraps the inner store)
	Now     func() time.Time
}

func (c CDN) SignURL(ctx context.Context, method, key string, ttl time.Duration, contentType string) (Signed, error) {
	if method != http.MethodGet {
		return c.Store.SignURL(ctx, method, key, ttl, contentType)
	}
	k, ok := CleanKey(key)
	if !ok {
		return Signed{}, ErrNotFound
	}
	now := time.Now
	if c.Now != nil {
		now = c.Now
	}
	// a stable timestamp for a while, so the browser and CDN see the same URL
	win := c.TTL / 2
	ts := now()
	if win > 0 {
		ts = ts.Truncate(win)
	}
	return Signed{
		URL:     CDNTypeA(c.Domain, "/"+c.Prefix+k, c.AuthKey, ts),
		Method:  http.MethodGet,
		Headers: map[string]string{},
		Expires: ts.Add(c.TTL),
	}, nil
}

// CDNTypeA builds an Aliyun CDN type A signed URL:
// auth_key = timestamp-rand-uid-md5("path-timestamp-rand-uid-key").
func CDNTypeA(domain, path, key string, ts time.Time) string {
	escaped := (&url.URL{Path: path}).EscapedPath()
	t := strconv.FormatInt(ts.Unix(), 10)
	sum := md5.Sum([]byte(escaped + "-" + t + "-0-0-" + key))
	host := strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(domain, "https://"), "http://"), "/")
	return "https://" + host + escaped + "?auth_key=" + t + "-0-0-" + hex.EncodeToString(sum[:])
}
