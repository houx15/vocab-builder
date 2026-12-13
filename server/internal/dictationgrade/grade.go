// Package dictationgrade creates review drafts from already transcribed papers.
// Keep the answer key out of the reader and use the same rules for the benchmark.
package dictationgrade

import (
	"strings"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Correct implements the two accepted US spellings in the current PEP
// dictation specification. This does not relax unrelated spelling activities.
func Correct(written, target string) bool {
	switch spelling.Normalize(target) {
	case "colour":
		return spelling.Correct(written, target, "color")
	case "mum":
		return spelling.Correct(written, target, "mom")
	default:
		return spelling.Correct(written, target)
	}
}

// Suggest handles numbering across the whole paper, including page boundaries.
func Suggest(words []api.DictationItem, lines ...[]dictationreader.Line) api.DictationSuggestions {
	out := api.DictationSuggestions{Items: make([]api.DictationSuggestion, len(words))}
	seen := make([]bool, len(words))
	for i := range out.Items {
		out.Items[i].Unclear = true
	}
	for _, page := range lines {
		for _, line := range page {
			i := line.N - 1
			if i < 0 || i >= len(words) {
				// An extraneous number may mean the entire sheet is shifted.
				for j := range out.Items {
					out.Items[j] = api.DictationSuggestion{Unclear: true}
				}
				return out
			}
			if seen[i] {
				out.Items[i] = api.DictationSuggestion{Unclear: true}
				continue
			}
			seen[i] = true
			out.Items[i] = suggestLine(line, words[i])
		}
	}
	return out
}

func suggestLine(line dictationreader.Line, word api.DictationItem) api.DictationSuggestion {
	item := api.DictationSuggestion{En: line.EN, Zh: line.ZH, Pos: line.POS, Unclear: line.Unclear}
	if line.Unclear {
		return item
	}
	switch {
	case strings.TrimSpace(line.EN) == "":
		item.Spelling = new(api.DictationSuggestionSpellingBlank)
	case Correct(line.EN, word.Text):
		item.Spelling = new(api.DictationSuggestionSpellingCorrect)
	default:
		item.Spelling = new(api.DictationSuggestionSpellingWrong)
	}
	if line.ZH != "" && line.ZH == word.Zh {
		item.Meaning = new(api.DictationSuggestionMeaningCorrect)
	}
	if line.POS != "" && line.POS == word.Pos {
		item.WordClass = new(api.DictationSuggestionWordClassCorrect)
	}
	return item
}
