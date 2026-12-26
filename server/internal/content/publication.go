package content

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"github.com/houx15/vocab-builder/server/internal/blob"
	"slices"
)

// Existing indexes predate publication controls. A publication.json beside
// index.json replaces this entire bootstrap setting on reload (SIGHUP).
//
//go:embed publication.json
var initialPublication []byte

type publication struct {
	HiddenBooks []string `json:"hiddenBooks"`
	HiddenUnits []string `json:"hiddenUnits"`
}

func (s *Store) publication(ctx context.Context, dir string) (publication, error) {
	var p publication
	raw, err := s.files.Read(ctx, dir+"/publication.json")
	if errors.Is(err, blob.ErrNotFound) {
		if dir != "pep-test" {
			return p, nil
		}
		raw = initialPublication
	} else if err != nil {
		return p, err
	}
	err = json.Unmarshal(raw, &p)
	return p, err
}
func (p publication) hidden(u *Unit) bool {
	return slices.Contains(p.HiddenBooks, u.BookID) || slices.Contains(p.HiddenUnits, u.ID)
}

// Unit retains old packs for historical tasks and grading.
func (s *Store) PublishedUnit(id string) (*Unit, bool) {
	u, ok := s.Unit(id)
	return u, ok && !u.Hidden
}
func (s *Store) VisibleBook(id string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, tb := range s.tbs {
		if tb.HasBook(id) {
			return true
		}
	}
	return false
}
