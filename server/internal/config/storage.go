package config

import "github.com/houx15/vocab-builder/server/internal/blob"

// MaxRecordingBytes caps one uploaded recording.
const MaxRecordingBytes = 10 << 20

// Stores opens the content and recordings storage selected by STORAGE_BACKEND.
// With the local backend the recordings store serves its own signed URLs under /blob/.
func (c *Config) Stores() (content, recordings blob.Store) {
	if c.StorageBackend == "oss" {
		cfg := blob.OSSConfig{Region: c.OSSRegion, Endpoint: c.OSSEndpoint, AccessKeyID: c.OSSAccessKeyID, AccessKeySecret: c.OSSAccessKeySecret}
		cc, rc := cfg, cfg
		cc.Bucket, rc.Bucket = c.OSSContentBucket, c.OSSRecordingsBucket
		return blob.NewOSS(cc), blob.NewOSS(rc)
	}
	return &blob.Local{Root: c.ContentDir, Key: c.SigningKey},
		&blob.Local{Root: c.StorageDir, RoutePrefix: "/blob/", Key: c.SigningKey, MaxPutBytes: MaxRecordingBytes}
}
