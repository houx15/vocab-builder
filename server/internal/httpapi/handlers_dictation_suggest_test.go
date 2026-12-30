package httpapi

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
)

type fakeReader map[string][]dictationreader.Line

func (r fakeReader) Read(_ context.Context, photo []byte) ([]dictationreader.Line, dictationreader.Usage, error) {
	lines, ok := r[string(photo)]
	if !ok {
		return nil, dictationreader.Usage{}, errors.New("sensitive response")
	}
	return lines, dictationreader.Usage{}, nil
}

func TestDictationReaderOptIn(t *testing.T) {
	t.Setenv("DICTATION_TRANSFER_ALLOWED", "true")
	for _, tc := range []struct {
		model, key string
		enabled    bool
	}{
		{"", "fake", false}, {"qwen-test", "", false}, {"qwen-test", "  ", false}, {"other", "fake", false}, {"qwen-test", "fake", true},
	} {
		t.Setenv("DICTATION_READER_A", tc.model)
		t.Setenv("DASHSCOPE_API_KEY", tc.key)
		if (configuredReader() != nil) != tc.enabled {
			t.Fatal("unexpected reader configuration")
		}
	}
}

func TestDictationSuggestions(t *testing.T) {
	words := []api.DictationItem{
		{Text: "o'clock", Zh: "点钟", Pos: "n."}, {Text: "sheep", Zh: "绵羊", Pos: "n."},
		{Text: "blue"}, {Text: "red"}, {Text: "tea"}, {Text: "a"}, {Text: "bee"},
	}
	r := fakeReader{
		"p1": {
			{N: 2, EN: "sheap", ZH: "羊", POS: "n"},
			{N: 1, EN: "O’Clock.", ZH: "点钟", POS: "n."},
			{N: 3, EN: "blue"}, {N: 4, EN: "red", Unclear: true},
		},
		"p2": {
			{N: 3, EN: "blue"}, {N: 3, EN: "blew"}, {N: 5}, {N: 7, EN: "be"},
		},
	}
	result, err := suggestMarks(t.Context(), r, [][]byte{[]byte("p1"), []byte("p2")}, words)
	if err != nil || len(result.Items) != len(words) {
		t.Fatal(result, err)
	}
	d := result.Items
	if d[0].En != "O’Clock." || *d[0].Spelling != "correct" || *d[0].Meaning != "correct" || *d[0].WordClass != "correct" {
		t.Errorf("exact matches: %+v", d[0])
	}
	if d[1].En != "sheap" || *d[1].Spelling != "wrong" || d[1].Meaning != nil || d[1].WordClass != nil {
		t.Errorf("nonmatching answers: %+v", d[1])
	}
	for _, i := range []int{2, 3, 5} {
		if !d[i].Unclear || d[i].Spelling != nil || d[i].Meaning != nil || d[i].WordClass != nil {
			t.Errorf("ambiguous line %d received marks: %+v", i+1, d[i])
		}
	}
	if *d[4].Spelling != "blank" || d[4].Meaning != nil || d[4].WordClass != nil || *d[6].Spelling != "wrong" {
		t.Fatal("blank, homophone or empty key mismatch")
	}
	incomplete, err := suggestMarks(t.Context(), r, [][]byte{[]byte("p1"), []byte("failed")}, words)
	if err == nil || strings.Contains(err.Error(), "sensitive") || len(incomplete.Items) != 0 {
		t.Fatal("partial or sensitive response exposed")
	}
}

func TestAutomaticConsentAndDisagreement(t *testing.T) {
	t.Setenv("DASHSCOPE_API_KEY", "fake")
	t.Setenv("DICTATION_READER_A", "qwen-a")
	t.Setenv("DICTATION_READER_B", "qwen-b")
	t.Setenv("DICTATION_AUTO_MARK", "true")
	t.Setenv("DICTATION_TRANSFER_ALLOWED", "")
	if automaticReader() != nil {
		t.Fatal("no transfer permission")
	}
	t.Setenv("DICTATION_TRANSFER_ALLOWED", "true")
	if automaticReader() == nil {
		t.Fatal("missing paired reader")
	}
	t.Setenv("DICTATION_READER_B", "qwen-a")
	if automaticReader() != nil {
		t.Fatal("same model is not a second opinion")
	}
	a := fakeReader{"p": {{N: 1, EN: "one"}, {N: 2, EN: "two"}, {N: 3, EN: "three"}, {N: 4}}}
	b := fakeReader{"p": {{N: 1, EN: "One"}, {N: 2, EN: "twa"}, {N: 3, EN: "three", Unclear: true}}}
	got, _, err := (pairedReader{a, b}).Read(t.Context(), []byte("p"))
	if err != nil || len(got) != 4 {
		t.Fatal(err)
	}
	for _, line := range got {
		if (line.N == 1) == line.Unclear {
			t.Fatal(line)
		}
	}
	blank := []dictationreader.Line{{N: 1}}
	if !agreedLines(blank, blank)[0].Unclear {
		t.Fatal("empty image was counted wrong")
	}
}

func TestMarkReadablePageEvenIfAnotherFails(t *testing.T) {
	r := fakeReader{"ok": {{N: 1, EN: "sample"}}}
	draft, err := readPages(t.Context(), r, [][]byte{[]byte("failed"), []byte("ok")}, []api.DictationItem{{Text: "sample"}, {Text: "example"}}, true)
	if err != nil || draft.Items[0].Spelling == nil || *draft.Items[0].Spelling != "correct" || !draft.Items[1].Unclear {
		t.Fatal(err, draft)
	}
}

// Only tests can inject a stand-in. Production always goes through both gates.
func (s *Server) SetPaperReader(r pageReader) { s.reader = r }

func TestSheetLocations(t *testing.T) {
	a := []dictationreader.Line{{N: 1, EN: "one", Box: []int{31, 65, 337, 343}}, {N: 2, EN: "two", Box: []int{344, 65, 652, 343}}}
	b := []dictationreader.Line{{N: 1, EN: "other"}, {N: 2, EN: "two"}}
	for _, l := range agreedLines(b, a) {
		if len(l.Box) != 4 || l.Box[2] > 310 || l.Unclear != (l.N == 1) {
			t.Fatal(l)
		}
	}
	for _, bad := range [][]int{{340, 30, 1010, 350}, {100, 80, 400, 340}, {10, 50, 30, 300}, nil} {
		a[1].Box = bad
		for _, l := range agreedLines(a, b) {
			if l.Box != nil {
				t.Fatal("untrusted placement", l)
			}
		}
	}
}

func (s *Server) SetPhotoGrader(g photoGrader)          { s.grader = g }
func (s *Server) ProcessPhoto(ctx context.Context) bool { return s.nextPaper(ctx) }
