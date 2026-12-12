package httpapi

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
)

func TestSelectDictationWords(t *testing.T) {
	now := time.Date(2026, 12, 1, 16, 0, 0, 0, time.UTC)
	days := func(n int) *time.Time { d := now.AddDate(0, 0, n); return &d }
	p := mastery.Params{DormantGrace: 24 * time.Hour}
	u := &content.Unit{ID: "1", BookID: "A"}
	next := &content.Unit{ID: "2", BookID: "A"}
	locked := &content.Unit{ID: "3", BookID: "B"}
	tb := &content.Textbook{Units: []*content.Unit{u, next, locked}}
	grants := []db.BookGrant{{BookID: "A"}}
	var rows []db.DictationCandidatesRow
	stage := int32(1)
	add := func(unit *content.Unit, id string) *db.DictationCandidatesRow {
		unit.Words = append(unit.Words, content.Word{ID: id, Text: id})
		rows = append(rows, db.DictationCandidatesRow{WordState: db.WordState{
			UnitID: unit.ID, WordID: id, HasMasteredOnce: true, FirstMasteredAt: days(-60), LastCorrectAt: days(-30), ReviewStage: &stage, NextReviewAt: days(20),
		}})
		return &rows[len(rows)-1]
	}
	add(locked, "locked").WordState.NeedsRelearn = true
	add(&content.Unit{ID: "old", BookID: "A"}, "foreign")
	u.Words = append(u.Words, content.Word{ID: "unlearned", Text: "unlearned"})
	add(u, "graduated").WordState.GraduatedAt = days(-2)
	add(u, "cooled").RecentCorrect = 1
	add(u, "recent").WordState.FirstMasteredAt = days(-1)
	add(u, "ordinary").WordState.LastCorrectAt = days(-10)
	add(u, "least")
	add(u, "due").WordState.NextReviewAt = days(3)
	add(u, "sooner").WordState.NextReviewAt = days(1)
	add(u, "mistake").Mistakes = 1
	add(u, "mistakes").Mistakes = 3
	add(u, "learning").WordState.HasMasteredOnce = false
	add(u, "late").WordState.NextReviewAt = days(-3)
	add(u, "later").WordState.NextReviewAt = days(-5)
	add(u, "first").WordState.NeedsRelearn = true
	add(u, "second").WordState.NeedsRelearn = true
	add(next, "FIRST")
	add(next, "cooled").WordState.WordID = "cooled-again"
	next.Words[1].ID = "cooled-again"
	add(next, "recent-unit").WordState.FirstMasteredAt = days(-2)
	want := strings.Fields("first second later late learning mistakes mistake recent-unit recent sooner due least ordinary graduated")
	slices.Reverse(rows)
	for _, n := range []int{1, 5, 50} {
		words := selectDictationWords(tb, grants, rows, n, now, p)
		var got []string
		for _, w := range words {
			got = append(got, w.WordId)
		}
		if !slices.Equal(got, want[:min(len(want), n)]) {
			t.Fatalf("count %d: got %v", n, got)
		}
	}
}
