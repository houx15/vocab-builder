package config

import (
	"regexp"
	"strings"

	"github.com/houx15/vocab-builder/server/internal/blob"
)

// MaxRecordingBytes caps one uploaded recording.
const MaxRecordingBytes = 10 << 20

const (
	contentPrefix    = "content/"
	recordingsPrefix = "recordings/"
)

var ossHost = regexp.MustCompile(`^oss-([a-z0-9-]+?)(-internal)?\.aliyuncs\.com$`)

// normalizeOSS fills in what the OSS settings imply: the backend is oss when a bucket is set,
// OSS_BUCKET stands in for both buckets, a bucket-style endpoint
// ("<bucket>.oss-cn-beijing.aliyuncs.com") is reduced to the regional endpoint, and the
// region is read from the endpoint.
func (c *Config) normalizeOSS() {
	if c.OSSContentBucket == "" {
		c.OSSContentBucket = c.OSSBucket
	}
	if c.OSSRecordingsBucket == "" {
		c.OSSRecordingsBucket = c.OSSBucket
	}
	if c.StorageBackend == "" {
		c.StorageBackend = "local"
		if c.OSSContentBucket != "" {
			c.StorageBackend = "oss"
		}
	}
	ep := strings.TrimSpace(c.OSSEndpoint)
	ep = strings.TrimPrefix(strings.TrimPrefix(ep, "https://"), "http://")
	ep = strings.TrimSuffix(ep, "/")
	for _, b := range []string{c.OSSBucket, c.OSSContentBucket, c.OSSRecordingsBucket} {
		if b != "" {
			ep = strings.TrimPrefix(ep, b+".")
		}
	}
	c.OSSEndpoint = ep
	if c.OSSRegion == "" {
		if m := ossHost.FindStringSubmatch(ep); m != nil {
			c.OSSRegion = m[1]
		}
	}
}

// StorageOrigins are the https origins the browser loads content and recordings from
// (for the app's Content-Security-Policy): the CDN domain when it is used, and the buckets.
func (c *Config) StorageOrigins() []string {
	if c.StorageBackend != "oss" {
		return nil
	}
	var out []string
	add := func(o string) {
		for _, x := range out {
			if x == o {
				return
			}
		}
		out = append(out, o)
	}
	if c.OSSCDNDomain != "" && c.OSSCDNAuthKey != "" {
		host := strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(c.OSSCDNDomain, "https://"), "http://"), "/")
		add("https://" + host)
	}
	ep := c.OSSEndpoint
	if ep == "" && c.OSSRegion != "" {
		ep = "oss-" + c.OSSRegion + ".aliyuncs.com"
	}
	for _, b := range []string{c.OSSContentBucket, c.OSSRecordingsBucket} {
		if b != "" && ep != "" {
			add("https://" + b + "." + ep)
		}
	}
	return out
}

// Stores opens the content and recordings storage selected by STORAGE_BACKEND.
// With the local backend the recordings store serves its own signed URLs under /blob/.
func (c *Config) Stores() (content, recordings blob.Store) {
	if c.StorageBackend == "oss" {
		cfg := blob.OSSConfig{Region: c.OSSRegion, Endpoint: c.OSSEndpoint, AccessKeyID: c.OSSAccessKeyID, AccessKeySecret: c.OSSAccessKeySecret}
		cc, rc := cfg, cfg
		cc.Bucket, rc.Bucket = c.OSSContentBucket, c.OSSRecordingsBucket
		var cp, rp string
		if c.OSSContentBucket == c.OSSRecordingsBucket {
			cp, rp = contentPrefix, recordingsPrefix
		}
		content = blob.NewOSS(cc)
		recordings = blob.NewOSS(rc)
		if cp != "" {
			content = blob.Prefixed{Store: content, Prefix: cp}
			recordings = blob.Prefixed{Store: recordings, Prefix: rp}
		}
		if c.OSSCDNDomain != "" && c.OSSCDNAuthKey != "" {
			content = blob.CDN{Store: content, Domain: c.OSSCDNDomain, AuthKey: c.OSSCDNAuthKey, TTL: c.OSSCDNAuthTTL, Prefix: cp}
		}
		return content, recordings
	}
	return &blob.Local{Root: c.ContentDir, Key: c.SigningKey},
		&blob.Local{Root: c.StorageDir, RoutePrefix: "/blob/", Key: c.SigningKey, MaxPutBytes: MaxRecordingBytes}
}

// DictationStore holds the server-only dictations/ namespace at the root of
// the private student-data bucket, separate from both recordings/ and the CDN.
// The local equivalent is not mounted as an HTTP handler.
func (c *Config) DictationStore() blob.Store {
	if c.StorageBackend == "oss" {
		return blob.NewOSS(blob.OSSConfig{
			Region: c.OSSRegion, Endpoint: c.OSSEndpoint, Bucket: c.OSSRecordingsBucket,
			AccessKeyID: c.OSSAccessKeyID, AccessKeySecret: c.OSSAccessKeySecret,
		})
	}
	return &blob.Local{Root: c.StorageDir}
}
