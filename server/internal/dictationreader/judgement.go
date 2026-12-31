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
	s := spelling.Normalize(t)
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
	x, y, key := canonical(a.En), canonical(b.En), canonical(w.Text)
	compact := func(t string) string { return strings.Join(strings.Fields(t), "") }
	if x == y && compact(x) == canonical(compact(p.letters)) && x != "" && (x == key || compact(x) != compact(key)) {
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
		case strings.TrimSpace(a.Zh) == "":
			v.Meaning = "blank"
		case p.meaning == "right":
			v.Meaning = "correct"
		case p.meaning == "wrong":
			v.Meaning = "wrong"
		}
	}
	return v
}
func (r *PhotoReader) verify(ctx context.Context, reserve Reserve, im image.Image, pairs []pair, words []api.DictationItem) error {
	group, c := errgroup.WithContext(ctx)
	group.SetLimit(4)
	var ids []int
	var meanings []map[string]any
	for i, p := range pairs {
		if p.unsafe {
			continue
		}
		if p.box.valid() {
			ids = append(ids, i)
		}
		if strings.TrimSpace(p.a.Zh) != "" && strings.TrimSpace(p.a.Zh) == strings.TrimSpace(p.b.Zh) {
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
	pages := make([][2]sheet, len(photos))
	angles := make([]int, len(photos))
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
		pages[page], angles[page] = sheets, angle
	}
	matchUnnumbered(pages, words)
	for page, sheets := range pages {
		angle := angles[page]
		im, err := jpeg.Decode(bytes.NewReader(photos[page]))
		if err != nil {
			return nil, badAnswer
		}
		if angle != 0 {
			im = upright(im, angle)
		}
		pairs := pairSheets(sheets, len(words))
		if e := r.verify(ctx, reserve, im, pairs, words); e != nil {
			return nil, e
		}
		for i, p := range pairs {
			// A contradictory meaning invalidates the inferred question and both boxes.
			if p.a.inferred && p.meaning == "wrong" {
				continue
			}
			if p.a.N == 0 && p.b.N == 0 {
				continue
			}

			if seen[i] {
				marks[i].Box = nil
				marks[i].Reading.Sub = nil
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
			verdict := judge(p, words[i])
			box := p.box
			if verdict.Spelling == "blank" {
				box = emptyAnswer(pairs, i, sheets)
			}
			marks[i] = Mark{verdict, box.restore(page, angle), api.PaperReading{English: &english, Pos: &h.Pos, Chinese: &h.Zh, Sub: midpoint(p.a.SubBox, p.b.SubBox).restore(page, angle)}}
		}
	}
	return marks, nil
}

func pairSheets(sheets [2]sheet, count int) []pair {
	pairs := make([]pair, count)
	unknown := false
	for j, s := range sheets {
		if s.Rotation != 0 {
			unknown = true
		}
		for _, h := range s.Items {
			if h.N == 0 {
				continue
			}
			if h.N < 1 || h.N > count {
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
		p.unsafe = p.unsafe || unknown || p.a.N == 0 || p.b.N == 0 || (!p.box.valid() && (p.a.En != "" || p.b.En != ""))
		if p.unsafe {
			p.box = nil
			continue
		}
		for j := 0; j < i; j++ {
			if overlap(p.box, pairs[j].box) {
				p.unsafe = true
				pairs[j].unsafe = true
			}
		}
	}
	for i := range pairs {
		if pairs[i].unsafe {
			pairs[i].box = nil
			pairs[i].a.SubBox = nil
			pairs[i].b.SubBox = nil
		}
	}
	return pairs
}

// Empty answer areas are display hints only. Never use them as handwriting
// evidence or extrapolate from adjacent rows, even on a numbered sheet.
func emptyAnswer(pairs []pair, i int, sheets [2]sheet) rect {
	p := pairs[i]
	a, b := p.a, p.b
	if p.unsafe || a.inferred || b.inferred || a.N != i+1 || b.N != i+1 || a.En != "" || b.En != "" ||
		!a.EmptyBox.valid() || !b.EmptyBox.valid() {
		return nil
	}
	box := midpoint(a.EmptyBox, b.EmptyBox)
	if !box.valid() {
		return nil
	}
	// Pairing drops unknown numbers and suppresses unsafe boxes. The ink is
	// still there, so check both original detections, even for a tiny overlap.
	intersects := func(r rect) bool {
		return len(r) == 4 && min(box[2], r[2]) > max(box[0], r[0]) && min(box[3], r[3]) > max(box[1], r[1])
	}
	for _, sheet := range sheets {
		for _, h := range sheet.Items {
			if intersects(h.EnBox) || intersects(h.SubBox) || (h.N != i+1 && intersects(h.EmptyBox)) {
				return nil
			}
		}
	}
	for _, q := range pairs {
		if intersects(q.box) {
			return nil
		}
	}
	return box
}
