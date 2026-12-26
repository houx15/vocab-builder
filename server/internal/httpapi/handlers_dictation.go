package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/jpeg"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
	"github.com/jackc/pgx/v5"
)

// The key and the teacher's verdicts are snapshots, not projections of a
// potentially newer textbook. The photo bytes are fetched only for a teacher
// opening one paper, never when listing tasks or displaying student results.
func dictationDTO(row db.GetDictationRow) (api.Dictation, error) {
	d := row.Dictation
	out := api.Dictation{SelfCheck: &row.SelfCheck, Id: d.ID, StudentId: d.StudentID, DisplayName: row.DisplayName, StudentNumber: row.StudentNumber, Title: d.Title,
		Pace: api.DictationPace(d.Pace), CreatedAt: d.CreatedAt, DueAt: d.DueAt, PhotoCount: int(row.PhotoCount), Comment: d.Comment, Status: api.Assigned}
	if d.PublishedAt != nil {
		out.Status = api.Published
	} else if d.SubmittedAt != nil {
		out.Status = api.Submitted
	}
	if err := json.Unmarshal(d.Words, &out.Words); err != nil {
		return out, err
	}
	if err := json.Unmarshal(d.Verdicts, &out.Verdicts); err != nil {
		return out, err
	}
	return out, nil
}

func (s *Server) listDictations(ctx context.Context) (api.DictationList, error) {
	p, _ := principalFrom(ctx)
	out := api.DictationList{Items: []api.Dictation{}}
	rows, err := s.q.ListDictations(ctx, db.ListDictationsParams{ViewerID: p.ID, IsTeacher: p.Type == "teacher", Cutoff: s.now().Add(-dictationPhotoRetention)})
	if err != nil {
		return out, err
	}
	for _, r := range rows {
		item, err := dictationDTO(db.GetDictationRow(r))
		if err != nil {
			return out, err
		}
		out.Items = append(out.Items, item)
	}
	return out, nil
}

func (s *Server) ListDictations(ctx context.Context, _ api.ListDictationsRequestObject) (api.ListDictationsResponseObject, error) {
	out, err := s.listDictations(ctx)
	return api.ListDictations200JSONResponse(out), err
}

func (s *Server) ListMyDictations(ctx context.Context, _ api.ListMyDictationsRequestObject) (api.ListMyDictationsResponseObject, error) {
	out, err := s.listDictations(ctx)
	return api.ListMyDictations200JSONResponse(out), err
}

func (s *Server) paperRow(ctx context.Context, q *db.Queries, id uuid.UUID) (db.GetDictationRow, error) {
	p, _ := principalFrom(ctx)
	r, err := q.GetDictation(ctx, db.GetDictationParams{ID: id, ViewerID: p.ID, IsTeacher: p.Type == "teacher", Cutoff: s.now().Add(-dictationPhotoRetention)})
	if err != nil {
		return r, notFoundIfNoRows(err, "听写任务")
	}
	return r, nil
}

func (s *Server) dictation(ctx context.Context, q *db.Queries, id uuid.UUID) (api.Dictation, error) {
	row, err := s.paperRow(ctx, q, id)
	if err != nil {
		return api.Dictation{}, err
	}
	return dictationDTO(row)
}

func (s *Server) GetMyDictation(ctx context.Context, req api.GetMyDictationRequestObject) (api.GetMyDictationResponseObject, error) {
	d, err := s.dictation(ctx, s.q, req.Id)
	return api.GetMyDictation200JSONResponse(d), err
}

func (s *Server) GetDictation(ctx context.Context, req api.GetDictationRequestObject) (api.GetDictationResponseObject, error) {
	d, err := s.dictation(ctx, s.q, req.Id)
	if err != nil {
		return nil, err
	}
	if d.PhotoCount > 0 {
		pages, err := s.q.DictationPhotosForTeacher(ctx, db.DictationPhotosForTeacherParams{
			ID: d.Id, TeacherID: mustTeacher(ctx), Cutoff: s.now().Add(-dictationPhotoRetention),
		})
		if err != nil {
			return nil, err
		}
		photos := make([]string, len(pages))
		for i, key := range pages {
			b, err := s.photos.Read(ctx, key)
			if err != nil {
				return nil, err
			}
			photos[i] = base64.StdEncoding.EncodeToString(b)
		}
		d.Photos = &photos
		d.PhotoCount = len(pages)
		if d.Status == api.Submitted && d.PhotoCount > 0 {
			d.SuggestionsEnabled = new(configuredReader() != nil)
		}
	}
	return api.GetDictation200JSONResponse(d), nil
}

// Check dimensions before decoding the pixel buffer. Re-encoding also strips
// location data, EXIF, and any content appended after the JPEG image.
func dictationJPEG(encoded string) ([]byte, error) {
	const maxBytes = 2 << 20
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(raw) > maxBytes {
		return nil, errBadRequest("请上传不超过 2 MB 的 JPEG 照片。")
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 1600 || cfg.Height > 1600 {
		return nil, errBadRequest("照片格式或尺寸不合适，请重新拍照。")
	}
	img, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, errBadRequest("照片不完整，请重新拍照。")
	}
	var clean bytes.Buffer
	if err := jpeg.Encode(&clean, img, &jpeg.Options{Quality: 88}); err != nil {
		return nil, err
	}
	if clean.Len() > maxBytes {
		return nil, errBadRequest("照片太大了，请重新拍照。")
	}
	return clean.Bytes(), nil
}

func (s *Server) SubmitDictation(ctx context.Context, req api.SubmitDictationRequestObject) (api.SubmitDictationResponseObject, error) {
	out, err := s.dictation(ctx, s.q, req.Id)
	if err != nil {
		return nil, err
	}
	if out.SelfCheck != nil && *out.SelfCheck {
		return nil, errConflict("self_check", "请自行核对这份听写。")
	}
	h := sha256.New()
	for _, photo := range req.Body.Photos {
		fmt.Fprintf(h, "%d:%s", len(photo), photo)
	}
	digest := h.Sum(nil)
	replay := func(q *db.Queries) error {
		same, err := q.SamePhotos(ctx, db.SamePhotosParams{DictationID: req.Id, Digest: digest})
		if err != nil {
			return err
		}
		if !same {
			return errConflict("already_published", "这份已经交过了，用的是先交的那份")
		}
		out, err = s.dictation(ctx, q, req.Id)
		return err
	}
	if out.Status != api.Assigned {
		err = replay(s.q)
		return api.SubmitDictation200JSONResponse(out), err
	}
	// Validate the entire batch before the first write. Every upload uses fresh
	// keys, so a retry can never overwrite or clean up another request's pages.
	prefix := fmt.Sprintf("dictations/%s/%s/%s/", out.StudentId, req.Id, uuid.New())
	keys := make([]string, len(req.Body.Photos))
	pages := make([][]byte, len(keys))
	for i, photo := range req.Body.Photos {
		pages[i], err = dictationJPEG(photo)
		if err != nil {
			return nil, err
		}
		keys[i] = fmt.Sprintf("%s%d.jpg", prefix, i+1)
	}
	// Reserve outside the transaction: a crash or rollback leaves a durable
	// cleanup record. Claiming the keys locks them against the retention job.
	now := s.now()
	err = s.q.ReserveDictationPhotoKeys(ctx, db.ReserveDictationPhotoKeysParams{Keys: keys, DeleteAfter: now.Add(time.Hour)})
	if err != nil {
		return nil, err
	}
	err = s.tx(ctx, func(q *db.Queries) error {
		n, err := q.ClaimDictationPhotoKeys(ctx, keys)
		if err != nil {
			return err
		}
		if n != int64(len(keys)) {
			return errConflict("upload_expired", "上传已超时，请重新提交。")
		}
		d, err := s.dictation(ctx, q, req.Id)
		if err != nil {
			return err
		}
		if d.Status != api.Assigned {
			// Another submit completed during JPEG validation or while waiting
			// for the row lock. Take a fresh snapshot for its photo count.
			return replay(q)
		}
		for i, key := range keys {
			if err := s.photos.Put(ctx, key, bytes.NewReader(pages[i]), int64(len(pages[i])), "image/jpeg"); err != nil {
				return err
			}
			if err := q.InsertDictationPhoto(ctx, db.InsertDictationPhotoParams{
				DictationID: d.Id, Page: int32(i + 1), StorageKey: key, CreatedAt: now,
			}); err != nil {
				return err
			}
		}
		if err := q.SavePhotoReceipt(ctx, db.SavePhotoReceiptParams{DictationID: req.Id, Digest: digest}); err != nil {
			return err
		}
		out.Status = api.Submitted
		out.PhotoCount = len(keys)
		return q.SubmitDictation(ctx, db.SubmitDictationParams{ID: d.Id, SubmittedAt: &now})
	})
	if err != nil {
		// Deletion requires a surviving reservation, including when the client
		// disconnected while PostgreSQL was acknowledging a successful commit.
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		for _, key := range keys {
			if _, e := s.deletePendingPhoto(cleanup, key); e != nil {
				s.log.Error("dictation upload cleanup deferred", "err", e)
			}
		}
		return nil, err
	}
	return api.SubmitDictation200JSONResponse(out), nil
}

func (s *Server) PublishDictation(ctx context.Context, req api.PublishDictationRequestObject) (api.PublishDictationResponseObject, error) {
	var out api.Dictation
	grade := req.Body
	if strings.ContainsRune(grade.Comment, 0) {
		return nil, errBadRequest("评语中有无效字符。")
	}
	err := s.tx(ctx, func(q *db.Queries) error {
		row, err := s.paperRow(ctx, q, req.Id)
		if err != nil {
			return err
		}
		d, err := dictationDTO(row)
		if err != nil {
			return err
		}
		switch d.Status {
		case api.Assigned:
			return errConflict("not_submitted", "学生还没有交卷。")
		case api.Published:
			if slices.Equal(grade.Verdicts, d.Verdicts) && d.Comment == grade.Comment {
				out = d
				return nil
			}
			return errConflict("already_published", "这份听写已经批改并发布了。")
		}
		if len(grade.Verdicts) != len(d.Words) {
			return errBadRequest("请逐题完成批改。")
		}
		verdicts, err := json.Marshal(grade.Verdicts)
		if err != nil {
			return err
		}
		now := s.now()
		d.Verdicts, d.Comment, d.Status = grade.Verdicts, grade.Comment, api.Published
		if err := s.recordDictation(ctx, q, d, *row.Dictation.SubmittedAt); err != nil {
			return err
		}
		out = d
		return q.PublishDictation(ctx, db.PublishDictationParams{ID: d.Id, PublishedAt: &now, Verdicts: verdicts, Comment: grade.Comment})
	})
	return api.PublishDictation200JSONResponse(out), err
}

func (s *Server) recordDictation(ctx context.Context, q *db.Queries, d api.Dictation, submitted time.Time) error {
	ids := make([]string, len(d.Words))
	for i, w := range d.Words {
		ids[i] = w.WordId
	}
	states, err := q.GetWordStatesForUpdate(ctx, db.GetWordStatesForUpdateParams{StudentID: d.StudentId, WordIds: ids})
	if err != nil {
		return err
	}
	index := wordStateIndex(states)
	self := d.SelfCheck != nil && *d.SelfCheck
	for i, w := range d.Words {
		correct := d.Verdicts[i].Spelling == api.DictationVerdictSpellingCorrect
		if _, err := q.InsertAttempt(ctx, db.InsertAttemptParams{ID: uuid.New(), StudentID: d.StudentId, WordID: &w.WordId, UnitID: w.UnitId,
			Context: mastery.ContextDictation, Activity: mastery.ActivityDictation, Correct: correct, ClientTs: submitted}); err != nil {
			return err
		}
		row := index[w.WordId]
		// A view alone is not a spelling lesson. Keep the verdict in history,
		// but only self-check words that have already entered the review schedule.
		if self && (row == nil || row.ReviewStage == nil) {
			continue
		}
		if correct && !self {
			// A teacher can confirm a first spelling even when a later lesson arrived first.
			if err := s.awardLeaf(ctx, q, d.StudentId, w.UnitId, w.WordId, submitted, false); err != nil {
				return err
			}
		}
		if row != nil && (row.LastCorrectAt == nil || !row.LastCorrectAt.After(submitted)) {
			before := toMastery(*row)
			next, changed := mastery.Apply(&before, mastery.Attempt{WordID: w.WordId, UnitID: w.UnitId, Context: mastery.ContextDictation,
				Activity: mastery.ActivityDictation, Correct: correct, At: submitted}, s.mp)
			if changed {
				if _, err := q.UpsertWordState(ctx, upsertParams(d.StudentId, next)); err != nil {
					return err
				}
				if self && !before.HasMasteredOnce && next.HasMasteredOnce && next.FirstMasteredAt != nil {
					if err := s.awardLeaf(ctx, q, d.StudentId, next.UnitID, next.WordID, *next.FirstMasteredAt, true); err != nil {
						return err
					}
				}
			}
		}
	}
	return nil
}

func (s *Server) RedoDictation(ctx context.Context, req api.RedoDictationRequestObject) (api.RedoDictationResponseObject, error) {
	var out api.Dictation
	err := s.tx(ctx, func(q *db.Queries) error {
		d, err := s.dictation(ctx, q, req.Id)
		if err != nil {
			return err
		}
		if d.Status != api.Published {
			return errConflict("not_published", "请先批改并发布听写结果。")
		}
		// One follow-up per graded paper. A later round can itself be redone.
		if id, err := q.DictationRedoID(ctx, &req.Id); err == nil {
			out, err = s.dictation(ctx, q, id)
			return err
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		var words []api.DictationItem
		for i, v := range d.Verdicts {
			if v.Spelling != api.DictationVerdictSpellingCorrect {
				words = append(words, d.Words[i])
			}
		}
		if len(words) == 0 {
			return errConflict("no_mistakes", "这份听写的拼写全对了。")
		}
		const prefix = "错词再听写 · "
		title := []rune(strings.TrimPrefix(d.Title, prefix))
		out = api.Dictation{Id: uuid.New(), StudentId: d.StudentId, DisplayName: d.DisplayName, StudentNumber: d.StudentNumber,
			Title: prefix + string(title[:min(len(title), 64-len([]rune(prefix)))]), Pace: d.Pace, CreatedAt: s.now(), Status: api.Assigned,
			Words: words, Verdicts: []api.DictationVerdict{}}
		return saveDictation(ctx, q, mustTeacher(ctx), out, &req.Id)
	})
	return api.RedoDictation200JSONResponse(out), err
}

// Queue membership follows the submitted paper, even after withdrawal. A shared
// paper has several task links but only one marking action.
const teacherPapers = ` FROM dictations d JOIN students s ON s.id=d.student_id AND s.teacher_id=d.teacher_id
 WHERE d.teacher_id=$1 AND s.deleted_at IS NULL AND d.submitted_at IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM unit_papers u WHERE u.dictation_id=d.id AND u.practice) `

func (s *Server) MarkingQueue(ctx context.Context, req api.MarkingQueueRequestObject) (api.MarkingQueueResponseObject, error) {
	published := req.Params.Status != nil && *req.Params.Status == "published"
	rows, err := s.pool.Query(ctx, `SELECT d.id,d.student_id,s.display_name,d.title,d.submitted_at,d.published_at,d.redo_of,
 ARRAY(SELECT DISTINCT p.task_id FROM task_papers p JOIN learning_tasks t ON t.id=p.task_id WHERE p.dictation_id=d.id AND t.teacher_id=$1 ORDER BY p.task_id)`+teacherPapers+`
 AND (d.published_at IS NOT NULL)=$2 ORDER BY d.published_at DESC,d.submitted_at,d.id`, mustTeacher(ctx), published)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := api.MarkingQueue200JSONResponse{Items: []api.MarkingPaper{}}
	for rows.Next() {
		var d api.MarkingPaper
		if err := rows.Scan(&d.Id, &d.StudentId, &d.DisplayName, &d.Title, &d.SubmittedAt, &d.PublishedAt, &d.RedoOf, &d.TaskIds); err != nil {
			return nil, err
		}
		out.Items = append(out.Items, d)
	}
	return out, rows.Err()
}
