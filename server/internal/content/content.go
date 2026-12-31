// Package content reads the generated content index and packs (from blob storage) so the
// server can validate word/unit ids, show titles and sign access to pack files.
// The server never interprets learning content beyond ids, titles and word lists.
package content

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"sort"
	"sync"

	"github.com/houx15/vocab-builder/server/internal/blob"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

type Block struct {
	Grapheme string `json:"grapheme"`
	Type     string `json:"type"`
}

type Word struct {
	ID      string  `json:"id"`
	Text    string  `json:"text"`
	Zh      string  `json:"zh"`
	Pos     string  `json:"pos"`
	Phonics []Block `json:"phonics"`
}

type Unit struct {
	Hidden      bool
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
	history     map[string]Word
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

// HistoryWord can resolve an earlier edition without adding retired items
// to today's lesson, review queue or assignment validation.
func (u *Unit) HistoryWord(id string) (Word, bool) {
	if w, ok := u.Word(id); ok {
		return w, true
	}
	w, ok := u.history[id]
	return w, ok
}

// KnowsWord accepts delayed attempts from earlier editions too.
func (u *Unit) KnowsWord(id string) bool {
	_, ok := u.HistoryWord(id)
	return ok
}

// RevisedUnits supplies current pack order only for units with earlier editions.
func (s *Store) RevisedUnits() map[string][]string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	revised := map[string][]string{}
	for id, u := range s.unit {
		if len(u.history) > 0 {
			revised[id] = u.WordIDs()
		}
	}
	return revised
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
func (u *Unit) Dir() string { return path.Dir(u.PackPath) }

type Textbook struct {
	ID    string
	Name  string
	Units []*Unit // sorted by book id then unit order
}

type Store struct {
	files        blob.Store
	mu           sync.RWMutex
	tbs          map[string]*Textbook
	unit         map[string]*Unit
	leafMeanings map[string]string
}

// LeafMeanings returns the immutable overrides for this edition, keyed by
// word ID. Display text stays current. A spelling alone never identifies a sense.
func (s *Store) LeafMeanings() map[string]string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.leafMeanings
}

func (s *Store) LeafMeaning(id, gloss string) string {
	if old := s.LeafMeanings()[id]; old != "" {
		return old
	}
	return gloss
}

// Load reads every <textbook>/index.json in the content storage and the packs it lists.
func Load(ctx context.Context, files blob.Store) (*Store, error) {
	s := &Store{files: files}
	return s, s.Reload(ctx)
}

type indexFile struct {
	Textbook struct{ ID, Name string } `json:"textbook"`
	Units    []struct {
		Unit struct {
			ID    string `json:"id"`
			Title string `json:"title"`
			Order int    `json:"order"`
		} `json:"unit"`
		Book         struct{ ID, Name string } `json:"book"`
		Pack         string                    `json:"pack"`
		History      []Word                    `json:"historyWords"`
		LeafMeanings map[string]string         `json:"leafMeanings"`
	} `json:"units"`
}

type packFile struct {
	PackVersion string            `json:"packVersion"`
	Words       []Word            `json:"words"`
	Texts       []json.RawMessage `json:"texts"`
}

// Reload re-reads the catalog (start-up, and SIGHUP after `vbadmin publish-content`).
// On error the previous catalog stays in place.
func (s *Store) Reload(ctx context.Context) error {
	dirs, err := s.files.ListDirs(ctx, "")
	if err != nil {
		return fmt.Errorf("content: list textbooks: %w", err)
	}
	tbs := map[string]*Textbook{}
	units := map[string]*Unit{}
	aliases := map[[2]string]string{}
	leaves := map[string]string{}
	for _, dir := range dirs {
		raw, err := s.files.Read(ctx, dir+"/index.json")
		if errors.Is(err, blob.ErrNotFound) {
			continue // e.g. "shared/" has no index
		}
		if err != nil {
			return fmt.Errorf("content: %s/index.json: %w", dir, err)
		}
		var idx indexFile
		if err := json.Unmarshal(raw, &idx); err != nil {
			return fmt.Errorf("content: %s/index.json: %w", dir, err)
		}
		policy, err := s.publication(ctx, dir)
		if err != nil {
			return fmt.Errorf("publication %s: %w", dir, err)
		}
		tb := &Textbook{ID: idx.Textbook.ID, Name: idx.Textbook.Name}
		for _, ue := range idx.Units {
			praw, err := s.files.Read(ctx, ue.Pack)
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
			u.history = make(map[string]Word, len(ue.History))
			for _, w := range ue.History {
				if w.ID == "" || w.Text == "" || u.HasWord(w.ID) || u.history[w.ID].ID != "" {
					return fmt.Errorf("invalid historical word in %s", u.ID)
				}
				u.history[w.ID] = w
			}
			for id, original := range ue.LeafMeanings {
				w, ok := u.HistoryWord(id)
				if !ok || original == "" {
					return fmt.Errorf("invalid leaf identity in %s", u.ID)
				}
				k := [2]string{spelling.Normalize(w.Text), w.Zh}
				if previous := aliases[k]; previous != "" && previous != original {
					return fmt.Errorf("conflicting leaf identities in %s", u.ID)
				}
				aliases[k] = original
				leaves[id] = original
			}
			u.Hidden = policy.hidden(u)
			if !u.Hidden {
				tb.Units = append(tb.Units, u)
			}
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
	// The same sense in another book must earn the same award.
	for _, u := range units {
		for _, w := range u.Words {
			if original := aliases[[2]string{spelling.Normalize(w.Text), w.Zh}]; original != "" {
				leaves[w.ID] = original
			}
		}
	}
	s.mu.Lock()
	s.tbs, s.unit, s.leafMeanings = tbs, units, leaves
	s.mu.Unlock()
	return nil
}

// Files is the content storage (packs and assets).
func (s *Store) Files() blob.Store { return s.files }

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

// Book is one volume (册) of a textbook.
type Book struct {
	ID   string
	Name string
}

// Books in textbook order (the order of Units).
func (t *Textbook) Books() []Book {
	var out []Book
	for _, u := range t.Units {
		if len(out) == 0 || out[len(out)-1].ID != u.BookID {
			out = append(out, Book{ID: u.BookID, Name: u.BookName})
		}
	}
	return out
}

// HasBook reports whether bookID is a book of this textbook.
func (t *Textbook) HasBook(bookID string) bool {
	for _, u := range t.Units {
		if u.BookID == bookID {
			return true
		}
	}
	return false
}

// FirstBookID is the default current book of a student ("" if the textbook has no units).
func (t *Textbook) FirstBookID() string {
	if len(t.Units) == 0 {
		return ""
	}
	return t.Units[0].BookID
}

// DefaultTextbookID is the textbook new students get (the first by id; there is one for now).
func (s *Store) DefaultTextbookID() string {
	ids := s.TextbookIDs()
	if len(ids) == 0 {
		return ""
	}
	return ids[0]
}
