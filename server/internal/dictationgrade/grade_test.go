package dictationgrade

import (
	"testing"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
)

func TestSpellingDraft(t *testing.T) {
	for _, tc := range []struct{ target, en, want string }{
		{"sheep", "sheap", "wrong"}, {"sheep", "ＳＨＥＥＰ.", "correct"},
		{"red panda", "redpanda", "wrong"}, {"red panda", "red  panda", "correct"},
		{"o'clock", "oclock", "wrong"}, {"o'clock", "O’CLOCK", "correct"},
		{"colour", "color", "correct"}, {"mum", "Mom", "correct"},
		{"mum", "moon", "wrong"}, {"sea", "see", "wrong"},
		{"ship", "  ", "blank"}, {"apple", "applle", "wrong"},
	} {
		s := Suggest([]api.DictationItem{{Text: tc.target}}, []dictationreader.Line{{N: 1, EN: tc.en}}).Items[0]
		if s.Spelling == nil || string(*s.Spelling) != tc.want {
			t.Errorf("%q for %q: expected %s, got %+v", tc.en, tc.target, tc.want, s)
		}
	}
}

func TestMisalignedSheet(t *testing.T) {
	words := []api.DictationItem{{Text: "sheep", Zh: "羊", Pos: "n."}, {Text: "ship"}}
	first := []dictationreader.Line{{N: 1, EN: "sheep", ZH: "羊", POS: "n."}}
	for _, n := range []int{0, 3} {
		second := []dictationreader.Line{{N: 2, EN: "ship"}, {N: n, EN: "extra"}}
		for _, item := range Suggest(words, first, second).Items {
			if !item.Unclear || item.Spelling != nil || item.Meaning != nil || item.WordClass != nil {
				t.Fatal("an out-of-range number must prevent pre-filling a shifted paper")
			}
		}
	}
}
