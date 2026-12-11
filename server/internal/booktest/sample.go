// Package booktest picks the words of a graduation test (毕业测试, decisions.md #75):
// a fixed sample of a book's words, spread evenly over its units.
package booktest

import (
	"math/rand/v2"
	"sort"

	"github.com/houx15/vocab-builder/server/internal/spelling"
)

type Word struct {
	ID   string
	Text string
}

type Unit struct {
	ID    string
	Words []Word // in pack order
}

type Item struct {
	WordID string
	UnitID string
}

// Sample picks min(size, distinct words) words from the book:
//   - the same spelling is only used once (the earliest unit's entry wins), so a word that
//     comes back in a revision unit is not tested twice;
//   - every unit gets at least one word (when there are at least as many words as units),
//     the rest is shared in proportion to each unit's remaining words (largest remainder);
//   - words within a unit and the final order are random (rng).
func Sample(units []Unit, size int, rng *rand.Rand) []Item {
	seen := map[string]bool{}
	type pool struct {
		id    string
		words []Word
	}
	var pools []pool
	total := 0
	for _, u := range units {
		p := pool{id: u.ID}
		for _, w := range u.Words {
			k := spelling.Normalize(w.Text)
			if k == "" || seen[k] {
				continue
			}
			seen[k] = true
			p.words = append(p.words, w)
		}
		if len(p.words) > 0 {
			pools = append(pools, p)
			total += len(p.words)
		}
	}
	n := min(size, total)
	if n <= 0 {
		return []Item{}
	}
	alloc := make([]int, len(pools))
	if n < len(pools) {
		// fewer words than units: one word each from n random units
		for _, i := range rng.Perm(len(pools))[:n] {
			alloc[i] = 1
		}
	} else {
		rest, capTotal := n-len(pools), total-len(pools)
		type rem struct {
			i    int
			frac float64
		}
		var rems []rem
		given := 0
		for i, p := range pools {
			alloc[i] = 1
			if capTotal == 0 {
				continue
			}
			exact := float64(rest) * float64(len(p.words)-1) / float64(capTotal)
			whole := int(exact)
			alloc[i] += whole
			given += whole
			rems = append(rems, rem{i, exact - float64(whole)})
		}
		sort.SliceStable(rems, func(a, b int) bool { return rems[a].frac > rems[b].frac })
		for k := 0; given < rest && k < len(rems); k++ {
			i := rems[k].i
			if alloc[i] < len(pools[i].words) {
				alloc[i]++
				given++
			}
		}
	}
	out := make([]Item, 0, n)
	for i, p := range pools {
		for _, j := range rng.Perm(len(p.words))[:alloc[i]] {
			out = append(out, Item{WordID: p.words[j].ID, UnitID: p.id})
		}
	}
	rng.Shuffle(len(out), func(a, b int) { out[a], out[b] = out[b], out[a] })
	return out
}
