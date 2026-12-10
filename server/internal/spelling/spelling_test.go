package spelling

import "testing"

func TestCorrect(t *testing.T) {
	cases := []struct {
		written, target string
		want            bool
	}{
		{"sheep", "sheep", true},
		{"Sheep", "sheep", true},           // case ignored
		{"  sheep  ", "sheep", true},       // trimmed
		{"sheep.", "sheep", true},          // one trailing period
		{"sheep..", "sheep", false},        // only one
		{"sheap", "sheep", false},          // no "close enough"
		{"", "sheep", false},               // blank
		{"   ", "sheep", false},            // blank
		{"red  panda", "red panda", true},  // whitespace collapsed
		{"red\tpanda", "red panda", true},  // any whitespace
		{"redpanda", "red panda", false},   // space required
		{"o’clock", "o'clock", true},       // curly apostrophe
		{"o‘clock", "o'clock", true},       // left quote
		{"o`clock", "o'clock", true},       // grave
		{"oclock", "o'clock", false},       // missing apostrophe
		{"ｓｈｅｅｐ", "sheep", true},           // full-width letters (NFKC)
		{"miss", "Miss", true},             // capital in the target
		{"see", "sea", false},              // homophone is wrong
		{"colour", "colour", true},
		{"color", "colour", false},         // only with a variant
	}
	for _, c := range cases {
		if got := Correct(c.written, c.target); got != c.want {
			t.Errorf("Correct(%q, %q) = %v, want %v", c.written, c.target, got, c.want)
		}
	}
	if !Correct("color", "colour", "color") {
		t.Error("variant should be accepted")
	}
}
