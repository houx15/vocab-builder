package httpapi

import (
	"context"
	"errors"

	"net/http"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/blob"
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
	if err = s.reserveRecording(ctx, key, int64(req.Body.SizeBytes)); err != nil {
		return nil, err
	}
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
	prefix := "recordings/" + st.ID.String() + "/" + b.Id.String() + "."
	valid := false
	for _, ext := range recordingExt {
		if b.StorageKey == prefix+ext {
			valid = true
			break
		}
	}
	if !valid {
		return nil, errForbidden()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	// Serialize two devices for this pupil. Client time orders delayed offline takes.
	if _, err = tx.Exec(ctx, "SELECT id FROM students WHERE id=$1 FOR UPDATE", st.ID); err != nil {
		return nil, err
	}
	q := db.New(tx)
	if old, e := q.GetRecording(ctx, b.Id); e == nil {
		if old.StudentID != st.ID || old.StorageKey != b.StorageKey {
			return nil, errConflict("recording_conflict", "录音记录冲突。")
		}
		return api.CreateRecording200JSONResponse(recordingDTO(old)), nil
	} else if e != pgx.ErrNoRows {
		return nil, e
	}
	var reserved int64
	err = tx.QueryRow(ctx, "SELECT size_bytes FROM recording_cleanup WHERE storage_key=$1 AND due_at > $2 FOR UPDATE", b.StorageKey, s.now()).Scan(&reserved)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errConflict("recording_not_uploaded", "录音还没有上传完成。")
	}
	if err != nil {
		return nil, err
	}
	size, err := s.recordings.Size(ctx, b.StorageKey)
	if err != nil {
		return nil, errConflict("recording_not_uploaded", "录音还没有上传完成。")
	}
	if size == 0 || size > reserved || size > maxRecordingBytes {
		// a signed PUT to object storage cannot cap the size: drop oversized uploads here
		_ = s.recordings.Delete(ctx, b.StorageKey)
		return nil, errBadRequest("录音文件太大了。")
	}
	if _, err = tx.Exec(ctx, "UPDATE recording_cleanup SET due_at='infinity',size_bytes=$2 WHERE storage_key=$1", b.StorageKey, size); err != nil {
		return nil, err
	}
	n, err := q.InsertRecording(ctx, db.InsertRecordingParams{
		ID: b.Id, StudentID: st.ID, UnitID: b.UnitId, TextID: b.TextId, SentenceID: b.SentenceId, Activity: string(b.Activity),
		StorageKey: b.StorageKey, DurationMs: int32Ptr(b.DurationMs), ClientTs: b.ClientTs,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return nil, errConflict("recording_conflict", "录音记录冲突。")
		}
		return nil, err
	}
	rec, err := q.GetRecording(ctx, b.Id)
	if err != nil {
		return nil, err
	}
	if rec.StudentID != st.ID {
		return nil, errConflict("recording_conflict", "录音记录冲突。")
	}
	// New and replayed takes share one slot. Losing objects are queued by
	// the delete trigger, including when a slower device arrives last.
	_, err = tx.Exec(ctx, `DELETE FROM recordings WHERE id IN (
 SELECT id FROM recordings WHERE student_id=$1 AND unit_id=$2 AND text_id=$3 AND sentence_id=$4 AND activity=$5
 ORDER BY client_ts DESC,id DESC OFFSET 1)`, st.ID, b.UnitId, b.TextId, b.SentenceId, string(b.Activity))
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	if err = s.drainRecordings(ctx, "recordings/"+st.ID.String()+"/"); err != nil {
		s.log.Warn("recording cleanup deferred")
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
		if cutoff := s.now().Add(-s.cfg.RecordingRetention); s.cfg.RecordingRetention > 0 && (!r.ServerTs.After(cutoff) || !r.ClientTs.After(cutoff)) {
			continue
		}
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

// Serialize only capacity checks, not transfers. The same row holds a place
// for a pending upload, its registered object and finally a deferred delete.
func (s *Server) reserveRecording(ctx context.Context, key string, size int64) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "LOCK TABLE recording_cleanup IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, "SELECT storage_key FROM recording_cleanup WHERE size_bytes IS NULL")
	if err != nil {
		return err
	}
	old, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, k := range old {
		n, e := s.recordings.Size(ctx, k)
		if e != nil && !errors.Is(e, blob.ErrNotFound) {
			return e
		}
		if _, err = tx.Exec(ctx, "UPDATE recording_cleanup SET size_bytes=$2 WHERE storage_key=$1", k, n); err != nil {
			return err
		}
	}
	var used int64
	var existing, repeat bool
	if err = tx.QueryRow(ctx, `SELECT COALESCE(sum(size_bytes),0)::bigint,
 EXISTS(SELECT 1 FROM recording_cleanup WHERE storage_key=$1),
 EXISTS(SELECT 1 FROM recording_cleanup WHERE storage_key=$1 AND size_bytes=$2 AND due_at > $3 AND isfinite(due_at))
 FROM recording_cleanup`, key, size, s.now()).Scan(&used, &existing, &repeat); err != nil {
		return err
	}
	if existing && !repeat {
		return errBadRequest("录音编号已使用。")
	}
	if !repeat && size > s.cfg.RecordingMaxBytes-used {
		s.log.Warn("recording capacity reached")
		return &HTTPError{Status: 413, Code: "recording_capacity", Message: "录音空间已满。"}
	}
	_, err = tx.Exec(ctx, `INSERT INTO recording_cleanup(storage_key,due_at,size_bytes) VALUES($1,$2,$3)
 ON CONFLICT(storage_key) DO UPDATE SET due_at=excluded.due_at`, key, s.now().Add(24*time.Hour), size)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
