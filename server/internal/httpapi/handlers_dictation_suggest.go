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
	"github.com/houx15/vocab-builder/server/internal/spelling"
	"golang.org/x/sync/errgroup"
)

type pageReader interface {
	Read(context.Context, []byte) ([]dictationreader.Line, dictationreader.Usage, error)
}

// The reader is opt-in. No default model, key sent to the browser, or request on page load.
func configuredReader() pageReader {
	if os.Getenv("DICTATION_TRANSFER_ALLOWED") != "true" {
		return nil
	}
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
	return readPages(ctx, reader, pages, words, false)
}

// For automatic grading a failed page is left for the teacher, without
// suppressing readable answers on other pages. The legacy draft is all-or-none.
func readPages(ctx context.Context, reader pageReader, pages [][]byte, words []api.DictationItem, partial bool) (api.DictationSuggestions, error) {
	group, ctx := errgroup.WithContext(ctx)
	group.SetLimit(4)
	lines := make([][]dictationreader.Line, len(pages))
	for i, photo := range pages {
		group.Go(func() error {
			if err := ctx.Err(); err != nil {
				return err
			}
			page, _, err := reader.Read(ctx, photo)
			if err == nil {
				lines[i] = page
			}
			if partial {
				return nil
			}
			return err
		})
	}
	if group.Wait() != nil {
		return api.DictationSuggestions{}, &HTTPError{Status: 502, Code: "reader_failed", Message: "未能读完整份听写。请重试，或对照照片直接复核。"}
	}
	return dictationgrade.Suggest(words, lines...), nil
}

// Automatic grading needs two independent readings. The models never receive
// the key, pupil identity or each other's transcript. A mismatch is not a miss.
type pairedReader struct{ a, b pageReader }

func automaticReader() pageReader {
	if os.Getenv("DICTATION_AUTO_MARK") != "true" || os.Getenv("DICTATION_TRANSFER_ALLOWED") != "true" {
		return nil
	}
	a := configuredReader()
	model := strings.TrimSpace(os.Getenv("DICTATION_READER_B"))
	if a == nil || model == strings.TrimSpace(os.Getenv("DICTATION_READER_A")) {
		return nil
	}
	b, err := dictationreader.New(model, strings.TrimSpace(os.Getenv("DASHSCOPE_API_KEY")))
	if err != nil {
		return nil
	}
	return pairedReader{a, b}
}

func (r pairedReader) Read(ctx context.Context, photo []byte) ([]dictationreader.Line, dictationreader.Usage, error) {
	var pages [2][]dictationreader.Line
	var usage [2]dictationreader.Usage
	group, c := errgroup.WithContext(ctx)
	for i, reader := range []pageReader{r.a, r.b} {
		group.Go(func() error {
			var err error
			pages[i], usage[i], err = reader.Read(c, photo)
			return err
		})
	}
	err := group.Wait()
	total := dictationreader.Usage{Input: usage[0].Input + usage[1].Input, Output: usage[0].Output + usage[1].Output}
	if err != nil {
		return nil, total, err
	}
	return agreedLines(pages[0], pages[1]), total, nil
}

func agreedLines(first, second []dictationreader.Line) []dictationreader.Line {
	type pair struct {
		lines  [2]dictationreader.Line
		counts [2]int
	}
	byNumber := map[int]*pair{}
	for i, page := range [][]dictationreader.Line{first, second} {
		for _, line := range page {
			if byNumber[line.N] == nil {
				byNumber[line.N] = &pair{}
			}
			p := byNumber[line.N]
			p.lines[i] = line
			p.counts[i]++
		}
	}
	var out []dictationreader.Line
	anyWriting := false
	for n, p := range byNumber {
		a, b := p.lines[0], p.lines[1]
		a.N = n
		a.Unclear = p.counts != [2]int{1, 1} || a.Unclear || b.Unclear || spelling.Normalize(a.EN) != spelling.Normalize(b.EN)
		if !a.Unclear && strings.TrimSpace(a.EN) != "" {
			anyWriting = true
		}
		if a.ZH != b.ZH {
			a.ZH = ""
		}
		if a.POS != b.POS {
			a.POS = ""
		}
		// A location is usable only when both readers agree on all four edges.
		if !sameBox(a.Box, b.Box) {
			a.Box = nil
		}
		out = append(out, a)
	}
	if !anyWriting {
		for i := range out {
			out[i].Unclear = true
		}
	}
	return out
}

func sameBox(a, b []int) bool {
	if len(a) != 4 || len(b) != 4 {
		return false
	}
	for i, v := range a {
		if v < 0 || v > 1000 || b[i] < 0 || b[i] > 1000 || v-b[i] > 25 || b[i]-v > 25 {
			return false
		}
	}
	return true
}
