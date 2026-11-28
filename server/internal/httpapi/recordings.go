package httpapi

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Recordings live in private storage (STORAGE_DIR, local backend) and are only reachable
// through short-lived HMAC-signed URLs (SPEC 10.9 学习数据). An S3/OSS backend would issue
// the same shape of presigned URLs.

const maxRecordingBytes = 10 << 20

var recordingExt = map[api.RecordingContentType]string{"audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav"}

func (s *Server) blobSig(method, key string, exp int64) string {
	m := hmac.New(sha256.New, s.cfg.SigningKey)
	m.Write([]byte("blob\n" + method + "\n" + key + "\n" + strconv.FormatInt(exp, 10)))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (s *Server) signedBlobURL(method, key string, ttl time.Duration) (string, time.Time) {
	exp := s.now().Add(ttl)
	q := url.Values{"exp": {strconv.FormatInt(exp.Unix(), 10)}, "sig": {s.blobSig(method, key, exp.Unix())}}
	return "/blob/" + key + "?" + q.Encode(), exp
}

func (s *Server) blobPath(key string) (string, bool) {
	clean := path.Clean("/" + key)[1:]
	if clean != key || strings.Contains(key, "..") || !strings.HasPrefix(key, "recordings/") {
		return "", false
	}
	return filepath.Join(s.cfg.StorageDir, filepath.FromSlash(key)), true
}

// BlobHandler serves signed PUT (upload) and GET (playback) for recordings.
func (s *Server) BlobHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.URL.Path, "/blob/")
		exp, err := strconv.ParseInt(r.URL.Query().Get("exp"), 10, 64)
		sig := r.URL.Query().Get("sig")
		full, okPath := s.blobPath(key)
		method := r.Method
		if method == http.MethodHead {
			method = http.MethodGet
		}
		if err != nil || !okPath || s.now().Unix() > exp || !hmac.Equal([]byte(sig), []byte(s.blobSig(method, key, exp))) {
			WriteError(w, r, http.StatusForbidden, "forbidden", "链接已失效。")
			return
		}
		switch r.Method {
		case http.MethodPut:
			if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
				WriteError(w, r, 500, "internal", "保存失败。")
				return
			}
			tmp := full + ".part"
			f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
			if err != nil {
				WriteError(w, r, 500, "internal", "保存失败。")
				return
			}
			n, err := io.Copy(f, io.LimitReader(r.Body, maxRecordingBytes+1))
			_ = f.Close()
			if err != nil || n > maxRecordingBytes || n == 0 {
				_ = os.Remove(tmp)
				WriteError(w, r, http.StatusBadRequest, "upload_failed", "录音上传失败或文件太大。")
				return
			}
			if err := os.Rename(tmp, full); err != nil {
				WriteError(w, r, 500, "internal", "保存失败。")
				return
			}
			w.WriteHeader(http.StatusNoContent)
		case http.MethodGet, http.MethodHead:
			w.Header().Set("Cache-Control", "private, max-age=300")
			http.ServeFile(w, r, full)
		default:
			WriteError(w, r, http.StatusMethodNotAllowed, "method_not_allowed", "不支持的操作。")
		}
	})
}

func (s *Server) CreateRecordingUploadUrl(ctx context.Context, req api.CreateRecordingUploadUrlRequestObject) (api.CreateRecordingUploadUrlResponseObject, error) {
	st, c, err := s.studentClass(ctx)
	if err != nil {
		return nil, err
	}
	if _, ok := s.studentUnit(c, req.Body.UnitId); !ok {
		return nil, errNotFound("单元")
	}
	ext, ok := recordingExt[req.Body.ContentType]
	if !ok {
		return nil, errBadRequest("不支持的录音格式。")
	}
	if req.Body.SizeBytes <= 0 || req.Body.SizeBytes > maxRecordingBytes {
		return nil, errBadRequest("录音文件太大了。")
	}
	key := "recordings/" + st.ID.String() + "/" + req.Body.RecordingId.String() + "." + ext
	u, exp := s.signedBlobURL(http.MethodPut, key, s.cfg.SignedURLTTL)
	return api.CreateRecordingUploadUrl200JSONResponse(api.RecordingUploadUrl{
		UploadUrl: u, Method: api.PUT, Headers: map[string]string{"Content-Type": string(req.Body.ContentType)}, StorageKey: key, ExpiresAt: exp,
	}), nil
}

func recordingDTO(r db.Recording) api.Recording {
	out := api.Recording{Id: r.ID, UnitId: r.UnitID, TextId: r.TextID, SentenceId: r.SentenceID, Activity: api.RecordingActivity(r.Activity), ClientTs: r.ClientTs, ServerTs: r.ServerTs}
	if r.DurationMs != nil {
		d := int(*r.DurationMs)
		out.DurationMs = &d
	}
	return out
}

func (s *Server) CreateRecording(ctx context.Context, req api.CreateRecordingRequestObject) (api.CreateRecordingResponseObject, error) {
	st, c, err := s.studentClass(ctx)
	if err != nil {
		return nil, err
	}
	b := req.Body
	if _, ok := s.studentUnit(c, b.UnitId); !ok {
		return nil, errNotFound("单元")
	}
	// the key must be the one issued to this student for this recording id
	if !strings.HasPrefix(b.StorageKey, "recordings/"+st.ID.String()+"/"+b.Id.String()+".") {
		return nil, errForbidden()
	}
	full, ok := s.blobPath(b.StorageKey)
	if !ok {
		return nil, errForbidden()
	}
	if _, err := os.Stat(full); err != nil {
		return nil, errConflict("recording_not_uploaded", "录音还没有上传完成。")
	}
	n, err := s.q.InsertRecording(ctx, db.InsertRecordingParams{
		ID: b.Id, StudentID: st.ID, UnitID: b.UnitId, TextID: b.TextId, SentenceID: b.SentenceId, Activity: string(b.Activity),
		StorageKey: b.StorageKey, DurationMs: int32Ptr(b.DurationMs), ClientTs: b.ClientTs,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return nil, errConflict("recording_conflict", "录音记录冲突。")
		}
		return nil, err
	}
	rec, err := s.q.GetRecording(ctx, b.Id)
	if err != nil {
		return nil, err
	}
	if rec.StudentID != st.ID {
		return nil, errConflict("recording_conflict", "录音记录冲突。")
	}
	if n == 0 {
		return api.CreateRecording200JSONResponse(recordingDTO(rec)), nil
	}
	return api.CreateRecording201JSONResponse(recordingDTO(rec)), nil
}

func (s *Server) ListStudentRecordings(ctx context.Context, req api.ListStudentRecordingsRequestObject) (api.ListStudentRecordingsResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.ListRecordingsForStudent(ctx, db.ListRecordingsForStudentParams{StudentID: st.ID, UnitID: req.Params.UnitId})
	if err != nil {
		return nil, err
	}
	out := api.RecordingList{Items: []api.Recording{}}
	for _, r := range rows {
		dto := recordingDTO(r)
		u, exp := s.signedBlobURL(http.MethodGet, r.StorageKey, s.cfg.SignedURLTTL)
		dto.PlayUrl, dto.PlayUrlExpiresAt = &u, &exp
		out.Items = append(out.Items, dto)
	}
	return api.ListStudentRecordings200JSONResponse(out), nil
}

