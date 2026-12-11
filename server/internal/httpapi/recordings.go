package httpapi

import (
	"context"
	"net/http"
	"strings"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Recordings live in private storage (the recordings bucket; STORAGE_DIR with the local
// backend) and are only reachable through short-lived signed URLs (SPEC 10.9 学习数据,
// decisions.md #67). They are deleted after RECORDING_RETENTION_DAYS (see retention.go).

const maxRecordingBytes = config.MaxRecordingBytes

var recordingExt = map[api.RecordingContentType]string{"audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav"}

func (s *Server) CreateRecordingUploadUrl(ctx context.Context, req api.CreateRecordingUploadUrlRequestObject) (api.CreateRecordingUploadUrlResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	if _, ok := s.grantedUnit(ctx, st, req.Body.UnitId); !ok {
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
	signed, err := s.recordings.SignURL(ctx, http.MethodPut, key, s.cfg.SignedURLTTL, string(req.Body.ContentType))
	if err != nil {
		return nil, err
	}
	headers := map[string]string{"Content-Type": string(req.Body.ContentType)}
	for k, v := range signed.Headers {
		headers[k] = v
	}
	return api.CreateRecordingUploadUrl200JSONResponse(api.RecordingUploadUrl{
		UploadUrl: signed.URL, Method: api.PUT, Headers: headers, StorageKey: key, ExpiresAt: signed.Expires,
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
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	b := req.Body
	if _, ok := s.grantedUnit(ctx, st, b.UnitId); !ok {
		return nil, errNotFound("单元")
	}
	// the key must be the one issued to this student for this recording id
	if !strings.HasPrefix(b.StorageKey, "recordings/"+st.ID.String()+"/"+b.Id.String()+".") {
		return nil, errForbidden()
	}
	size, err := s.recordings.Size(ctx, b.StorageKey)
	if err != nil {
		return nil, errConflict("recording_not_uploaded", "录音还没有上传完成。")
	}
	if size == 0 || size > maxRecordingBytes {
		// a signed PUT to object storage cannot cap the size: drop oversized uploads here
		_ = s.recordings.Delete(ctx, b.StorageKey)
		return nil, errBadRequest("录音文件太大了。")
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
		signed, err := s.recordings.SignURL(ctx, http.MethodGet, r.StorageKey, s.cfg.SignedURLTTL, "")
		if err != nil {
			return nil, err
		}
		dto.PlayUrl, dto.PlayUrlExpiresAt = &signed.URL, &signed.Expires
		out.Items = append(out.Items, dto)
	}
	return api.ListStudentRecordings200JSONResponse(out), nil
}
