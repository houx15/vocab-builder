package httpapi

import (
	"context"
	"os"
	"strings"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/dictationgrade"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
	"golang.org/x/sync/errgroup"
)

type pageReader interface {
	Read(context.Context, []byte) ([]dictationreader.Line, dictationreader.Usage, error)
}

// The reader is opt-in. No default model, key sent to the browser, or request on page load.
func configuredReader() pageReader {
	model := strings.TrimSpace(os.Getenv("DICTATION_READER_A"))
	key := strings.TrimSpace(os.Getenv("DASHSCOPE_API_KEY"))
	r, err := dictationreader.New(model, key)
	if err != nil {
		return nil
	}
	return r
}

// Read only the teacher's stored pages. Never persist an OCR response or call the publication path.
func (s *Server) SuggestDictation(ctx context.Context, req api.SuggestDictationRequestObject) (api.SuggestDictationResponseObject, error) {
	d, err := s.dictation(ctx, s.q, req.Id)
	if err != nil {
		return nil, err
	}
	if req.Body == nil || !req.Body.AnonymousConfirmed {
		return nil, errBadRequest("请先确认每张照片都不含姓名、学号、人脸等个人信息。")
	}
	if d.Status != api.Submitted {
		return nil, errConflict("not_pending_review", "只有已交卷、尚未发布结果的听写可以生成复核建议。")
	}
	reader := configuredReader()
	if reader == nil {
		return nil, &HTTPError{Status: 503, Code: "reader_disabled", Message: "尚未开启听写识别，请对照照片复核。"}
	}
	keys, err := s.q.DictationPhotosForTeacher(ctx, db.DictationPhotosForTeacherParams{
		ID: req.Id, TeacherID: mustTeacher(ctx), Cutoff: s.now().Add(-dictationPhotoRetention),
	})
	if err != nil {
		return nil, err
	}
	if len(keys) == 0 || len(keys) != d.PhotoCount {
		return nil, errConflict("photos_unavailable", "作业照片不完整或已过期，无法生成建议。")
	}
	// Leave time to respond before the HTTP server's 60 s write deadline.
	ctx, cancel := context.WithTimeout(ctx, 50*time.Second)
	defer cancel()
	pages := make([][]byte, len(keys))
	for i, key := range keys {
		pages[i], err = s.photos.Read(ctx, key)
		if err != nil {
			return nil, err
		}
	}
	draft, err := suggestMarks(ctx, reader, pages, d.Words)
	if err != nil {
		return nil, err
	}
	return api.SuggestDictation200JSONResponse(draft), nil
}

// Keep answer keys outside the reader. All pages must return before matching by question
// number, otherwise a missing page could mask duplicate numbers on another page.
func suggestMarks(ctx context.Context, reader pageReader, pages [][]byte, words []api.DictationItem) (api.DictationSuggestions, error) {
	group, ctx := errgroup.WithContext(ctx)
	group.SetLimit(4)
	lines := make([][]dictationreader.Line, len(pages))
	for i, photo := range pages {
		group.Go(func() error {
			if err := ctx.Err(); err != nil {
				return err
			}
			page, _, err := reader.Read(ctx, photo)
			lines[i] = page
			return err
		})
	}
	if group.Wait() != nil {
		return api.DictationSuggestions{}, &HTTPError{Status: 502, Code: "reader_failed", Message: "未能读完整份听写。请重试，或对照照片直接复核。"}
	}
	return dictationgrade.Suggest(words, lines...), nil
}
