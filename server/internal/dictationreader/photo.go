package dictationreader

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
	"golang.org/x/image/draw"
	"golang.org/x/sync/errgroup"
)

// Amounts are millionths of a yuan. Reserve before every call, including
// retries. Unknown usage (timeout or process failure) keeps the reservation.
type Reserve func(context.Context, int64) (func(int64), error)
type PhotoReader struct {
	Models        [3]string
	key, endpoint string
	client        *http.Client
}

func NewPhotoReader(base, key string, models [3]string) (*PhotoReader, error) {
	u, e := url.Parse(base)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Host != "dashscope.aliyuncs.com" || u.RawQuery != "" || key == "" || models[0] == models[1] {
		return nil, errors.New("invalid photo reader settings")
	}
	for _, m := range models {
		if !strings.HasPrefix(m, "qwen") {
			return nil, errors.New("missing Qwen reader")
		}
	}
	return &PhotoReader{models, key, strings.TrimSuffix(base, "/") + "/chat/completions", &http.Client{Timeout: 60 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}, nil
}

var badAnswer = errors.New("photo reader unavailable")

func (r *PhotoReader) ask(ctx context.Context, reserve Reserve, model, prompt string, images [][]byte, limit int, dst any) error {
	parts := []any{}
	for i, jpg := range images {
		if limit == 512 {
			parts = append(parts, map[string]string{"type": "text", "text": fmt.Sprintf("图%d：", i+1)})
		}
		parts = append(parts, map[string]any{"type": "image_url", "image_url": map[string]string{"url": "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(jpg)}})
	}
	parts = append(parts, map[string]string{"type": "text", "text": prompt})
	data, _ := json.Marshal(map[string]any{"model": model, "messages": []any{map[string]any{"role": "user", "content": parts}}, "temperature": 0, "enable_thinking": false, "max_tokens": limit})
	req, err := http.NewRequestWithContext(ctx, "POST", r.endpoint, bytes.NewReader(data))
	if err != nil {
		return badAnswer
	}
	req.Header.Set("Authorization", "Bearer "+r.key)
	req.Header.Set("Content-Type", "application/json")
	// Deci-micro-yuan per token. Unknown models use the conservative tier.
	in, out := int64(100), int64(600)
	switch model {
	case "qwen3.6-plus":
		in, out = 20, 120
	case "qwen4-35b-a3b":
		in, out = 4, 24
	case "qwen3.5-flash":
		in, out = 2, 20
	}
	cost := func(i, o int) int64 { return (int64(i)*in + int64(o)*out + 9) / 10 }
	settle, err := reserve(ctx, cost(len(prompt)+4096*len(images)+512, limit))
	if err != nil {
		return err
	}
	res, err := r.client.Do(req)
	if err != nil {
		return badAnswer
	}
	defer res.Body.Close()
	var body struct {
		Choices []struct {
			Message struct{ Content string }
			Finish  string `json:"finish_reason"`
		}
		Usage Usage
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body) != nil {
		return badAnswer
	}
	if body.Usage.Input > 0 && body.Usage.Output >= 0 {
		settle(cost(body.Usage.Input, body.Usage.Output))
	}
	if len(body.Choices) != 1 || body.Choices[0].Finish != "stop" {
		return badAnswer
	}
	raw := strings.TrimSpace(body.Choices[0].Message.Content)
	raw = strings.TrimSuffix(strings.TrimPrefix(raw, "```json"), "```")
	if json.Unmarshal([]byte(raw), dst) != nil {
		return badAnswer
	}
	return nil
}

type rect []int

func (b rect) valid() bool {
	return len(b) == 4 && b[0] >= 0 && b[1] >= 0 && b[2] <= 1000 && b[3] <= 1000 && b[2]-b[0] >= 8 && b[3]-b[1] >= 12
}
func (b rect) restore(page, angle int) *api.PaperBox {
	if !b.valid() {
		return nil
	}
	for ; angle > 0; angle -= 90 {
		b = rect{1000 - b[3], b[0], 1000 - b[1], b[2]}
	}
	return &api.PaperBox{Page: page, X: b[0], Y: b[1], Width: b[2] - b[0], Height: b[3] - b[1]}
}
func midpoint(a, b rect) rect {
	if !a.valid() {
		return b
	}
	if !b.valid() {
		return a
	}
	if min(a[2], b[2]) <= max(a[0], b[0]) || min(a[3], b[3]) <= max(a[1], b[1]) {
		return nil
	}
	c := make(rect, 4)
	for i := range c {
		c[i] = (a[i] + b[i]) / 2
	}
	return c
}
func overlap(a, b rect) bool {
	if !a.valid() || !b.valid() {
		return false
	}
	area := func(b rect) int { return (b[2] - b[0]) * (b[3] - b[1]) }
	inter := max(0, min(a[2], b[2])-max(a[0], b[0])) * max(0, min(a[3], b[3])-max(a[1], b[1]))
	return 10*inter > 7*(area(a)+area(b)-inter)
}
func jpegBytes(im image.Image, q int) []byte {
	var b bytes.Buffer
	_ = jpeg.Encode(&b, im, &jpeg.Options{Quality: q})
	return b.Bytes()
}
func crop(im image.Image, b rect) []byte {
	w, h := im.Bounds().Dx(), im.Bounds().Dy()
	src := image.Rect((b[0]*w+500)/1000-12, (b[1]*h+500)/1000-12, (b[2]*w+500)/1000+12, (b[3]*h+500)/1000+12).Intersect(im.Bounds())
	width := min(640, max(120, (5*src.Dx()+1)/2))
	height := min(320, max(60, (src.Dy()*width+src.Dx()/2)/src.Dx()))
	dst := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.CatmullRom.Scale(dst, dst.Bounds(), im, src, draw.Src, nil)
	return jpegBytes(dst, 92)
}
func upright(im image.Image, angle int) image.Image {
	for ; angle > 0; angle -= 90 {
		w, h := im.Bounds().Dx(), im.Bounds().Dy()
		dst := image.NewRGBA(image.Rect(0, 0, h, w))
		for y := range h {
			for x := range w {
				dst.Set(y, w-x-1, im.At(x, y))
			}
		}
		im = dst
	}
	return im
}

type handwriting struct {
	inferred    bool // assigned by spelling, not written on the sheet
	N           int
	En, Pos, Zh string
	Crossed     bool `json:"crossed_out"`
	Unclear     bool
	EnBox       rect `json:"en_box"`
	EmptyBox    rect `json:"empty_box"`
	SubBox      rect `json:"sub_box"`
}
type sheet struct {
	Rotation int `json:"rotate_cw"`
	Items    []handwriting
}
type Mark struct {
	Verdict api.DictationVerdict
	Box     *api.PaperBox
	Reading api.PaperReading
}
type pair struct {
	a, b    handwriting
	box     rect
	unsafe  bool
	letters string
	meaning string
}

func (r *PhotoReader) locate(ctx context.Context, reserve Reserve, im image.Image) ([2]sheet, error) {
	var pages [2]sheet
	jpg := jpegBytes(im, 88)
	group, c := errgroup.WithContext(ctx)
	for i := range pages {
		group.Go(func() error {
			if e := r.ask(c, reserve, r.Models[i], locatePrompt, [][]byte{jpg}, 4096, &pages[i]); e != nil {
				return e
			}
			if len(pages[i].Items) > 100 || pages[i].Items == nil {
				return badAnswer
			}
			return nil
		})
	}
	err := group.Wait()
	return pages, err
}
