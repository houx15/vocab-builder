package mastery

import (
	"testing"
	"time"
)

func TestDictationMastery(t *testing.T) {
	p := params()
	now := time.Now()
	a := Attempt{Context: "dictation", Activity: "D_spell", Correct: true, At: now}
	if _, changed := Apply(nil, a, p); changed {
		t.Fatal("must not create a word state")
	}
	initial := State{ReviewStage: intPtr(1), NextReviewAt: timePtr(now.Add(time.Hour))}
	m, changed := Apply(&initial, a, p)
	if !changed || !m.HasMasteredOnce || !m.LastCorrectAt.Equal(now) || *m.ReviewStage != 1 || !m.NextReviewAt.Equal(*initial.NextReviewAt) {
		t.Fatal("correct dictation should not advance review")
	}
	a.Correct = false
	for _, s := range []State{initial, {GraduatedAt: &now}, {}} {
		m, changed := Apply(&s, a, p)
		if !changed || !m.NeedsRelearn || m.LapseCount != 1 || len(RelearnList([]State{m})) != 1 {
			t.Fatal("wrong dictation should trigger relearn")
		}
	}
}
