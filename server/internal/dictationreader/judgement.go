package dictationreader

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"slices"
	"strings"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/spelling"
	"golang.org/x/sync/errgroup"
)

func canonical(t string) string {
	s := strings.ReplaceAll(spelling.Normalize(t), " ", "")
	switch s {
	case "colour":
		return "color"
	case "mum":
		return "mom"
	}
	return s
}
func uncertain() api.DictationVerdict {
	return api.DictationVerdict{Spelling: "unclear", Pos: "unclear", Meaning: "unclear"}
}
func judge(p pair, w api.DictationItem) api.DictationVerdict {
	v := uncertain()
	a, b := p.a, p.b
	if p.unsafe || a.Crossed || b.Crossed || a.Unclear || b.Unclear {
		return v
	}
	x, y, z, key := canonical(a.En), canonical(b.En), canonical(p.letters), canonical(w.Text)
	if x == y && x == z && x != "" {
		if x == key {
			v.Spelling = "correct"
		} else {
			v.Spelling = "wrong"
		}
	} else if x == "" && y == "" && !p.box.valid() && a.N != 0 && b.N != 0 {
		v.Spelling = "blank"
	}
	if canonical(a.Pos) == canonical(b.Pos) {
		switch {
		case w.Pos == "" || canonical(w.Pos) == canonical(a.Pos):
			v.Pos = "correct"
		case a.Pos == "":
			v.Pos = "blank"
		default:
			v.Pos = "wrong"
		}
	}
	if strings.TrimSpace(a.Zh) == strings.TrimSpace(b.Zh) {
		switch {
		case a.Zh == "":
			v.Meaning = "blank"
		case p.meaning == "right":
			v.Meaning = "correct"
		case p.meaning == "wrong":
			v.Meaning = "wrong"
		}
	}
	return v
}
func number(lines []handwriting, offset int) bool {
	if !slices.ContainsFunc(lines, func(h handwriting) bool { return h.N == 0 }) {
		return true
	}
	if slices.ContainsFunc(lines, func(h handwriting) bool { return h.N != 0 || !h.EnBox.valid() }) {
		return false
	}
	slices.SortFunc(lines, func(a, b handwriting) int { return a.EnBox[0] - b.EnBox[0] })
	ambiguous := false
	if lines[len(lines)-1].EnBox[0]-lines[0].EnBox[0] > 300 {
		for i := 1; i < len(lines); i++ {
			if lines[i].EnBox[0]-lines[i-1].EnBox[0] > 120 {
				ambiguous = true
			}
		}
	}
	slices.SortFunc(lines, func(a, b handwriting) int { return a.EnBox[1] + a.EnBox[3] - b.EnBox[1] - b.EnBox[3] })
	for i := range lines {
		lines[i].N = offset + i + 1
	}
	return !ambiguous
}
func (r *PhotoReader) verify(ctx context.Context, reserve Reserve, im image.Image, pairs []pair, words []api.DictationItem) error {
	group, c := errgroup.WithContext(ctx)
	group.SetLimit(4)
	var ids []int
	var meanings []map[string]any
	for i, p := range pairs {
		if p.box.valid() {
			ids = append(ids, i)
		}
		if p.a.Zh != "" && p.a.Zh == p.b.Zh {
			meanings = append(meanings, map[string]any{"n": i + 1, "en": words[i].Text, "written_zh": p.a.Zh, "target_zh": words[i].Zh})
		}
	}
	if len(meanings) > 0 {
		group.Go(func() error {
			data, _ := json.Marshal(meanings)
			var verdicts []struct {
				N       int
				Verdict string
			}
			if e := r.ask(c, reserve, r.Models[2], meaningPrompt+"\n\n题目列表：\n"+string(data), nil, 1024, &verdicts); e != nil {
				return e
			}
			for _, v := range verdicts {
				if v.N > 0 && v.N <= len(pairs) {
					pairs[v.N-1].meaning = v.Verdict
				}
			}
			return nil
		})
	}
	for batch := range slices.Chunk(ids, 7) {
		group.Go(func() error {
			var imgs [][]byte
			for _, i := range batch {
				imgs = append(imgs, crop(im, pairs[i].box))
			}
			var letters []struct {
				I       int
				Letters string
			}
			if e := r.ask(c, reserve, r.Models[1], lettersPrompt, imgs, 512, &letters); e != nil {
				return e
			}
			for _, v := range letters {
				if v.I > 0 && v.I <= len(batch) {
					pairs[batch[v.I-1]].letters = v.Letters
				}
			}
			return nil
		})
	}
	return group.Wait()
}
func (r *PhotoReader) Grade(ctx context.Context, reserve Reserve, photos [][]byte, words []api.DictationItem) ([]Mark, error) {
	marks := make([]Mark, len(words))
	seen := make([]bool, len(words))
	for i := range marks {
		marks[i].Verdict = uncertain()
	}
	offset := 0
	for page, photo := range photos {
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(photo))
		if err != nil || cfg.Width > 1600 || cfg.Height > 1600 {
			return nil, badAnswer
		}
		im, err := jpeg.Decode(bytes.NewReader(photo))
		if err != nil {
			return nil, badAnswer
		}
		sheets, e := r.locate(ctx, reserve, im)
		if e != nil {
			return nil, e
		}
		angle := sheets[0].Rotation
		if angle == 0 {
			angle = sheets[1].Rotation
		}
		if angle != 0 {
			if angle != 90 && angle != 180 && angle != 270 {
				return nil, badAnswer
			}
			im = upright(im, angle)
			sheets, e = r.locate(ctx, reserve, im)
			if e != nil {
				return nil, e
			}
		}
		pairs := make([]pair, len(words))
		unknown := false
		for j, s := range sheets {
			if !number(s.Items, offset) || s.Rotation != 0 {
				unknown = true
			}
			for _, h := range s.Items {
				if h.N < 1 || h.N > len(words) {
					unknown = true
					continue
				}
				p := &pairs[h.N-1]
				slot := &p.a
				if j == 1 {
					slot = &p.b
				}
				if slot.N != 0 {
					p.unsafe = true
				}
				*slot = h
			}
		}
		for i := range pairs {
			p := &pairs[i]
			p.box = midpoint(p.a.EnBox, p.b.EnBox)
			p.unsafe = p.unsafe || unknown || p.a.N == 0 || p.b.N == 0
			for j := 0; j < i; j++ {
				if overlap(p.box, pairs[j].box) {
					p.unsafe = true
					pairs[j].unsafe = true
				}
			}
		}
		if e = r.verify(ctx, reserve, im, pairs, words); e != nil {
			return nil, e
		}
		for i, p := range pairs {
			if p.a.N == 0 && p.b.N == 0 {
				continue
			}
			offset = max(offset, i+1)
			if seen[i] {
				marks[i].Verdict = uncertain()
				continue
			}
			seen[i] = true
			h := p.a
			if h.N == 0 {
				h = p.b
			}
			english := h.En
			if p.letters != "" {
				english = strings.Join(strings.Fields(p.letters), "")
			}
			marks[i] = Mark{judge(p, words[i]), p.box.restore(page, angle), api.PaperReading{English: &english, Pos: &h.Pos, Chinese: &h.Zh, Sub: midpoint(p.a.SubBox, p.b.SubBox).restore(page, angle)}}
		}
	}
	return marks, nil
}
