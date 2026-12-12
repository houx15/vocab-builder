package config

import (
	"maps"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/houx15/vocab-builder/server/internal/blob"
)

func TestSingleBucketOSSSettings(t *testing.T) {
	m := maps.Clone(required)
	maps.Copy(m, map[string]string{
		"OSS_ENDPOINT":          "https://vocab-builder.oss-cn-beijing.aliyuncs.com/",
		"OSS_BUCKET":            "vocab-builder",
		"OSS_ACCESS_KEY_ID":     "id",
		"OSS_ACCESS_KEY_SECRET": "secret",
		"OSS_CDN_DOMAIN":        "cdn.example.com",
	})
	c, err := LoadFrom(env(m))
	if err != nil {
		t.Fatal(err)
	}
	if c.StorageBackend != "oss" || c.OSSEndpoint != "oss-cn-beijing.aliyuncs.com" || c.OSSRegion != "cn-beijing" ||
		c.OSSContentBucket != "vocab-builder" || c.OSSRecordingsBucket != "vocab-builder" {
		t.Fatalf("got backend=%q endpoint=%q region=%q buckets=%q/%q", c.StorageBackend, c.OSSEndpoint, c.OSSRegion, c.OSSContentBucket, c.OSSRecordingsBucket)
	}
	content, recordings := c.Stores()
	// no CDN auth key: the CDN domain is not used yet
	if _, ok := content.(blob.Prefixed); !ok {
		t.Fatalf("content store %T, want Prefixed", content)
	}
	if p, ok := recordings.(blob.Prefixed); !ok || p.Prefix != "recordings/" {
		t.Fatalf("recordings store %#v", recordings)
	}

	if got := c.StorageOrigins(); len(got) != 1 || got[0] != "https://vocab-builder.oss-cn-beijing.aliyuncs.com" {
		t.Fatalf("origins without CDN = %v", got)
	}

	m["OSS_CDN_AUTH_KEY"] = "k"
	c, err = LoadFrom(env(m))
	if err != nil {
		t.Fatal(err)
	}
	if got := c.StorageOrigins(); len(got) != 2 || got[0] != "https://cdn.example.com" {
		t.Fatalf("origins with CDN = %v", got)
	}
	content, _ = c.Stores()
	if _, ok := c.DictationStore().(*blob.OSS); !ok {
		t.Fatal("dictation photos must use private OSS directly even with CDN configured")
	}
	s, err := content.SignURL(t.Context(), http.MethodGet, "pep/u1/a.mp3", time.Hour, "")
	if err != nil || !strings.HasPrefix(s.URL, "https://cdn.example.com/content/pep/u1/a.mp3?auth_key=") {
		t.Fatalf("cdn url %q, %v", s.URL, err)
	}

	// local stays the default without a bucket
	c, err = LoadFrom(env(required))
	if err != nil || c.StorageBackend != "local" || c.StorageOrigins() != nil {
		t.Fatalf("default backend %q, %v", c.StorageBackend, err)
	}
	// oss without keys is rejected
	m2 := maps.Clone(required)
	m2["OSS_BUCKET"] = "b"
	if _, err := LoadFrom(env(m2)); err == nil {
		t.Fatal("want an error for OSS without keys and region")
	}
}
