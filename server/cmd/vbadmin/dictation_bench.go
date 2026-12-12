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
	"time"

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
		if a.N < 1 || a.N > len(answers) || a.Text == "" || keys[a.N].Text != "" {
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

// Missing, duplicate, uncertain or crossed-out lines need teacher review.
// Keep the literal reading metric separate from the spelling rules.
func (m *benchMetrics) compare(sheet int, keys map[int]benchKey, truth []benchTruth, lines []dictationreader.Line) {
	grouped := map[int][]dictationreader.Line{}
	unexpected := false
	for _, l := range lines {
		if _, ok := keys[l.N]; !ok {
			unexpected = true
		}
		grouped[l.N] = append(grouped[l.N], l)
	}
	for _, t := range truth {
		m.Lines++
		candidates := grouped[t.N]
		if len(candidates) == 1 && candidates[0].EN == *t.EN {
			m.LiteralMatches++
		} else {
			m.Differences = append(m.Differences, fmt.Sprintf("%d/%d", sheet, t.N))
		}
		if t.Illegible || t.CrossedOut {
			m.Reviewed++
			continue
		}
		key := keys[t.N]
		correct := spelling.Correct(*t.EN, key.Text, key.Variants...)
		if t.Spelling != "" {
			correct = t.Spelling == "correct"
		}
		if correct {
			m.Correct++
		} else {
			m.Incorrect++
		}
		if unexpected || len(candidates) != 1 || candidates[0].Unclear {
			m.Reviewed++
			continue
		}
		accepted := spelling.Correct(candidates[0].EN, key.Text, key.Variants...)
		if accepted && !correct {
			m.FalseAccepts++
		}
		if !accepted && correct {
			m.FalseRejects++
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
			if err = json.Unmarshal(raw, &lines); err != nil {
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
