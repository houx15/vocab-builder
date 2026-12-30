package dictationreader

import (
	"slices"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Reserve explicit numbers across the entire submission first. Each reader
// independently nominates a unique line. Geometry only confirms that both
// readers saw the same ink, never which question the child answered.
func matchUnnumbered(pages [][2]sheet, words []api.DictationItem) {
	taken := make(map[int]bool)
	var lines [2][]*handwriting
	pageOf := make(map[*handwriting]int)
	for idx, page := range pages {
		for j, s := range page {
			for i := range s.Items {
				h := &s.Items[i]
				if h.N != 0 {
					taken[h.N] = true
				} else if h.En != "" {
					pageOf[h] = idx
					lines[j] = append(lines[j], h)
				}
			}
		}
	}
	keys := make([]string, len(words))
	for i, w := range words {
		keys[i] = spelling.Normalize(w.Text)
	}
	var nominations [2]map[int][]*handwriting
	for j, reader := range lines {
		nominations[j] = make(map[int][]*handwriting)
		for _, h := range reader {
			if n := nearest(spelling.Normalize(h.En), keys); n > 0 && !taken[n] {
				nominations[j][n] = append(nominations[j][n], h)
			}
		}
	}
	for n, left := range nominations[0] {
		right := nominations[1][n]
		if len(left) != 1 || len(right) != 1 {
			continue
		}
		a, b := left[0], right[0]
		if pageOf[a] != pageOf[b] || spelling.Normalize(a.En) != spelling.Normalize(b.En) || !a.EnBox.valid() || !b.EnBox.valid() || !midpoint(a.EnBox, b.EnBox).valid() {
			continue
		}
		if uniqueForWord(a, lines[0], keys[n-1], keys) && uniqueForWord(b, lines[1], keys[n-1], keys) {
			a.N, b.N = n, n
			a.inferred, b.inferred = true, true
		}
	}
}

// An ambiguous line can still be as close as the proposed misspelling.
func uniqueForWord(candidate *handwriting, lines []*handwriting, key string, keys []string) bool {
	d := distance(spelling.Normalize(candidate.En), key)
	for _, line := range lines {
		if line == candidate {
			continue
		}
		s := spelling.Normalize(line.En)
		if d == 0 && s != key && slices.Contains(keys, s) {
			continue
		}
		if len(s) <= len(key)+d+1 && distance(s, key) <= d+1 {
			return false
		}
	}
	return true
}

// A reserved word still competes: a second copy must not migrate to a
// similar free answer. Two candidates within one edit need human review.
func nearest(s string, keys []string) int {
	if s == "" || len(s) > 256 {
		return 0
	}
	best, second, n := 257, 257, 0
	for i, key := range keys {
		if len(key) > 256 || len(key) > len(s)+3 || len(s) > len(key)+3 {
			continue
		}
		d := distance(s, key)
		if d < best {
			second, best, n = best, d, i+1
		} else if d < second {
			second = d
		}
	}
	if best == 0 && second > 0 {
		return n
	}
	if n == 0 || second < best+2 {
		return 0
	}
	key := keys[n-1]
	if len(key) < 4 || len(s) < 4 || s[0] != key[0] || best > min(2, len(key)/3) {
		return 0
	}
	return n
}

func distance(a, b string) int {
	row := make([]int, len(b)+1)
	for j := range row {
		row[j] = j
	}
	for i := 0; i < len(a); i++ {
		prev := row[0]
		row[0]++
		for j := 1; j <= len(b); j++ {
			cost := 0
			if a[i] != b[j-1] {
				cost = 1
			}
			prev, row[j] = row[j], min(prev+cost, row[j]+1, row[j-1]+1)
		}
	}
	return row[len(b)]
}
