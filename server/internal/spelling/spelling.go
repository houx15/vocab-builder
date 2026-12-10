// Package spelling decides whether a written answer spells a word, by code only.
// The rules are the 听写 rules (docs/dictation-design.md §3.1), shared by the graduation
// test (decisions.md #75) and, after the merge, the dictation grader:
// Unicode NFKC → trim → collapse whitespace to one space → curly / grave apostrophes to ' →
// lowercase → strip one trailing ".". There is no "close enough".
package spelling

import (
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

var apostrophes = strings.NewReplacer("’", "'", "‘", "'", "´", "'", "`", "'")

// Normalize returns the comparable form of a written word.
func Normalize(s string) string {
	s = norm.NFKC.String(s)
	s = strings.Join(strings.FieldsFunc(s, unicode.IsSpace), " ")
	s = apostrophes.Replace(s)
	s = strings.ToLower(s)
	s = strings.TrimSuffix(s, ".")
	return strings.TrimSpace(s)
}

// Correct reports whether written spells target or one of its accepted variants.
// An empty answer is never correct.
func Correct(written, target string, variants ...string) bool {
	w := Normalize(written)
	if w == "" {
		return false
	}
	if w == Normalize(target) {
		return true
	}
	for _, v := range variants {
		if w == Normalize(v) {
			return true
		}
	}
	return false
}
