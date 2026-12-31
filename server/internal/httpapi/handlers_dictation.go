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
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
	"github.com/houx15/vocab-builder/server/internal/spelling"
	"github.com/jackc/pgx/v5"
)

// The key and the teacher's verdicts are snapshots, not projections of a
// potentially newer textbook. Only detail endpoints return photo bytes.
func dictationDTO(row db.GetDictationRow) (api.Dictation, error) {
	d := row.Dictation
	out := api.Dictation{SelfCheck: &row.SelfCheck, Id: d.ID, StudentId: d.StudentID, DisplayName: row.DisplayName, StudentNumber: row.StudentNumber, Title: d.Title,
		Pace: api.DictationPace(d.Pace), CreatedAt: d.CreatedAt, DueAt: d.DueAt, PhotoCount: int(row.PhotoCount), Comment: d.Comment, Status: api.Assigned}
	if d.MarkingState != "" {
		out.Marking = &d.MarkingState
	}
	if d.PublishedAt == nil && len(d.PartialMarks) > 0 {
		d.Verdicts = d.PartialMarks
	}
	if d.PublishedAt != nil {
		out.Status = api.Published
	} else if d.SubmittedAt != nil {
		out.Status = api.Submitted
	}
	if err := json.Unmarshal(d.Words, &out.Words); err != nil {
		return out, err
	}
	out.Revision = new(fmt.Sprintf("%x", sha256.Sum256(d.Verdicts)))
	var marks []storedMark
	if err := json.Unmarshal(d.Verdicts, &marks); err != nil {
		return out, err
	}
	if len(marks) > 0 && marks[0].Automatic {
		out.Automatic = new(true)
		readings := make([]api.PaperReading, len(marks))
		for i, m := range marks {
			readings[i] = m.Reading
		}
		out.Readings = &readings
		if slices.ContainsFunc(readings, func(r api.PaperReading) bool { return r.English != nil }) {
			out.Status = api.Published
		}
	}
	out.Verdicts = make([]api.DictationVerdict, len(marks))
	boxes := map[string]api.PaperBox{}
	for i, m := range marks {
		out.Verdicts[i] = m.DictationVerdict
		if m.Spelling != "unclear" {
			out.Status = api.Published
		}
		if m.Box != nil {
			boxes[strconv.Itoa(i)] = *m.Box
		}
	}
	if len(boxes) > 0 {
		out.Boxes = &boxes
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
	if err == nil && d.PhotoCount > 0 && (len(d.Verdicts) > 0 || d.Marking != nil && *d.Marking == "unreadable") {
		keys, e := s.q.MyPaperPhotos(ctx, db.MyPaperPhotosParams{ID: d.Id, StudentID: d.StudentId, Cutoff: s.now().Add(-dictationPhotoRetention)})
		if e != nil {
			return nil, e
		}
		photos := make([]string, len(keys))
		for i, k := range keys {
			b, e := s.photos.Read(ctx, k)
			if e != nil {
				return nil, e
			}
			photos[i] = base64.StdEncoding.EncodeToString(b)
		}
		d.Photos = &photos
	}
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
	if out.Status != api.Assigned && (out.Marking == nil || *out.Marking != "unreadable") {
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
	fresh := false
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
		if d.Marking != nil && *d.Marking == "unreadable" {
			same, e := q.SamePhotos(ctx, db.SamePhotosParams{DictationID: d.Id, Digest: digest})
			if e != nil {
				return e
			}
			if same {
				return replay(q)
			}
			if e = q.ReplaceUnreadablePhotos(ctx, d.Id); e != nil {
				return e
			}
			out.Marking = nil
		} else if d.Status != api.Assigned {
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
		fresh = true
		out.Status = api.Submitted
		out.PhotoCount = len(keys)
		if s.grader != nil {
			if err := q.SchedulePhotoMarking(ctx, d.Id); err != nil {
				return err
			}
			out.Marking = new("working")
		}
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
	if fresh && s.reader != nil {
		crop := answerArea(pages, len(out.Words))
		if crop == nil {
			return api.SubmitDictation200JSONResponse(out), nil
		}
		// Work on the committed hand-in. A concurrent human grade always wins.
		auto, cancel := context.WithTimeout(context.WithoutCancel(ctx), 45*time.Second)
		defer cancel()
		if draft, e := readPages(auto, s.reader, [][]byte{crop.jpeg}, out.Words, true); e == nil && slices.ContainsFunc(draft.Items, func(item api.DictationSuggestion) bool { return item.Spelling != nil }) {
			// Crop-relative coordinates cannot be used on the original photo.
			crop.restoreCoordinates(draft.Items)
			grade := api.DictationGrade{Revision: out.Revision}
			for _, item := range draft.Items {
				v := api.DictationVerdict{Spelling: "unclear", Meaning: "unclear", Pos: "unclear"}
				if item.Spelling != nil {
					v.Spelling = api.DictationVerdictSpelling(*item.Spelling)
					if item.Meaning != nil {
						v.Meaning = "correct"
					}
					if item.WordClass != nil {
						v.Pos = "correct"
					}
				}
				grade.Verdicts = append(grade.Verdicts, v)
			}
			// A provider timeout must not consume the time reserved for saving.
			persist, done := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer done()
			if result, e := s.markPaper(persist, req.Id, grade, draft.Items, nil); e == nil {
				out = result
			} else if current, err := s.dictation(persist, s.q, req.Id); err == nil {
				out = current
			}
		}
	}
	return api.SubmitDictation200JSONResponse(out), nil
}

// Metadata lives inside the existing verdict snapshot. Only the public decision
// and optional image coordinates leave the server.
type storedMark struct {
	Automatic bool             `json:"automatic,omitempty"`
	Reading   api.PaperReading `json:"reading,omitzero"`
	api.DictationVerdict
	Box     *api.PaperBox  `json:"box,omitempty"`
	Attempt *uuid.UUID     `json:"attempt,omitempty"`
	Before  *mastery.State `json:"before,omitempty"`
	Version string         `json:"version,omitempty"`
}

func (s *Server) PublishDictation(ctx context.Context, req api.PublishDictationRequestObject) (api.PublishDictationResponseObject, error) {
	out, err := s.markPaper(ctx, req.Id, *req.Body, nil, nil)
	return api.PublishDictation200JSONResponse(out), err
}

func (s *Server) markPaper(ctx context.Context, id uuid.UUID, grade api.DictationGrade, auto []api.DictationSuggestion, readings []api.PaperReading) (api.Dictation, error) {
	var out api.Dictation
	if strings.ContainsRune(grade.Comment, 0) {
		return out, errBadRequest("评语中有无效字符。")
	}
	err := s.tx(ctx, func(q *db.Queries) error {
		row, err := s.paperRow(ctx, q, id)
		if err != nil {
			return err
		}
		d, err := dictationDTO(row)
		if err != nil {
			return err
		}
		if d.Status == api.Assigned {
			return errConflict("not_submitted", "学生还没有交卷。")
		}
		if auto == nil && grade.Resolve == nil && d.Status == api.Published && slices.Equal(grade.Verdicts, d.Verdicts) && grade.Comment == d.Comment {
			out = d
			return nil
		}
		if auto != nil && (len(d.Verdicts) > 0 || d.Status != api.Submitted) {
			return errConflict("grade_changed", "老师已批改")
		}
		if grade.Revision == nil && d.Status == api.Published {
			return errConflict("already_published", "这份听写已经批改并发布了。")
		}
		if grade.Revision != nil && *grade.Revision != *d.Revision {
			return errConflict("grade_changed", "批改结果已更新，请重新核对。")
		}
		if len(grade.Verdicts) != len(d.Words) {
			return errBadRequest("请逐题完成批改。")
		}
		marks := make([]storedMark, len(d.Words))
		if len(d.Verdicts) > 0 {
			raw := row.Dictation.Verdicts
			if row.Dictation.PublishedAt == nil {
				raw = row.Dictation.PartialMarks
			}
			if err = json.Unmarshal(raw, &marks); err != nil {
				return err
			}
		}
		if grade.Resolve != nil {
			i := *grade.Resolve
			if i < 0 || i >= len(marks) || marks[i].Reading.Appeal == nil || *marks[i].Reading.Appeal != "pending" || grade.Revision == nil {
				return errConflict("appeal_changed", "申诉状态已更新")
			}
			decision := api.PaperReadingAppeal("upheld")
			before, after := marks[i].DictationVerdict, grade.Verdicts[i]
			if before.Spelling == "blank" && after.Spelling == "wrong" {
				after.Spelling = "blank"
			}
			if before.Pos == "blank" && after.Pos == "wrong" {
				after.Pos = "blank"
			}
			if before.Meaning == "blank" && after.Meaning == "wrong" {
				after.Meaning = "blank"
			}
			grade.Verdicts[i] = after
			if improvedVerdict(before, after) {
				decision = "corrected"
			}
			marks[i].Reading.Appeal = &decision
		}
		for i, v := range grade.Verdicts {
			if readings != nil {
				marks[i].Reading = readings[i]
			}
			if v.Spelling == "unclear" && (grade.Revision == nil || (marks[i].Spelling != "" && marks[i].Spelling != "unclear")) {
				return errBadRequest("已批改的题目不能改为待批改。")
			}
			if auto != nil {
				marks[0].Automatic = true
				marks[i].Box = auto[i].Box
			}
		}
		old := d.Verdicts
		d.Verdicts = grade.Verdicts
		now := s.now()
		if row.Dictation.PublishedAt != nil {
			now = *row.Dictation.PublishedAt
		}
		partial := slices.ContainsFunc(grade.Verdicts, func(v api.DictationVerdict) bool { return v.Spelling == "unclear" })
		// Preserve legacy drafts. In the photo flow each decided spelling
		// carries its own attempt ID, even while other words are unresolved.
		if !partial || readings != nil || slices.ContainsFunc(marks, func(m storedMark) bool { return m.Reading.English != nil }) {
			if row.Dictation.PublishedAt == nil && !slices.ContainsFunc(marks, func(m storedMark) bool { return m.Attempt != nil }) {
				old = nil
			}
			if err = s.applyMarks(ctx, q, d, *row.Dictation.SubmittedAt, now, marks, old); err != nil {
				return err
			}
		}
		for i, v := range grade.Verdicts {
			marks[i].DictationVerdict = v
		}
		marks[0].Version = uuid.NewString()
		raw, err := json.Marshal(marks)
		if err != nil {
			return err
		}
		if partial {
			err = q.SavePartialMarks(ctx, db.SavePartialMarksParams{ID: id, Marks: raw, Comment: grade.Comment})
		} else {
			err = q.PublishDictation(ctx, db.PublishDictationParams{ID: id, PublishedAt: &now, Verdicts: raw, Comment: grade.Comment})
		}
		if err != nil {
			return err
		}
		if err = q.FinishPhotoMarking(ctx, id); err != nil {
			return err
		}
		out, err = s.dictation(ctx, q, id)
		return err
	})
	return out, err
}

func (s *Server) recordDictation(ctx context.Context, q *db.Queries, d api.Dictation, submitted time.Time) error {
	return s.applyMarks(ctx, q, d, submitted, submitted, make([]storedMark, len(d.Words)), nil)
}
func (s *Server) applyMarks(ctx context.Context, q *db.Queries, d api.Dictation, submitted, graded time.Time, marks []storedMark, old []api.DictationVerdict) error {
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
		if d.Verdicts[i].Spelling == "unclear" {
			continue
		}
		m := &marks[i]
		row := index[w.WordId]
		revising := len(old) > 0 && old[i].Spelling != "unclear"
		if revising {
			if (old[i].Spelling == "correct") == correct {
				continue
			}
			id, err := q.CorrectDictationAttempt(ctx, db.CorrectDictationAttemptParams{StudentID: d.StudentId, WordID: &w.WordId, UnitID: w.UnitId, AttemptID: m.Attempt, Handed: submitted, Graded: graded, Correct: correct})
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			if err == nil {
				m.Attempt = &id
			}
		} else {
			m.Attempt = new(uuid.New())
			if _, err := q.InsertAttempt(ctx, db.InsertAttemptParams{ID: *m.Attempt, StudentID: d.StudentId, WordID: &w.WordId, UnitID: w.UnitId, Context: mastery.ContextDictation, Activity: mastery.ActivityDictation, Correct: correct, ClientTs: submitted}); err != nil {
				return err
			}
		}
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
			if !revising {
				m.Before = new(before)
			} else if m.Before != nil {
				prior, _ := mastery.Apply(m.Before, mastery.Attempt{Context: mastery.ContextDictation, Activity: mastery.ActivityDictation, Correct: !correct, At: submitted}, s.mp)
				// Do not roll back later study or another paper.
				if !sameState(prior, before) {
					if !correct {
						if err := s.retractLeaf(ctx, q, d.StudentId, w, submitted); err != nil {
							return err
						}
					}
					continue
				}
				before = *m.Before
			} else if correct && before.NeedsRelearn {
				before.NeedsRelearn = false
				before.LapseCount = max(0, before.LapseCount-1)
			}
			next, changed := mastery.Apply(&before, mastery.Attempt{WordID: w.WordId, UnitID: w.UnitId, Context: mastery.ContextDictation,
				Activity: mastery.ActivityDictation, Correct: correct, At: submitted}, s.mp)
			if changed || revising {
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
		if revising && !correct {
			if err := s.retractLeaf(ctx, q, d.StudentId, w, submitted); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Server) retractLeaf(ctx context.Context, q *db.Queries, student uuid.UUID, w api.DictationItem, at time.Time) error {
	key := spelling.Normalize(w.Text)
	meaning := s.content.LeafMeaning(w.WordId, w.Zh)
	ids := []string{w.WordId}
	for _, book := range s.content.TextbookIDs() {
		tb, ok := s.content.Textbook(book)
		if !ok {
			continue
		}
		for _, u := range tb.Units {
			for _, other := range u.Words {
				if s.content.LeafMeaning(other.ID, other.Zh) == meaning && spelling.Normalize(other.Text) == key {
					ids = append(ids, other.ID)
				}
			}
		}
	}
	return q.RetractPaperLeaf(ctx, db.RetractPaperLeafParams{StudentID: student, UnitID: w.UnitId, Spelling: key, Meaning: meaning, Submitted: at, Ids: ids})
}

func sameState(a, b mastery.State) bool {
	equal := func(x, y *time.Time) bool { return x == y || x != nil && y != nil && x.Equal(*y) }
	return a.LapseCount == b.LapseCount && a.NeedsRelearn == b.NeedsRelearn && equal(a.LastCorrectAt, b.LastCorrectAt) && equal(a.NextReviewAt, b.NextReviewAt) && equal(a.GraduatedAt, b.GraduatedAt)
}

func (s *Server) RedoDictation(ctx context.Context, req api.RedoDictationRequestObject) (api.RedoDictationResponseObject, error) {
	var out api.Dictation
	err := s.tx(ctx, func(q *db.Queries) error {
		d, err := s.dictation(ctx, q, req.Id)
		if err != nil {
			return err
		}
		if d.Status != api.Published || slices.ContainsFunc(d.Verdicts, func(v api.DictationVerdict) bool { return v.Spelling == "unclear" }) {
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
			if v.Spelling != "unclear" && v.Spelling != api.DictationVerdictSpellingCorrect {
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

const needsReview = `(d.published_at IS NULL OR d.verdicts @> '[{"spelling":"unclear"}]'
 OR d.verdicts @> '[{"reading":{"appeal":"pending"}}]'
 OR (coalesce(d.verdicts->0->>'automatic','false')='true'
     AND d.verdicts @> '[{"reading":{}}]'
     AND (d.verdicts @> '[{"meaning":"unclear"}]' OR d.verdicts @> '[{"pos":"unclear"}]')))`
const pendingPaper = " AND d.marking_state NOT IN ('working','unreadable') AND " + needsReview

func (s *Server) MarkingQueue(ctx context.Context, req api.MarkingQueueRequestObject) (api.MarkingQueueResponseObject, error) {
	published := req.Params.Status != nil && *req.Params.Status == "published"
	rows, err := s.pool.Query(ctx, `SELECT d.id,d.student_id,s.display_name,d.title,d.submitted_at,d.published_at,d.redo_of,d.marking_state,coalesce(d.partial_marks,d.verdicts),ARRAY(SELECT item->>'text' FROM jsonb_array_elements(d.words) item),
 ARRAY(SELECT DISTINCT p.task_id FROM task_papers p JOIN learning_tasks t ON t.id=p.task_id WHERE p.dictation_id=d.id AND t.teacher_id=$1 ORDER BY p.task_id)`+teacherPapers+`
 AND (`+needsReview+`)<>$2 ORDER BY d.published_at DESC,d.submitted_at,d.id`, mustTeacher(ctx), published)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := api.MarkingQueue200JSONResponse{Items: []api.MarkingPaper{}}
	for rows.Next() {
		var d api.MarkingPaper
		var raw []byte
		var labels []string
		var state string
		if err := rows.Scan(&d.Id, &d.StudentId, &d.DisplayName, &d.Title, &d.SubmittedAt, &d.PublishedAt, &d.RedoOf, &state, &raw, &labels, &d.TaskIds); err != nil {
			return nil, err
		}
		if state != "" {
			d.Marking = &state
		}
		var ms []storedMark
		if err := json.Unmarshal(raw, &ms); err != nil {
			return nil, err
		}
		if len(ms) > 0 && ms[0].Automatic {
			appeals, uncertain := []int{}, []int{}
			for i, m := range ms {
				if m.Reading.Appeal != nil && *m.Reading.Appeal == "pending" {
					appeals = append(appeals, i)
				} else if m.Spelling == "unclear" || m.Pos == "unclear" || m.Meaning == "unclear" {
					uncertain = append(uncertain, i)
				}
			}
			d.WordLabels = &labels
			d.Appeals = &appeals
			d.Uncertain = &uncertain
		}
		out.Items = append(out.Items, d)
	}
	priority := func(d api.MarkingPaper) int {
		if d.Appeals != nil && len(*d.Appeals) > 0 {
			return 0
		}
		if d.Uncertain != nil && len(*d.Uncertain) > 0 {
			return 1
		}
		return 2
	}
	slices.SortStableFunc(out.Items, func(a, b api.MarkingPaper) int { return priority(a) - priority(b) })
	return out, rows.Err()
}

// The locked snapshot includes appeal state in its revision. Withdrawing
// invalidates a teacher's stale decision, and a decided word cannot reopen.
func (s *Server) AppealDictation(ctx context.Context, req api.AppealDictationRequestObject) (api.AppealDictationResponseObject, error) {
	var out api.Dictation
	err := s.tx(ctx, func(q *db.Queries) error {
		row, err := s.paperRow(ctx, q, req.Id)
		if err != nil {
			return err
		}
		d := row.Dictation
		raw := d.Verdicts
		if d.PublishedAt == nil {
			raw = d.PartialMarks
		}
		var marks []storedMark
		i := req.Body.Index
		if json.Unmarshal(raw, &marks) != nil || i < 0 || i >= len(marks) || !marks[0].Automatic {
			return errBadRequest("这题不能申诉")
		}
		m := &marks[i]
		state := api.PaperReadingAppeal("pending")
		if req.Body.Withdraw {
			if m.Reading.Appeal == nil || *m.Reading.Appeal != "pending" {
				return errConflict("appeal_changed", "申诉状态已更新")
			}
			state = "withdrawn"
		} else if m.Reading.Appeal != nil {
			return errConflict("already_appealed", "这题已申诉过")
		}
		m.Reading.Appeal = &state
		raw, err = json.Marshal(marks)
		if err != nil {
			return err
		}
		if d.PublishedAt == nil {
			err = q.SavePartialMarks(ctx, db.SavePartialMarksParams{ID: req.Id, Comment: d.Comment, Marks: raw})
		} else {
			err = q.PublishDictation(ctx, db.PublishDictationParams{ID: req.Id, PublishedAt: d.PublishedAt, Comment: d.Comment, Verdicts: raw})
		}
		if err != nil {
			return err
		}
		out, err = s.dictation(ctx, q, req.Id)
		return err
	})
	return api.AppealDictation200JSONResponse(out), err
}

func improvedVerdict(before, after api.DictationVerdict) bool {
	accepted := func(v string) bool { return v == "correct" || v == "close" }
	return !accepted(string(before.Spelling)) && accepted(string(after.Spelling)) ||
		!accepted(string(before.Pos)) && accepted(string(after.Pos)) ||
		!accepted(string(before.Meaning)) && accepted(string(after.Meaning))
}
