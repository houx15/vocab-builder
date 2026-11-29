package blob

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss"
	"github.com/aliyun/alibabacloud-oss-go-sdk-v2/oss/credentials"
)

// OSSConfig selects an Aliyun OSS bucket. Endpoint may be empty (derived from Region).
type OSSConfig struct {
	Region, Endpoint, AccessKeyID, AccessKeySecret, Bucket string
}

// OSS is a bucket on Aliyun OSS.
type OSS struct {
	c      *oss.Client
	bucket string
	now    func() time.Time
}

func NewOSS(cfg OSSConfig) *OSS {
	c := oss.LoadDefaultConfig().
		WithCredentialsProvider(credentials.NewStaticCredentialsProvider(cfg.AccessKeyID, cfg.AccessKeySecret)).
		WithRegion(cfg.Region)
	if cfg.Endpoint != "" {
		c = c.WithEndpoint(cfg.Endpoint)
	}
	return &OSS{c: oss.NewClient(c), bucket: cfg.Bucket, now: time.Now}
}

func notFound(err error) bool {
	var se *oss.ServiceError
	return errors.As(err, &se) && (se.StatusCode == http.StatusNotFound || se.Code == "NoSuchKey")
}

func (o *OSS) Read(ctx context.Context, key string) ([]byte, error) {
	res, err := o.c.GetObject(ctx, &oss.GetObjectRequest{Bucket: oss.Ptr(o.bucket), Key: oss.Ptr(key)})
	if notFound(err) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	return io.ReadAll(res.Body)
}

func (o *OSS) Size(ctx context.Context, key string) (int64, error) {
	res, err := o.c.HeadObject(ctx, &oss.HeadObjectRequest{Bucket: oss.Ptr(o.bucket), Key: oss.Ptr(key)})
	if notFound(err) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	return res.ContentLength, nil
}

func (o *OSS) Put(ctx context.Context, key string, body io.Reader, size int64, contentType string) error {
	req := &oss.PutObjectRequest{
		Bucket: oss.Ptr(o.bucket), Key: oss.Ptr(key), Body: body,
		ContentType: oss.Ptr(contentType), CacheControl: oss.Ptr(CacheControl(key)),
	}
	if size >= 0 {
		req.ContentLength = oss.Ptr(size)
	}
	_, err := o.c.PutObject(ctx, req)
	return err
}

func (o *OSS) Delete(ctx context.Context, key string) error {
	_, err := o.c.DeleteObject(ctx, &oss.DeleteObjectRequest{Bucket: oss.Ptr(o.bucket), Key: oss.Ptr(key)})
	if notFound(err) {
		return nil
	}
	return err
}

func (o *OSS) ListDirs(ctx context.Context, prefix string) ([]string, error) {
	if prefix != "" && !strings.HasSuffix(prefix, "/") {
		prefix += "/"
	}
	p := o.c.NewListObjectsV2Paginator(&oss.ListObjectsV2Request{Bucket: oss.Ptr(o.bucket), Prefix: oss.Ptr(prefix), Delimiter: oss.Ptr("/")})
	var out []string
	for p.HasNext() {
		page, err := p.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, cp := range page.CommonPrefixes {
			out = append(out, strings.TrimSuffix(strings.TrimPrefix(oss.ToString(cp.Prefix), prefix), "/"))
		}
	}
	return out, nil
}

func (o *OSS) SignURL(ctx context.Context, method, key string, ttl time.Duration, contentType string) (Signed, error) {
	exp := windowExpiry(o.now(), ttl)
	var req any
	switch method {
	case http.MethodGet:
		req = &oss.GetObjectRequest{Bucket: oss.Ptr(o.bucket), Key: oss.Ptr(key)}
	case http.MethodPut:
		pr := &oss.PutObjectRequest{Bucket: oss.Ptr(o.bucket), Key: oss.Ptr(key)}
		if contentType != "" {
			pr.ContentType = oss.Ptr(contentType)
		}
		req = pr
	default:
		return Signed{}, errors.New("blob: unsupported method " + method)
	}
	res, err := o.c.Presign(ctx, req, oss.PresignExpiration(exp))
	if err != nil {
		return Signed{}, err
	}
	h := map[string]string{}
	for k, v := range res.SignedHeaders {
		h[k] = v
	}
	return Signed{URL: res.URL, Method: res.Method, Headers: h, Expires: res.Expiration}, nil
}

func (o *OSS) LocalPath(string) (string, bool) { return "", false }
