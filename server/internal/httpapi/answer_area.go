package httpapi

import (
	"bytes"
	"image"
	"image/jpeg"
	"math"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// Sending is much stricter than local display: a single upright new print,
// four fiducials (only TL hollow), a full set of rows and three columns.
// The server never trusts a browser-supplied crop, photo flag or coordinates.
type answerCrop struct {
	jpeg []byte
	rect image.Rectangle
	w, h int
}

func (c *answerCrop) restoreCoordinates(items []api.DictationSuggestion) {
	for i := range items {
		b := items[i].Box
		if b == nil {
			continue
		}
		b.X = (1000*c.rect.Min.X + b.X*c.rect.Dx()) / c.w
		b.Y = (1000*c.rect.Min.Y + b.Y*c.rect.Dy()) / c.h
		b.Width = b.Width * c.rect.Dx() / c.w
		b.Height = b.Height * c.rect.Dy() / c.h
	}
}

func answerArea(pages [][]byte, count int) *answerCrop {
	if len(pages) != 1 || count < 3 {
		return nil
	}
	im, err := jpeg.Decode(bytes.NewReader(pages[0]))
	if err != nil {
		return nil
	}
	w, h := im.Bounds().Dx(), im.Bounds().Dy()
	if w < 380 || h < 120 {
		return nil
	}
	dark := func(x, y int) bool {
		if x < 0 || y < 0 || x >= w || y >= h {
			return false
		}
		_, g, _, _ := im.At(x, y).RGBA()
		return g < 140*257
	}
	// Require long continuous rules. Dashed guides, writing and a notebook's
	// narrow lines cannot supply a complete printed frame.
	type line struct{ y, left, right int }
	var borders []line
	for y := 0; y < h; y++ {
		left, right, ink := w, 0, 0
		for x := 0; x < w; x++ {
			if dark(x, y) {
				left = min(left, x)
				right = x
				ink++
			}
		}
		if len(borders) > 0 && ink < (borders[0].right-borders[0].left)*9/10 {
			continue
		}
		if ink < w*6/10 || ink*10 < (right-left)*9 {
			continue
		}
		if len(borders) == 0 || y-borders[len(borders)-1].y > max(3, w/160) {
			borders = append(borders, line{y, left, right})
		}
	}
	rows := (count + 2) / 3
	partial := count%3 != 0
	expected := rows + 1
	if partial {
		expected--
	}
	if len(borders) != expected || expected < 2 {
		return nil
	}
	t := borders[0]
	width := t.right - t.left
	step := float64(borders[expected-1].y-t.y) / float64(expected-1)
	if step < float64(width)*.085 || step > float64(width)*.19 {
		return nil
	}
	bottom := t.y + int(math.Round(float64(rows)*step))
	margin := float64(width) * 14 / 716
	for i, l := range borders {
		if math.Abs(float64(l.y-t.y)-step*float64(i)) > margin*.3 || math.Abs(float64(l.left-t.left)) > margin*.3 || math.Abs(float64(l.right-t.right)) > margin*.3 {
			return nil
		}
	}
	if partial {
		// Require the final short rule under the last used cell as well.
		end := t.left + width*(count%3)/3
		hits := 0
		for x := t.left; x < end; x++ {
			for dy := -2; dy <= 2; dy++ {
				if dark(x, bottom+dy) {
					hits++
					break
				}
			}
		}
		if hits < (end-t.left)*9/10 {
			return nil
		}
	}
	for j := 0; j < 4; j++ {
		x, y := float64(t.left)-margin, float64(t.y)-margin
		if j%2 == 1 {
			x = float64(t.right) + margin
		}
		if j >= 2 {
			y = float64(bottom) + margin
		}
		offset := .26
		if j == 0 {
			offset = .41
		}
		for _, dx := range []float64{-offset, 0, offset} {
			for _, dy := range []float64{-offset, 0, offset} {
				expectedInk := j != 0 || dx != 0 || dy != 0
				if dark(int(math.Round(x+dx*margin)), int(math.Round(y+dy*margin))) != expectedInk {
					return nil
				}
			}
		}
	}
	for col := 0; col <= 3; col++ {
		x := t.left + width*col/3
		n := 0
		for y := t.y; y < bottom; y++ {
			for off := -max(2, width/300); off <= max(2, width/300); off++ {
				if dark(x+off, y) {
					n++
					break
				}
			}
		}
		required := bottom - t.y
		if partial && col > count%3 {
			required -= int(step)
		}
		if n < required*9/10 {
			return nil
		}
	}
	rect := image.Rect(t.left, t.y, t.right+1, bottom+1)
	if !rect.In(im.Bounds()) {
		return nil
	}
	crop := image.NewRGBA(image.Rect(0, 0, rect.Dx(), rect.Dy()))
	for y := 0; y < rect.Dy(); y++ {
		for x := 0; x < rect.Dx(); x++ {
			if partial && float64(y) >= step*float64(rows-1) && x >= width*(count%3)/3 {
				crop.Set(x, y, image.White)
				continue
			}
			crop.Set(x, y, im.At(x+t.left, y+t.y))
		}
	}
	var buf bytes.Buffer
	if jpeg.Encode(&buf, crop, &jpeg.Options{Quality: 92}) != nil {
		return nil
	}
	return &answerCrop{buf.Bytes(), rect, w, h}
}
