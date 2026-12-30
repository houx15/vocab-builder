package dictationreader

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/houx15/vocab-builder/server/internal/api"
)

func TestPhotoBlindReadAndCrop(t *testing.T) {
	const target = "private-keyword"
	r, err := NewPhotoReader("https://dashscope.aliyuncs.com/compatible-mode/v1", "fake", [3]string{"qwen-a", "qwen-b", "qwen-c"})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		var b struct {
			Model    string
			Messages []struct {
				Content []struct {
					Text  string
					Image struct{ URL string } `json:"image_url"`
				}
			}
		}
		if err := json.NewDecoder(req.Body).Decode(&b); err != nil {
			t.Error(err)
			return
		}
		parts := b.Messages[0].Content
		text := parts[len(parts)-1].Text
		if strings.Contains(text, target) != (b.Model == "qwen-c") {
			t.Error("answer leak")
		}
		for _, part := range parts[:len(parts)-1] {
			data, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(part.Image.URL, "data:image/jpeg;base64,"))
			if strings.Contains(string(data), "secret") {
				t.Error("metadata leak")
			}
		}
		result := `{"rotate_cw":0,"items":[{"n":1,"en":"mistake","pos":"n.","zh":"例","en_box":[200,20,244,50],"sub_box":[200,51,250,85]}]}`
		if text == lettersPrompt {
			result = `[{"i":1,"letters":"m i s t a k e"}]`
		}
		if b.Model == "qwen-c" {
			result = `[{"n":1,"verdict":"right"}]`
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"finish_reason": "stop", "message": map[string]any{"content": result}}}})
	}))
	defer ts.Close()
	r.endpoint = ts.URL
	photo := append(jpegBytes(image.NewGray(image.Rect(0, 0, 360, 360)), 88), []byte("secret")...)
	marks, err := r.Grade(t.Context(), func(context.Context, int64) (func(int64), error) { return func(int64) {}, nil }, [][]byte{photo}, []api.DictationItem{{Text: target, Pos: "n", Zh: "示例"}})
	if err != nil || marks[0].Box.Width != 44 || marks[0].Verdict.Spelling != "wrong" || marks[0].Verdict.Meaning != "correct" || marks[0].Verdict.Pos != "correct" {
		t.Fatal(err, marks)
	}
}
func TestPhotoAmbiguity(t *testing.T) {
	if b := (rect{10, 20, 30, 50}).restore(0, 90); b.X != 950 || b.Y != 10 || b.Width != 30 || b.Height != 20 {
		t.Fatal(b)
	}
	if !number([]handwriting{{EnBox: rect{10, 10, 50, 50}}, {EnBox: rect{500, 10, 540, 50}}}, 0) {
		t.Fatal("aligned columns")
	}
	a := handwriting{N: 1, En: "blue"}
	p := pair{a: a, b: a, letters: "b l u r"}
	if judge(p, api.DictationItem{Text: "blue"}).Spelling != "unclear" {
		t.Fatal("conflicting crop")
	}
	p.a.Crossed = true
	p.letters = "blue"
	if judge(p, api.DictationItem{Text: "blue"}).Spelling != "unclear" {
		t.Fatal("crossed out")
	}
}

func TestPhotoAlignment(t *testing.T) {
	line := func(n, x, y int) handwriting {
		return handwriting{N: n, En: "sample", EnBox: rect{x, y, x + 80, y + 40}}
	}
	t.Run("same unnumbered omission by both readers", func(t *testing.T) {
		page := sheet{Items: []handwriting{line(0, 100, 100), line(0, 100, 300)}}
		if !incompleteOrder([2]sheet{page, page}, 3) || incompleteOrder([2]sheet{page, page}, 2) {
			t.Fatal("missing line cannot be placed")
		}
	})
	t.Run("jitter within a row", func(t *testing.T) {
		p := pairSheets([2]sheet{{Items: []handwriting{line(0, 70, 100), line(0, 520, 101)}}, {Items: []handwriting{line(0, 520, 100), line(0, 70, 102)}}}, 0, 2)
		if !p[0].box.valid() || !p[1].box.valid() || p[0].box[0] != 70 || p[1].box[0] != 520 {
			t.Fatal(p)
		}
	})
	t.Run("duplicate does not poison neighbour", func(t *testing.T) {
		p := pairSheets([2]sheet{{Items: []handwriting{line(1, 50, 100), line(2, 400, 100), line(1, 750, 100)}}, {Items: []handwriting{line(1, 50, 100), line(2, 400, 100), line(3, 750, 100)}}}, 0, 3)
		if p[0].box != nil || !p[0].unsafe || p[1].unsafe || p[1].box[0] != 400 || p[2].box != nil {
			t.Fatal(p)
		}
	})
	t.Run("skipped line has no crop", func(t *testing.T) {
		p := pairSheets([2]sheet{{Items: []handwriting{line(0, 100, 100), line(0, 100, 300), line(0, 100, 400)}}, {Items: []handwriting{line(0, 100, 100), line(0, 100, 200), line(0, 100, 300), line(0, 100, 400)}}}, 0, 4)
		if p[0].unsafe {
			t.Fatal(p)
		}
		for _, q := range p[1:] {
			if !q.unsafe || q.box != nil {
				t.Fatal(q)
			}
		}
	})
}
func TestPhraseSpaceNeedsTeacher(t *testing.T) {
	a := handwriting{N: 1, En: "icecream"}
	p := pair{a: a, b: a, letters: "i c e c r e a m"}
	if judge(p, api.DictationItem{Text: "ice cream"}).Spelling != "unclear" {
		t.Fatal("missing word boundary")
	}
	p.a.En = "ice cream"
	p.b.En = p.a.En
	if judge(p, api.DictationItem{Text: "ice cream"}).Spelling != "correct" {
		t.Fatal("intact boundary")
	}
}
