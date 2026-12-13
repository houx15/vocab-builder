package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/dictationgrade"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

type benchKey struct {
	N        int
	Text     string
	Variants []string
}
type benchTruth struct {
	N                     int
	EN                    *string
	Illegible, CrossedOut bool
	Spelling              string
}
type benchMetrics struct {
	Model                                          string
	Scored, Agreements, Blank, BlankAccepted       int
	Ambiguous, MissedReviews                       int
	VerdictDifferences, UnflaggedAmbiguities       []string
	Pages, Lines, LiteralMatches, Reviewed         int
	Incorrect, FalseAccepts, Correct, FalseRejects int
	InputTokens, OutputTokens                      int
	ElapsedMs                                      int64
	Differences                                    []string
}

func readLabels(dir string) (map[int]benchKey, []benchTruth, error) {
	var answers []benchKey
	var truth []benchTruth
	for _, item := range []struct {
		name   string
		target any
	}{{"key.json", &answers}, {"truth.json", &truth}} {
		b, err := os.ReadFile(filepath.Join(dir, item.name))
		if err != nil {
			return nil, nil, err
		}
		if err = json.Unmarshal(b, item.target); err != nil {
			return nil, nil, fmt.Errorf("invalid %s", item.name)
		}
	}
	keys := make(map[int]benchKey)
	for _, a := range answers {
		if a.N < 1 || a.N > len(answers) || spelling.Normalize(a.Text) == "" || keys[a.N].Text != "" {
			return nil, nil, errors.New("invalid key numbering or word")
		}
		keys[a.N] = a
	}
	if len(keys) < 1 || len(keys) > 50 || len(truth) != len(keys) {
		return nil, nil, errors.New("expected 1–50 numbered keys and matching transcriptions")
	}
	seen := make(map[int]bool)
	for _, line := range truth {
		if line.EN == nil || keys[line.N].Text == "" || seen[line.N] {
			return nil, nil, errors.New("invalid truth numbering or missing en field")
		}
		switch line.Spelling {
		case "", "correct", "wrong", "blank":
		default:
			return nil, nil, errors.New("invalid spelling verdict")
		}
		seen[line.N] = true
	}
	return keys, truth, nil
}

// Only the prediction and answer key go into Suggest. Human labels are used
// afterwards, so an annotation cannot make an unflagged reading look safe.
func (m *benchMetrics) compare(sheet int, keys map[int]benchKey, truth []benchTruth, lines []dictationreader.Line) {
	words := make([]api.DictationItem, len(keys))
	for n, k := range keys {
		words[n-1].Text = k.Text
	}
	draft := dictationgrade.Suggest(words, lines)
	grouped := map[int][]dictationreader.Line{}
	for _, line := range lines {
		grouped[line.N] = append(grouped[line.N], line)
	}
	for _, t := range truth {
		m.Lines++
		ref := fmt.Sprintf("%d/%d", sheet, t.N)
		candidates := grouped[t.N]
		if len(candidates) == 1 && candidates[0].EN == *t.EN {
			m.LiteralMatches++
		} else {
			m.Differences = append(m.Differences, ref)
		}
		item := draft.Items[t.N-1]
		if item.Spelling == nil {
			m.Reviewed++
		}
		if t.Illegible || t.CrossedOut {
			m.Ambiguous++
			if item.Spelling != nil {
				m.MissedReviews++
				m.UnflaggedAmbiguities = append(m.UnflaggedAmbiguities, ref)
			}
			continue
		}
		want := t.Spelling
		if want == "" {
			key := keys[t.N]
			switch {
			case strings.TrimSpace(*t.EN) == "":
				want = "blank"
			case dictationgrade.Correct(*t.EN, key.Text) || spelling.Correct(*t.EN, key.Text, key.Variants...):
				want = "correct"
			default:
				want = "wrong"
			}
		}
		switch want {
		case "correct":
			m.Correct++
		case "blank":
			m.Blank++
		default:
			m.Incorrect++
		}
		if item.Spelling == nil {
			continue
		}
		m.Scored++
		got := string(*item.Spelling)
		if got == want {
			m.Agreements++
			continue
		}
		m.VerdictDifferences = append(m.VerdictDifferences, ref)
		switch {
		case want == "correct":
			m.FalseRejects++
		case want == "blank" && got == "correct":
			m.BlankAccepted++
		case want == "wrong" && got == "correct":
			m.FalseAccepts++
		}
	}
}

func dictationBench(args []string, out io.Writer) error {
	flags := flag.NewFlagSet("dictation-bench", flag.ContinueOnError)
	live := flags.Bool("live", false, "send only de-identified JPEG pages to Bailian (billable)")
	model := flags.String("model", "qwen3.5-ocr", "Bailian Qwen vision model")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return errors.New("usage: vbadmin dictation-bench [-live] [-model NAME] <bench-directory>")
	}
	root := flags.Arg(0)
	dirs, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	var reader *dictationreader.Reader
	m := benchMetrics{Model: "offline"}
	if *live {
		reader, err = dictationreader.New(*model, os.Getenv("DASHSCOPE_API_KEY"))
		if err != nil {
			return err
		}
		m.Model = reader.Model
	}
	sheet := 0
	for _, entry := range dirs {
		if !entry.IsDir() {
			continue
		}
		sheet++
		dir := filepath.Join(root, entry.Name())
		keys, truth, err := readLabels(dir)
		if err != nil {
			return fmt.Errorf("sheet %d: %w", sheet, err)
		}
		var lines []dictationreader.Line
		if !*live {
			raw, err := os.ReadFile(filepath.Join(dir, "reader.json"))
			if err != nil {
				return err
			}
			if lines, err = dictationreader.ParseTranscript(string(raw)); err != nil {
				return errors.New("invalid offline reader.json")
			}
		} else {
			// One request per JPEG. Never include key.json, truth.json or paths.
			pages, err := fs.Glob(os.DirFS(dir), "photo-*.jpg")
			if err != nil || len(pages) == 0 || len(pages) > 6 {
				return fmt.Errorf("sheet %d: expected 1–6 JPEG pages", sheet)
			}
			for i, name := range pages {
				p := filepath.Join(dir, name)
				info, err := os.Lstat(p)
				if err != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 || filepath.Base(p) != fmt.Sprintf("photo-%d.jpg", i+1) {
					return fmt.Errorf("sheet %d: invalid page %d", sheet, i+1)
				}
				data, err := os.ReadFile(p)
				if err != nil {
					return err
				}
				start := time.Now()
				got, usage, err := reader.Read(context.Background(), data)
				if err != nil {
					return fmt.Errorf("sheet %d page %d: %w", sheet, i+1, err)
				}
				m.ElapsedMs += time.Since(start).Milliseconds()
				m.Pages++
				m.InputTokens += usage.Input
				m.OutputTokens += usage.Output
				lines = append(lines, got...)
			}
		}
		m.compare(sheet, keys, truth, lines)
	}
	if sheet == 0 {
		return errors.New("no sheet folders found")
	}
	return json.NewEncoder(out).Encode(m)
}
