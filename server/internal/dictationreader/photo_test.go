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
	t.Run("duplicate does not poison neighbour", func(t *testing.T) {
		p := pairSheets([2]sheet{{Items: []handwriting{line(1, 50, 100), line(2, 400, 100), line(1, 750, 100)}}, {Items: []handwriting{line(1, 50, 100), line(2, 400, 100), line(3, 750, 100)}}}, 3)
		if p[0].box != nil || !p[0].unsafe || p[1].unsafe || p[1].box[0] != 400 || p[2].box != nil {
			t.Fatal(p)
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

func TestUnnumberedContent(t *testing.T) {
	for _, tc := range []struct {
		target, written string
		want            int
	}{
		{"mother", "mothen", 1}, {"cousin", "cosen", 1}, {"mother", "father", 0}, {"year", "ear", 0}, {"mum", "mom", 0}, {"far", "car", 0}, {"hat", "helmet", 0},
	} {
		item := handwriting{En: tc.written, EnBox: rect{50, 100, 160, 170}}
		pages := [][2]sheet{{{Items: []handwriting{item}}, {Items: []handwriting{item}}}}
		matchUnnumbered(pages, []api.DictationItem{{Text: tc.target}})
		if pages[0][0].Items[0].N != tc.want {
			t.Errorf("%s %s: %v", tc.target, tc.written, pages)
		}
	}
}
func TestUnnumberedWholeSubmission(t *testing.T) {
	words := []api.DictationItem{{Text: "year"}, {Text: "ear"}, {Text: "blue"}, {Text: "green"}, {Text: "pink"}}
	pages := make([][2]sheet, 2)
	for j := 0; j < 2; j++ {
		pages[0][j].Items = []handwriting{{En: "ear", EnBox: rect{400, 10, 480, 42}}, {En: "blue", EnBox: rect{100, 10, 180, 42}}, {En: "green", EnBox: rect{100, 110, 180, 142}}}
		pages[1][j].Items = []handwriting{{En: "blue", EnBox: rect{100, 10, 180, 42}}, {N: 4, En: "green"}, {En: "pink", EnBox: rect{400, 10, 480, 42}}}
	}
	matchUnnumbered(pages, words)
	for i, want := range []int{2, 0, 0, 0, 4, 5} {
		if pages[i/3][0].Items[i%3].N != want {
			t.Fatal(pages)
		}
	}
}

func TestSkippedUnnumberedAcrossPages(t *testing.T) {
	pages := make([][2]sheet, 2)
	var words []api.DictationItem
	for i, k := range []string{"red", "orange", "yellow", "green", "blue", "violet", "pink", "black", "white", "gray"} {
		words = append(words, api.DictationItem{Text: k})
		if i == 2 {
			continue
		}
		for j := range 2 {
			page := &pages[i/5][j]
			page.Items = append(page.Items, handwriting{En: k, EnBox: rect{50, 80 * i, 130, 80*i + 50}})
		}
	}
	matchUnnumbered(pages, words)
	for i, w := range words {
		p := pairSheets(pages[i/5], len(words))[i]
		if i == 2 {
			if !p.unsafe || p.box != nil {
				t.Fatal("unwritten")
			}
			continue
		}
		if p.unsafe || p.a.En != w.Text {
			t.Fatal(i, p)
		}
	}
}

func TestCompetingUnnumberedSpelling(t *testing.T) {
	for _, tc := range []struct{ first, second, misspelt string }{
		{"horse", "house", "hause"}, {"big", "pig", "peg"}, {"aunt", "ant", "amt"},
	} {
		words := []api.DictationItem{{Text: tc.first}, {Text: tc.second}}
		for _, other := range []string{tc.misspelt, tc.first} {
			pages := make([][2]sheet, 2)
			for j := range 2 {
				pages[0][j].Items = []handwriting{{En: tc.second, EnBox: rect{40, 40, 160, 95}}}
				pages[1][j].Items = []handwriting{{En: other, EnBox: rect{40, 40, 160, 95}}}
			}
			matchUnnumbered(pages, words)
			if got := pages[0][0].Items[0].N; (got == 2) != (other == tc.first) {
				t.Errorf("%s next to %s: got %d", tc.second, other, got)
			}
		}
	}
}
func TestSpacedVariantLetters(t *testing.T) {
	for word, letters := range map[string]string{"mum": "m u m", "colour": "c o l o u r"} {
		h := handwriting{N: 1, En: word}
		if judge(pair{a: h, b: h, letters: letters}, api.DictationItem{Text: word}).Spelling != "correct" {
			t.Error(word)
		}
	}
}
func TestContradictoryMeaningNeedsExplicitNumber(t *testing.T) {
	for _, number := range []int{0, 2} {
		r, err := NewPhotoReader("https://dashscope.aliyuncs.com/compatible-mode/v1", "fake", [3]string{"qwen-a", "qwen-b", "qwen-c"})
		if err != nil {
			t.Fatal(err)
		}
		ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			var b struct {
				Model    string
				Messages []struct{ Content []struct{ Text string } }
			}
			if err := json.NewDecoder(req.Body).Decode(&b); err != nil {
				t.Error(err)
				return
			}
			parts := b.Messages[0].Content
			result, _ := json.Marshal(sheet{Items: []handwriting{{N: number, En: "ant", Zh: "阿姨", EnBox: rect{100, 100, 200, 140}, SubBox: rect{100, 150, 200, 190}}}})
			if parts[len(parts)-1].Text == lettersPrompt {
				result = []byte(`[{"i":1,"letters":"a n t"}]`)
			}
			if b.Model == "qwen-c" {
				result = []byte(`[{"n":2,"verdict":"wrong"}]`)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"finish_reason": "stop", "message": map[string]any{"content": string(result)}}}})
		}))
		r.endpoint = ts.URL
		photo := jpegBytes(image.NewGray(image.Rect(0, 0, 360, 360)), 88)
		marks, err := r.Grade(t.Context(), func(context.Context, int64) (func(int64), error) { return func(int64) {}, nil }, [][]byte{photo}, []api.DictationItem{{Text: "aunt", Zh: "阿姨"}, {Text: "ant", Zh: "蚂蚁"}})
		ts.Close()
		if err != nil {
			t.Fatal(err)
		}
		m := marks[1]
		if number == 0 && (m.Verdict != uncertain() || m.Box != nil || m.Reading.Sub != nil) {
			t.Error("guessed despite meaning", m)
		}
		if number == 2 && (m.Verdict.Spelling != "correct" || m.Verdict.Meaning != "wrong" || m.Box == nil) {
			t.Error("explicit number lost", m)
		}
	}
}

func TestEmptyAnswerRequiresVisibleNumberAndAgreement(t *testing.T) {
	row := handwriting{N: 1, EmptyBox: rect{60, 100, 215, 148}}
	if !emptyAnswer([]pair{{a: row, b: row}}, 0, [2]sheet{}).valid() {
		t.Fatal("lost empty slot")
	}
	for _, other := range []handwriting{{N: 1}, {N: 1, EmptyBox: rect{70, 200, 210, 240}}, {N: 1, inferred: true, EmptyBox: row.EmptyBox}, {EmptyBox: row.EmptyBox}} {
		if emptyAnswer([]pair{{a: row, b: other}}, 0, [2]sheet{}) != nil {
			t.Fatal("guessed position")
		}
	}
	if emptyAnswer([]pair{{a: row, b: row}, {box: row.EmptyBox}}, 0, [2]sheet{}) != nil {
		t.Fatal("covered another answer")
	}
}

func TestBlankKeepsClearOfAllInk(t *testing.T) {
	for _, tc := range []struct {
		name       string
		blank, sub rect
		other      handwriting
		free       bool
	}{
		{"clear", rect{60, 100, 215, 148}, nil, handwriting{N: 2, EnBox: rect{60, 220, 180, 265}}, true},
		{"covered", rect{60, 100, 300, 150}, nil, handwriting{N: 2, EnBox: rect{200, 100, 290, 150}}, false},
		{"meaning", rect{60, 100, 200, 150}, rect{60, 120, 200, 175}, handwriting{}, false},
		{"unsafe", rect{60, 100, 215, 148}, nil, handwriting{N: 2, EnBox: rect{60, 100, 215, 148}}, false},
		{"unmatched", rect{60, 100, 215, 148}, nil, handwriting{EnBox: rect{214, 147, 290, 200}}, false},
	} {
		row := handwriting{N: 1, EmptyBox: tc.blank, SubBox: tc.sub}
		sheets := [2]sheet{{Items: []handwriting{row, tc.other}}, {Items: []handwriting{row}}}
		if tc.name == "clear" || tc.name == "covered" {
			sheets[1].Items = append(sheets[1].Items, tc.other)
		}
		if got := emptyAnswer(pairSheets(sheets, 2), 0, sheets); got.valid() != tc.free {
			t.Errorf("%s: %v", tc.name, got)
		}
	}
}
