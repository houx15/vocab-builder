// Package mastery implements the word mastery state machine (SPEC 6) and the
// review scheduler (SPEC 7) as pure functions.
//
// Nothing in this package touches the database, the network or the clock:
// the current time is always passed in. The DB layer maps State 1:1 to the
// word_states table (nil pointer = SQL NULL).
package mastery

import (
	"slices"
	"strings"
	"time"
)

// Lapse policies (SPEC 7.2).
const (
	LapseReset    = "reset"
	LapseStepBack = "step_back"
)

// Attempt contexts (attempts.context).
const (
	ContextLearn     = "learn"
	ContextGroupQuiz = "group_quiz"
	ContextUnitQuiz  = "unit_quiz"
	ContextReview    = "review"
	ContextRelearn   = "relearn"
	ContextDictation = "dictation"
)

// Activities that drive the state machine. All other activities are ignored.
const (
	ActivityView      = "S1_view"
	ActivitySpell     = "S5_spell"
	ActivityDictation = "D_spell"
	// reviewMCPrefix prefixes the quick-review multiple-choice activities
	// (MC_listen_spelling, MC_meaning_word, MC_word_meaning).
	reviewMCPrefix = "MC_"
)

// Params are the scheduling parameters (SPEC 14).
type Params struct {
	ReviewGapsDays []int          // REVIEW_GAPS_DAYS, default [1,2,4,7,16,30]
	LapsePolicy    string         // LAPSE_POLICY: "reset" | "step_back"
	DormantGrace   time.Duration  // DORMANT_GRACE_DAYS * 24h
	DailyCap       int            // see DailyCapFrom; <= 0 means no cap
	Location       *time.Location // APP_TIMEZONE; nil is treated as UTC
}

// State mirrors one word_states row (nil pointer = SQL NULL).
type State struct {
	WordID, UnitID  string
	HasMasteredOnce bool
	ReviewStage     *int // nil = not yet in the review schedule; index into ReviewGapsDays
	NextReviewAt    *time.Time
	NeedsRelearn    bool
	LastCorrectAt   *time.Time
	FirstMasteredAt *time.Time
	GraduatedAt     *time.Time
	LapseCount      int
}

// Attempt is one answer event relevant to the state machine.
type Attempt struct {
	WordID, UnitID string
	Context        string // learn | group_quiz | unit_quiz | review | relearn
	Activity       string // S1_view, S5_spell, MC_*, ...
	Correct        bool
	HintsUsed      int
	At             time.Time // effective time = min(clientTs, serverNow), computed by caller
}

// Status is the display status of a word (SPEC 6.1). It is never stored.
type Status string

const (
	StatusNotStarted Status = "not_started"
	StatusLearning   Status = "learning"
	StatusMastered   Status = "mastered"
	StatusDormant    Status = "dormant"
	StatusGraduated  Status = "graduated"
)

// DailyCapFrom converts the daily time budget into a question count:
// floor(minutes*60 / avgSeconds). A non-positive avgSeconds yields 0.
func DailyCapFrom(minutes, avgSeconds int) int {
	if avgSeconds <= 0 || minutes <= 0 {
		return 0
	}
	return minutes * 60 / avgSeconds
}

// Apply applies one attempt to a word's state. s may be nil (no row yet).
// It returns the new state and whether anything changed; when changed is
// false the caller must not write. The input state is never modified.
func Apply(s *State, a Attempt, p Params) (State, bool) {
	var cur State
	if s != nil {
		cur = s.clone()
	}
	next, ok := apply(s != nil, cur, a, p)
	if !ok {
		return cur, false
	}
	if s != nil && next.equal(*s) {
		return cur, false
	}
	return next, true
}

// apply returns (newState, true) when the attempt is relevant; exists tells
// whether a row already existed.
func apply(exists bool, s State, a Attempt, p Params) (State, bool) {
	if !exists {
		// Only learning-flow S1/S5 create a row.
		if a.Context != ContextLearn || (a.Activity != ActivityView && a.Activity != ActivitySpell) {
			return s, false
		}
		s = State{WordID: a.WordID, UnitID: a.UnitID}
	}

	switch a.Context {
	case ContextLearn:
		switch a.Activity {
		case ActivityView:
			return s, true // creation (if any) already happened
		case ActivitySpell:
			return applyLearnSpell(s, a, p), true
		}
	case ContextReview:
		if a.Activity == ActivitySpell || strings.HasPrefix(a.Activity, reviewMCPrefix) {
			return applyReview(s, a, p)
		}
	case ContextRelearn:
		if a.Activity == ActivitySpell {
			return applyRelearn(s, a, p)
		}
	case ContextDictation:
		if a.Activity == ActivityDictation {
			// Extra practice never advances the review schedule. A missed
			// spelling reopens even a graduated word for the relearn flow.
			if a.Correct {
				markCorrect(&s, a.At)
			} else {
				s.GraduatedAt = nil
				s.NeedsRelearn = true
				s.LapseCount++
			}
			return s, true
		}
	}
	// S2/S3/S4/S6, group_quiz, unit_quiz (decisions #23), FLASHCARD, T*: no effect.
	return s, false
}

func applyLearnSpell(s State, a Attempt, p Params) State {
	if s.ReviewStage == nil {
		// First S5 completion enters the schedule, mastered or not (SPEC 7.1).
		s.ReviewStage = intPtr(0)
		s.NextReviewAt = timePtr(addDays(a.At, gap(p, 0), p))
	}
	if a.Correct && a.HintsUsed == 0 {
		markCorrect(&s, a.At)
	}
	return s
}

func applyReview(s State, a Attempt, p Params) (State, bool) {
	if s.ReviewStage == nil || s.GraduatedAt != nil {
		return s, false
	}
	if !a.Correct {
		s.NeedsRelearn = true
		s.LapseCount++
		return s, true
	}
	// A correct answer wakes a word that was dormant by being overdue;
	// NeedsRelearn is deliberately left untouched.
	markCorrect(&s, a.At)
	stage := *s.ReviewStage
	if stage >= lastIndex(p) {
		s.GraduatedAt = timePtr(a.At)
		s.NextReviewAt = nil
		return s, true
	}
	stage++
	s.ReviewStage = intPtr(stage)
	s.NextReviewAt = timePtr(addDays(a.At, gap(p, stage), p))
	return s, true
}

func applyRelearn(s State, a Attempt, p Params) (State, bool) {
	if !s.NeedsRelearn || s.GraduatedAt != nil {
		return s, false
	}
	if !a.Correct || a.HintsUsed > 0 {
		return s, false // SPEC 6.3 requires a hint-free spell
	}
	s.NeedsRelearn = false
	markCorrect(&s, a.At)
	stage := 0
	if s.ReviewStage != nil && p.LapsePolicy == LapseStepBack {
		stage = max(0, *s.ReviewStage-1)
	}
	stage = min(stage, lastIndex(p))
	s.ReviewStage = intPtr(stage)
	s.NextReviewAt = timePtr(addDays(a.At, gap(p, stage), p))
	return s, true
}

func markCorrect(s *State, at time.Time) {
	s.HasMasteredOnce = true
	s.LastCorrectAt = timePtr(at)
	if s.FirstMasteredAt == nil {
		s.FirstMasteredAt = timePtr(at)
	}
}

// ApplyAll applies attempts in order of At (stable for equal times).
// changed reports whether the final state differs from s.
func ApplyAll(s *State, atts []Attempt, p Params) (State, bool) {
	next, changed, _ := ApplyAllWithProof(s, atts, p)
	return next, changed
}

// ApplyAllWithProof reports the first successful mastery event in this batch.
// FirstMasteredAt may instead refer to an earlier, self-checked dictation.
func ApplyAllWithProof(s *State, atts []Attempt, p Params) (State, bool, *time.Time) {
	var proof *time.Time
	sorted := slices.Clone(atts)
	slices.SortStableFunc(sorted, func(x, y Attempt) int { return x.At.Compare(y.At) })

	cur := s
	var out State
	if s != nil {
		out = s.clone()
	}
	changed := false
	for _, a := range sorted {
		next, ch := Apply(cur, a, p)
		// A clean spelling can coincide exactly with the last self-check.
		cleanSpell := a.Context == ContextLearn && a.Activity == ActivitySpell && a.HintsUsed == 0
		if proof == nil && a.Correct && (ch || cleanSpell) && next.LastCorrectAt != nil && next.LastCorrectAt.Equal(a.At) {
			proof = timePtr(a.At)
		}
		if ch {
			changed = true
			out = next
			cur = &out
		}
	}
	if changed && s != nil && out.equal(*s) {
		changed = false
	}
	return out, changed, proof
}

// StatusOf computes the display status at time now (SPEC 6.1/6.2).
func StatusOf(s *State, now time.Time, p Params) Status {
	switch {
	case s == nil:
		return StatusNotStarted
	case s.GraduatedAt != nil:
		return StatusGraduated
	case s.NeedsRelearn:
		return StatusDormant
	case s.ReviewStage != nil && s.NextReviewAt != nil && now.After(s.NextReviewAt.Add(p.DormantGrace)):
		return StatusDormant
	case s.HasMasteredOnce:
		return StatusMastered
	default:
		return StatusLearning
	}
}

// ---- helpers

func loc(p Params) *time.Location {
	if p.Location == nil {
		return time.UTC
	}
	return p.Location
}

// addDays adds n calendar days in the app timezone, so the wall-clock time is
// kept across DST transitions.
func addDays(t time.Time, n int, p Params) time.Time {
	return t.In(loc(p)).AddDate(0, 0, n)
}

func lastIndex(p Params) int { return len(p.ReviewGapsDays) - 1 }

// gap returns the interval for a stage, clamping to the last configured gap
// (protects against REVIEW_GAPS_DAYS being shortened after rows were written).
func gap(p Params, stage int) int {
	if len(p.ReviewGapsDays) == 0 {
		return 1
	}
	return p.ReviewGapsDays[min(max(stage, 0), lastIndex(p))]
}

func intPtr(v int) *int              { return &v }
func timePtr(v time.Time) *time.Time { return &v }

func (s State) clone() State {
	c := s
	c.ReviewStage = clonePtr(s.ReviewStage)
	c.NextReviewAt = clonePtr(s.NextReviewAt)
	c.LastCorrectAt = clonePtr(s.LastCorrectAt)
	c.FirstMasteredAt = clonePtr(s.FirstMasteredAt)
	c.GraduatedAt = clonePtr(s.GraduatedAt)
	return c
}

func clonePtr[T any](p *T) *T {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func (s State) equal(o State) bool {
	return s.WordID == o.WordID && s.UnitID == o.UnitID &&
		s.HasMasteredOnce == o.HasMasteredOnce && s.NeedsRelearn == o.NeedsRelearn &&
		s.LapseCount == o.LapseCount &&
		eqInt(s.ReviewStage, o.ReviewStage) &&
		eqTime(s.NextReviewAt, o.NextReviewAt) && eqTime(s.LastCorrectAt, o.LastCorrectAt) &&
		eqTime(s.FirstMasteredAt, o.FirstMasteredAt) && eqTime(s.GraduatedAt, o.GraduatedAt)
}

func eqInt(a, b *int) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func eqTime(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Equal(*b)
}
