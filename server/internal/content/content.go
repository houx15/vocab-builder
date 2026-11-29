// Package content reads the generated content index and packs (CONTENT_DIR) so the
// server can validate word/unit ids, show titles and sign access to pack files.
// The server never interprets learning content beyond ids, titles and word lists.
package content

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

type Block struct {
	Grapheme string `json:"grapheme"`
	Type     string `json:"type"`
}

type Word struct {
	ID      string  `json:"id"`
	Text    string  `json:"text"`
	Zh      string  `json:"zh"`
	Phonics []Block `json:"phonics"`
}

type Unit struct {
	ID          string
	Title       string
	Order       int
	TextbookID  string
	TextbookNm  string
	BookID      string
	BookName    string
	PackPath    string // relative to CONTENT_DIR, e.g. tb1/tb1-g3a-u1/pack.<hash>.json
	PackVersion string
	Words       []Word // in pack order
	TextCount   int
	wordSet     map[string]int
}

func (u *Unit) HasWord(id string) bool { _, ok := u.wordSet[id]; return ok }

// Word returns the word with this id.
func (u *Unit) Word(id string) (Word, bool) {
	i, ok := u.wordSet[id]
	if !ok {
		return Word{}, false
	}
	return u.Words[i], true
}

// WordIDs in pack order.
func (u *Unit) WordIDs() []string {
	ids := make([]string, len(u.Words))
	for i, w := range u.Words {
		ids[i] = w.ID
	}
	return ids
}

// Dir is the unit's asset directory relative to CONTENT_DIR.
func (u *Unit) Dir() string { return filepath.ToSlash(filepath.Dir(u.PackPath)) }

type Textbook struct {
	ID    string
	Name  string
	Units []*Unit // sorted by book id then unit order
}

type Store struct {
	root string
	mu   sync.RWMutex
	tbs  map[string]*Textbook
	unit map[string]*Unit
}

// Load reads every <root>/<textbook>/index.json and the packs it lists.
func Load(root string) (*Store, error) {
	s := &Store{root: root}
	return s, s.Reload()
}

type indexFile struct {
	Textbook struct{ ID, Name string } `json:"textbook"`
	Units    []struct {
		Unit struct {
			ID    string `json:"id"`
			Title string `json:"title"`
			Order int    `json:"order"`
		} `json:"unit"`
		Book struct{ ID, Name string } `json:"book"`
		Pack string                    `json:"pack"`
	} `json:"units"`
}

type packFile struct {
	PackVersion string            `json:"packVersion"`
	Words       []Word            `json:"words"`
	Texts       []json.RawMessage `json:"texts"`
}

func (s *Store) Reload() error {
	entries, err := os.ReadDir(s.root)
	if err != nil {
		return fmt.Errorf("content: read %s: %w", s.root, err)
	}
	tbs := map[string]*Textbook{}
	units := map[string]*Unit{}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(s.root, e.Name(), "index.json"))
		if err != nil {
			continue // e.g. "shared/" has no index
		}
		var idx indexFile
		if err := json.Unmarshal(raw, &idx); err != nil {
			return fmt.Errorf("content: %s/index.json: %w", e.Name(), err)
		}
		tb := &Textbook{ID: idx.Textbook.ID, Name: idx.Textbook.Name}
		for _, ue := range idx.Units {
			praw, err := os.ReadFile(filepath.Join(s.root, filepath.FromSlash(ue.Pack)))
			if err != nil {
				return fmt.Errorf("content: pack for %s: %w", ue.Unit.ID, err)
			}
			var pf packFile
			if err := json.Unmarshal(praw, &pf); err != nil {
				return fmt.Errorf("content: pack %s: %w", ue.Pack, err)
			}
			u := &Unit{
				ID: ue.Unit.ID, Title: ue.Unit.Title, Order: ue.Unit.Order,
				TextbookID: tb.ID, TextbookNm: tb.Name, BookID: ue.Book.ID, BookName: ue.Book.Name,
				PackPath: ue.Pack, PackVersion: pf.PackVersion, Words: pf.Words, TextCount: len(pf.Texts),
				wordSet: map[string]int{},
			}
			for i, w := range pf.Words {
				u.wordSet[w.ID] = i
			}
			tb.Units = append(tb.Units, u)
			units[u.ID] = u
		}
		sort.SliceStable(tb.Units, func(i, j int) bool {
			if tb.Units[i].BookID != tb.Units[j].BookID {
				return tb.Units[i].BookID < tb.Units[j].BookID
			}
			return tb.Units[i].Order < tb.Units[j].Order
		})
		tbs[tb.ID] = tb
	}
	s.mu.Lock()
	s.tbs, s.unit = tbs, units
	s.mu.Unlock()
	return nil
}

func (s *Store) Root() string { return s.root }

func (s *Store) Textbook(id string) (*Textbook, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	t, ok := s.tbs[id]
	return t, ok
}

func (s *Store) Unit(id string) (*Unit, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	u, ok := s.unit[id]
	return u, ok
}

func (s *Store) TextbookIDs() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ids := make([]string, 0, len(s.tbs))
	for id := range s.tbs {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}
