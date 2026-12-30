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
	if number([]handwriting{{EnBox: rect{10, 10, 50, 50}}, {EnBox: rect{500, 10, 540, 50}}}, 0) {
		t.Fatal("columns ambiguous")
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
