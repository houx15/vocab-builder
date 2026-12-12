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
			{N: 3, EN: "blue"}, {N: 3, EN: "blew"}, {N: 5}, {N: 7, EN: "be"}, {N: 8, EN: "unexpected"},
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
