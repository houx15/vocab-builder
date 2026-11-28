package mastery

import (
	"slices"
	"testing"
	"time"

	"github.com/houx15/vocab-builder/server/internal/config"
)

// ---- fixtures

var ny = mustLoc("America/New_York")

func mustLoc(name string) *time.Location {
	l, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return l
}

func params() Params {
	return Params{
		ReviewGapsDays: []int{1, 2, 4, 7, 16, 30},
		LapsePolicy:    LapseReset,
		DormantGrace:   24 * time.Hour,
		DailyCap:       75,
		Location:       ny,
	}
}

func withPolicy(policy string) Params { p := params(); p.LapsePolicy = policy; return p }

// local builds a wall-clock time in New York.
func local(y int, m time.Month, d, hh, mm int) time.Time {
	return time.Date(y, m, d, hh, mm, 0, 0, ny)
}

// t0 is a reference time well away from DST transitions.
var t0 = local(2026, 4, 10, 16, 0)

func ip(v int) *int                     { return &v }
func tp(v time.Time) *time.Time         { return &v }
func days(t time.Time, n int) time.Time { return t.In(ny).AddDate(0, 0, n) }

func att(ctx, act string, correct bool, hints int, at time.Time) Attempt {
	return Attempt{WordID: "sheep", UnitID: "u1", Context: ctx, Activity: act, Correct: correct, HintsUsed: hints, At: at}
}

func learnS5(correct bool, hints int, at time.Time) Attempt {
	return att(ContextLearn, ActivitySpell, correct, hints, at)
}
func review(act string, correct bool, at time.Time) Attempt {
	return att(ContextReview, act, correct, 0, at)
}
func relearnS5(correct bool, hints int, at time.Time) Attempt {
	return att(ContextRelearn, ActivitySpell, correct, hints, at)
}

// scheduled returns a mastered word at the given stage, due at due.
func scheduled(stage int, due time.Time) *State {
	return &State{
		WordID: "sheep", UnitID: "u1", HasMasteredOnce: true,
		ReviewStage: ip(stage), NextReviewAt: tp(due),
		LastCorrectAt: tp(t0), FirstMasteredAt: tp(t0),
	}
}

func assertState(t *testing.T, got, want State) {
	t.Helper()
	if !got.equal(want) {
		t.Fatalf("state mismatch\n got: %s\nwant: %s", dump(got), dump(want))
	}
}

func dump(s State) string {
	f := func(p *time.Time) string {
		if p == nil {
			return "nil"
		}
		return p.In(ny).Format(time.RFC3339)
	}
	st := "nil"
	if s.ReviewStage != nil {
		st = string(rune('0' + *s.ReviewStage))
	}
	return "{word=" + s.WordID + " unit=" + s.UnitID +
		" mastered=" + boolStr(s.HasMasteredOnce) + " stage=" + st + " next=" + f(s.NextReviewAt) +
		" relearn=" + boolStr(s.NeedsRelearn) + " lastCorrect=" + f(s.LastCorrectAt) +
		" firstMastered=" + f(s.FirstMasteredAt) + " graduated=" + f(s.GraduatedAt) +
		" lapses=" + string(rune('0'+s.LapseCount)) + "}"
}

func boolStr(b bool) string {
	if b {
		return "T"
	}
	return "F"
}

// ---- Apply

func TestApply(t *testing.T) {
	later := t0.Add(2 * time.Hour)
	overdue := days(t0, -3) // due three days before t0
	graduated := scheduled(5, overdue)
	graduated.ReviewStage = ip(5)
	graduated.NextReviewAt = nil
	graduated.GraduatedAt = tp(days(t0, -1))

	learningInSchedule := &State{WordID: "sheep", UnitID: "u1", ReviewStage: ip(0), NextReviewAt: tp(days(t0, 1))}
	lapsed := scheduled(3, t0)
	lapsed.NeedsRelearn = true
	lapsed.LapseCount = 1
	lapsedNeverMastered := &State{WordID: "sheep", UnitID: "u1", ReviewStage: ip(0), NextReviewAt: tp(t0), NeedsRelearn: true, LapseCount: 1}

	tests := []struct {
		name    string
		in      *State
		a       Attempt
		p       Params
		want    State
		changed bool
	}{
		// ---- learning flow
		{
			name: "S1 view creates learning row", in: nil,
			a:    att(ContextLearn, ActivityView, true, 0, t0),
			want: State{WordID: "sheep", UnitID: "u1"}, changed: true,
		},
		{
			name: "S1 view on existing row is a no-op", in: scheduled(2, t0),
			a:    att(ContextLearn, ActivityView, true, 0, later),
			want: *scheduled(2, t0), changed: false,
		},
		{
			name: "first S5 correct no hints: enters schedule and mastered", in: &State{WordID: "sheep", UnitID: "u1"},
			a: learnS5(true, 0, t0),
			want: State{WordID: "sheep", UnitID: "u1", HasMasteredOnce: true, ReviewStage: ip(0),
				NextReviewAt: tp(days(t0, 1)), LastCorrectAt: tp(t0), FirstMasteredAt: tp(t0)},
			changed: true,
		},
		{
			name: "first S5 correct with hints: enters schedule, still learning", in: &State{WordID: "sheep", UnitID: "u1"},
			a:    learnS5(true, 2, t0),
			want: State{WordID: "sheep", UnitID: "u1", ReviewStage: ip(0), NextReviewAt: tp(days(t0, 1))}, changed: true,
		},
		{
			name: "first S5 wrong: enters schedule, still learning", in: &State{WordID: "sheep", UnitID: "u1"},
			a:    learnS5(false, 0, t0),
			want: State{WordID: "sheep", UnitID: "u1", ReviewStage: ip(0), NextReviewAt: tp(days(t0, 1))}, changed: true,
		},
		{
			name: "S5 without prior row creates the row and schedules", in: nil,
			a: learnS5(true, 0, t0),
			want: State{WordID: "sheep", UnitID: "u1", HasMasteredOnce: true, ReviewStage: ip(0),
				NextReviewAt: tp(days(t0, 1)), LastCorrectAt: tp(t0), FirstMasteredAt: tp(t0)},
			changed: true,
		},
		{
			name: "later learn S5 correct does not reset schedule but masters", in: learningInSchedule,
			a: learnS5(true, 0, days(t0, 5)),
			want: State{WordID: "sheep", UnitID: "u1", HasMasteredOnce: true, ReviewStage: ip(0),
				NextReviewAt: tp(days(t0, 1)), LastCorrectAt: tp(days(t0, 5)), FirstMasteredAt: tp(days(t0, 5))},
			changed: true,
		},
		{
			name: "later learn S5 on advanced stage keeps stage and next time", in: scheduled(3, days(t0, 4)),
			a:    learnS5(false, 0, later),
			want: *scheduled(3, days(t0, 4)), changed: false,
		},
		{
			name: "later learn S5 correct keeps FirstMasteredAt, updates LastCorrectAt", in: scheduled(3, days(t0, 4)),
			a:       learnS5(true, 0, later),
			want:    func() State { s := *scheduled(3, days(t0, 4)); s.LastCorrectAt = tp(later); return s }(),
			changed: true,
		},
		{
			name: "later learn S5 with hints on mastered word: no change", in: scheduled(1, days(t0, 2)),
			a:    learnS5(true, 1, later),
			want: *scheduled(1, days(t0, 2)), changed: false,
		},
		// ---- activities that never touch the state
		{name: "S2 tap ignored", in: nil, a: att(ContextLearn, "S2_tap", true, 0, t0), want: State{}, changed: false},
		{name: "S3 blank ignored", in: learningInSchedule, a: att(ContextLearn, "S3_blank", false, 0, t0), want: *learningInSchedule},
		{name: "S4 assemble ignored", in: learningInSchedule, a: att(ContextLearn, "S4_assemble", true, 0, t0), want: *learningInSchedule},
		{name: "S6 discriminate ignored", in: learningInSchedule, a: att(ContextLearn, "S6_discriminate", false, 0, t0), want: *learningInSchedule},
		{name: "group_quiz flashcard ignored", in: learningInSchedule, a: att(ContextGroupQuiz, "FLASHCARD_self", true, 0, t0), want: *learningInSchedule},
		{name: "group_quiz MC wrong ignored", in: scheduled(2, t0), a: att(ContextGroupQuiz, "MC_meaning_word", false, 0, t0), want: *scheduled(2, t0)},
		{name: "unit_quiz wrong does not set needs_relearn (decisions #23)", in: scheduled(2, t0), a: att(ContextUnitQuiz, "MC_word_meaning", false, 0, t0), want: *scheduled(2, t0)},
		{name: "unit_quiz S5 correct does not advance", in: scheduled(2, t0), a: att(ContextUnitQuiz, ActivitySpell, true, 0, later), want: *scheduled(2, t0)},
		{name: "unit_quiz S5 on new word does not create row", in: nil, a: att(ContextUnitQuiz, ActivitySpell, true, 0, t0), want: State{}},
		{name: "text T1 ignored", in: nil, a: att(ContextLearn, "T1_find", true, 0, t0), want: State{}},
		{name: "review on nil row: no change", in: nil, a: review("MC_listen_spelling", true, t0), want: State{}},
		{name: "review flashcard ignored", in: scheduled(2, t0), a: att(ContextReview, "FLASHCARD_self", false, 0, t0), want: *scheduled(2, t0)},
		{name: "relearn S2 ignored", in: lapsed, a: att(ContextRelearn, "S2_tap", true, 0, t0), want: *lapsed},
		// ---- review
		{
			name: "review correct advances stage 0 -> 1 (+2d)", in: scheduled(0, t0),
			a:       review("MC_listen_spelling", true, t0),
			want:    func() State { s := *scheduled(1, days(t0, 2)); s.LastCorrectAt = tp(t0); return s }(),
			changed: true,
		},
		{
			name: "review S5 correct also advances", in: scheduled(1, t0),
			a:    review(ActivitySpell, true, t0),
			want: *scheduled(2, days(t0, 4)), changed: true,
		},
		{
			name: "review on word not in schedule: no change", in: &State{WordID: "sheep", UnitID: "u1"},
			a: review("MC_meaning_word", true, t0), want: State{WordID: "sheep", UnitID: "u1"},
		},
		{
			name: "review on graduated word: no change (correct)", in: graduated,
			a: review("MC_meaning_word", true, t0), want: *graduated,
		},
		{
			name: "review on graduated word: no change (wrong)", in: graduated,
			a: review("MC_meaning_word", false, t0), want: *graduated,
		},
		{
			name: "review correct on learning word marks mastered", in: learningInSchedule,
			a: review("MC_word_meaning", true, days(t0, 1)),
			want: State{WordID: "sheep", UnitID: "u1", HasMasteredOnce: true, ReviewStage: ip(1),
				NextReviewAt: tp(days(t0, 3)), LastCorrectAt: tp(days(t0, 1)), FirstMasteredAt: tp(days(t0, 1))},
			changed: true,
		},
		{
			name: "review wrong: needs_relearn, lapse++, schedule untouched", in: scheduled(3, t0),
			a:       review("MC_listen_spelling", false, later),
			want:    func() State { s := *scheduled(3, t0); s.NeedsRelearn = true; s.LapseCount = 1; return s }(),
			changed: true,
		},
		{
			name: "second wrong review while lapsed increments lapse again", in: lapsed,
			a:       review("MC_listen_spelling", false, later),
			want:    func() State { s := *lapsed; s.LapseCount = 2; return s }(),
			changed: true,
		},
		{
			name: "correct review on overdue word wakes and advances", in: scheduled(2, overdue),
			a:    review("MC_meaning_word", true, t0),
			want: *scheduled(3, days(t0, 7)), changed: true,
		},
		{
			name: "final stage correct graduates", in: scheduled(5, t0),
			a: review("MC_meaning_word", true, later),
			want: func() State {
				s := *scheduled(5, t0)
				s.NextReviewAt, s.GraduatedAt, s.LastCorrectAt = nil, tp(later), tp(later)
				return s
			}(),
			changed: true,
		},
		{
			name: "final stage wrong does not graduate", in: scheduled(5, t0),
			a:       review("MC_meaning_word", false, later),
			want:    func() State { s := *scheduled(5, t0); s.NeedsRelearn = true; s.LapseCount = 1; return s }(),
			changed: true,
		},
		// ---- relearn
		{
			name: "relearn S5 with hints: stays dormant", in: lapsed,
			a: relearnS5(true, 1, later), want: *lapsed,
		},
		{
			name: "relearn S5 wrong: stays dormant", in: lapsed,
			a: relearnS5(false, 0, later), want: *lapsed,
		},
		{
			name: "relearn S5 on word not needing relearn: no change", in: scheduled(3, t0),
			a: relearnS5(true, 0, later), want: *scheduled(3, t0),
		},
		{
			name: "relearn S5 clean, reset policy -> stage 0, +1d", in: lapsed, p: withPolicy(LapseReset),
			a: relearnS5(true, 0, later),
			want: func() State {
				s := *lapsed
				s.NeedsRelearn, s.ReviewStage, s.NextReviewAt, s.LastCorrectAt = false, ip(0), tp(days(later, 1)), tp(later)
				return s
			}(),
			changed: true,
		},
		{
			name: "relearn S5 clean, step_back policy -> stage-1 with its gap", in: lapsed, p: withPolicy(LapseStepBack),
			a: relearnS5(true, 0, later),
			want: func() State {
				s := *lapsed
				s.NeedsRelearn, s.ReviewStage, s.NextReviewAt, s.LastCorrectAt = false, ip(2), tp(days(later, 4)), tp(later)
				return s
			}(),
			changed: true,
		},
		{
			name: "relearn S5 clean, step_back from stage 0 stays 0", in: lapsedNeverMastered, p: withPolicy(LapseStepBack),
			a: relearnS5(true, 0, later),
			want: State{WordID: "sheep", UnitID: "u1", HasMasteredOnce: true, ReviewStage: ip(0), NextReviewAt: tp(days(later, 1)),
				LastCorrectAt: tp(later), FirstMasteredAt: tp(later), LapseCount: 1},
			changed: true,
		},
		{
			name: "relearn on lapsed word in learn context is not relearn: schedule kept", in: lapsed,
			a:       learnS5(true, 0, later),
			want:    func() State { s := *lapsed; s.LastCorrectAt = tp(later); return s }(),
			changed: true,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			p := tc.p
			if p.ReviewGapsDays == nil {
				p = params()
			}
			var before State
			if tc.in != nil {
				before = tc.in.clone()
			}
			got, changed := Apply(tc.in, tc.a, p)
			if changed != tc.changed {
				t.Errorf("changed = %v, want %v", changed, tc.changed)
			}
			assertState(t, got, tc.want)
			if tc.in != nil && !tc.in.equal(before) {
				t.Errorf("Apply mutated its input: %s", dump(*tc.in))
			}
		})
	}
}

// Every stage's next-review time is the actual review time + that stage's gap.
func TestReviewStageGaps(t *testing.T) {
	p := params()
	// stage reached by the correct review -> expected gap from review time
	wantGap := []int{2, 4, 7, 16, 30} // advancing into stages 1..5
	s, _ := Apply(nil, learnS5(true, 0, t0), p)
	if *s.ReviewStage != 0 || !s.NextReviewAt.Equal(days(t0, 1)) {
		t.Fatalf("after learn: %s", dump(s))
	}
	at := *s.NextReviewAt
	for i, g := range wantGap {
		t.Run("stage "+string(rune('0'+i)), func(t *testing.T) {
			at = at.Add(30 * time.Minute) // reviewed half an hour after due
			next, ch := Apply(&s, review("MC_meaning_word", true, at), p)
			if !ch {
				t.Fatal("expected change")
			}
			if *next.ReviewStage != i+1 {
				t.Fatalf("stage = %d, want %d", *next.ReviewStage, i+1)
			}
			if want := days(at, g); !next.NextReviewAt.Equal(want) {
				t.Fatalf("next = %v, want %v (+%dd)", next.NextReviewAt.In(ny), want, g)
			}
			if StatusOf(&next, at, p) != StatusMastered {
				t.Fatalf("status = %s", StatusOf(&next, at, p))
			}
			s = next
			at = *s.NextReviewAt
		})
	}
	t.Run("final stage graduates", func(t *testing.T) {
		g, ch := Apply(&s, review("MC_meaning_word", true, at), p)
		if !ch || g.GraduatedAt == nil || !g.GraduatedAt.Equal(at) || g.NextReviewAt != nil || *g.ReviewStage != 5 {
			t.Fatalf("not graduated: %s", dump(g))
		}
		if st := StatusOf(&g, at.AddDate(1, 0, 0), p); st != StatusGraduated {
			t.Fatalf("status = %s, want graduated", st)
		}
		if _, ch := Apply(&g, review("MC_meaning_word", false, at.Add(time.Hour)), p); ch {
			t.Fatal("review on graduated word changed state")
		}
	})
}

// Cumulative schedule when every review happens exactly on time: day 1,3,7,14,30,60.
func TestCumulativeScheduleOnTime(t *testing.T) {
	p := params()
	s, _ := Apply(nil, learnS5(true, 0, t0), p)
	wantDay := []int{1, 3, 7, 14, 30, 60}
	for i, d := range wantDay {
		if want := days(t0, d); !s.NextReviewAt.Equal(want) {
			t.Fatalf("review %d due %v, want day %d (%v)", i+1, s.NextReviewAt.In(ny), d, want)
		}
		s, _ = Apply(&s, review("MC_meaning_word", true, *s.NextReviewAt), p)
	}
	if s.GraduatedAt == nil || !s.GraduatedAt.Equal(days(t0, 60)) {
		t.Fatalf("not graduated on day 60: %s", dump(s))
	}
}

// Late reviews shift the whole remaining schedule (顺延).
func TestLateReviewShiftsSchedule(t *testing.T) {
	p := params()
	due := days(t0, 1)
	s := scheduled(0, due)
	late := days(due, 5).Add(3 * time.Hour) // five days and 3h late
	got, _ := Apply(s, review("MC_listen_spelling", true, late), p)
	if want := days(late, 2); !got.NextReviewAt.Equal(want) {
		t.Fatalf("next = %v, want %v (late review + 2d, not due + 2d)", got.NextReviewAt.In(ny), want)
	}
	if days(due, 2).Equal(*got.NextReviewAt) {
		t.Fatal("schedule was not shifted")
	}
}

// Early review (e.g. done in the morning of the due day) also counts from the actual time.
func TestEarlyReviewSameDay(t *testing.T) {
	p := params()
	due := local(2026, 4, 11, 16, 0)
	at := local(2026, 4, 11, 7, 0)
	got, _ := Apply(scheduled(1, due), review("MC_meaning_word", true, at), p)
	if want := local(2026, 4, 15, 7, 0); !got.NextReviewAt.Equal(want) {
		t.Fatalf("next = %v, want %v", got.NextReviewAt.In(ny), want)
	}
}

// Gaps are calendar days in APP_TIMEZONE: across DST the wall-clock time is kept.
func TestGapAcrossDST(t *testing.T) {
	p := params()
	at := local(2026, 3, 7, 18, 0) // Saturday before spring-forward
	s, _ := Apply(nil, learnS5(true, 0, at), p)
	want := local(2026, 3, 8, 18, 0)
	if !s.NextReviewAt.Equal(want) {
		t.Fatalf("next = %v, want %v", s.NextReviewAt.In(ny), want)
	}
	if d := s.NextReviewAt.Sub(at); d != 23*time.Hour {
		t.Fatalf("elapsed = %v, want 23h on the DST day", d)
	}
}

func TestFullLapseCycle(t *testing.T) {
	for _, tc := range []struct {
		policy    string
		wantStage int
		wantGap   int
	}{{LapseReset, 0, 1}, {LapseStepBack, 3, 7}} {
		t.Run(tc.policy, func(t *testing.T) {
			p := withPolicy(tc.policy)
			s := scheduled(4, t0)
			s1, _ := Apply(s, review("MC_listen_spelling", false, t0), p)
			if st := StatusOf(&s1, t0, p); st != StatusDormant {
				t.Fatalf("after wrong review status = %s, want dormant", st)
			}
			s2, ch := Apply(&s1, relearnS5(true, 1, t0.Add(time.Minute)), p)
			if ch || StatusOf(&s2, t0, p) != StatusDormant {
				t.Fatalf("relearn with hint must keep dormant: %s", dump(s2))
			}
			at := t0.Add(2 * time.Minute)
			s3, _ := Apply(&s2, relearnS5(true, 0, at), p)
			if StatusOf(&s3, at, p) != StatusMastered || s3.NeedsRelearn || s3.LapseCount != 1 {
				t.Fatalf("after clean relearn: %s status=%s", dump(s3), StatusOf(&s3, at, p))
			}
			if *s3.ReviewStage != tc.wantStage || !s3.NextReviewAt.Equal(days(at, tc.wantGap)) {
				t.Fatalf("stage/next = %d/%v, want %d/+%dd", *s3.ReviewStage, s3.NextReviewAt.In(ny), tc.wantStage, tc.wantGap)
			}
		})
	}
}

// ---- StatusOf

func TestStatusOf(t *testing.T) {
	p := params()
	due := t0
	boundary := due.Add(p.DormantGrace)
	learning := &State{WordID: "w"}
	learningSched := &State{WordID: "w", ReviewStage: ip(0), NextReviewAt: tp(due)}
	grad := scheduled(5, due)
	grad.NextReviewAt, grad.GraduatedAt = nil, tp(due)
	gradRelearn := grad.clone()
	gradRelearn.NeedsRelearn = true
	relearn := scheduled(2, days(due, 10))
	relearn.NeedsRelearn = true
	noNext := scheduled(2, due)
	noNext.NextReviewAt = nil

	zeroGrace := params()
	zeroGrace.DormantGrace = 0

	tests := []struct {
		name string
		s    *State
		now  time.Time
		p    Params
		want Status
	}{
		{"nil is not_started", nil, due, p, StatusNotStarted},
		{"S1 only is learning", learning, due, p, StatusLearning},
		{"learning in schedule before due", learningSched, due.Add(-time.Hour), p, StatusLearning},
		{"learning in schedule overdue past grace is dormant", learningSched, boundary.Add(time.Nanosecond), p, StatusDormant},
		{"mastered before due", scheduled(2, due), due.Add(-time.Hour), p, StatusMastered},
		{"mastered exactly at due", scheduled(2, due), due, p, StatusMastered},
		{"mastered overdue within grace", scheduled(2, due), due.Add(23 * time.Hour), p, StatusMastered},
		{"exactly at grace boundary is NOT dormant", scheduled(2, due), boundary, p, StatusMastered},
		{"1ns after grace boundary is dormant", scheduled(2, due), boundary.Add(time.Nanosecond), p, StatusDormant},
		{"long overdue is dormant", scheduled(2, due), days(due, 30), p, StatusDormant},
		{"zero grace: exactly at due not dormant", scheduled(2, due), due, zeroGrace, StatusMastered},
		{"zero grace: 1ns after due dormant", scheduled(2, due), due.Add(time.Nanosecond), zeroGrace, StatusDormant},
		{"needs_relearn is dormant even before due", relearn, due, p, StatusDormant},
		{"graduated", grad, days(due, 400), p, StatusGraduated},
		{"graduated wins over needs_relearn", &gradRelearn, due, p, StatusGraduated},
		{"stage set but no next time is not dormant", noNext, days(due, 400), p, StatusMastered},
		{"mastered but not in schedule (defensive)", &State{WordID: "w", HasMasteredOnce: true}, due, p, StatusMastered},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := StatusOf(tc.s, tc.now, tc.p); got != tc.want {
				t.Fatalf("StatusOf = %s, want %s", got, tc.want)
			}
		})
	}
}

// A word dormant because overdue is woken by a correct review: mastered & advanced.
func TestOverdueWakeByCorrectReview(t *testing.T) {
	p := params()
	due := t0
	s := scheduled(1, due)
	now := due.Add(p.DormantGrace + time.Hour)
	if StatusOf(s, now, p) != StatusDormant {
		t.Fatal("precondition: should be dormant")
	}
	got, _ := Apply(s, review("MC_word_meaning", true, now), p)
	if st := StatusOf(&got, now, p); st != StatusMastered {
		t.Fatalf("status = %s, want mastered", st)
	}
	if *got.ReviewStage != 2 || !got.NextReviewAt.Equal(days(now, 4)) {
		t.Fatalf("not advanced: %s", dump(got))
	}
}

// ---- ApplyAll

func TestApplyAll(t *testing.T) {
	p := params()
	tA := t0
	tB := t0.Add(time.Minute)
	tC := days(t0, 1)
	inOrder := []Attempt{
		att(ContextLearn, ActivityView, true, 0, tA),
		learnS5(true, 0, tB),
		review("MC_meaning_word", true, tC),
	}
	want := State{WordID: "sheep", UnitID: "u1", HasMasteredOnce: true, ReviewStage: ip(1),
		NextReviewAt: tp(days(tC, 2)), LastCorrectAt: tp(tC), FirstMasteredAt: tp(tB)}

	t.Run("in order", func(t *testing.T) {
		got, ch := ApplyAll(nil, inOrder, p)
		if !ch {
			t.Fatal("expected change")
		}
		assertState(t, got, want)
	})
	t.Run("reversed input is sorted by At", func(t *testing.T) {
		rev := slices.Clone(inOrder)
		slices.Reverse(rev)
		got, ch := ApplyAll(nil, rev, p)
		if !ch {
			t.Fatal("expected change")
		}
		assertState(t, got, want)
	})
	t.Run("does not mutate the input slice order", func(t *testing.T) {
		rev := slices.Clone(inOrder)
		slices.Reverse(rev)
		ApplyAll(nil, rev, p)
		if !rev[0].At.Equal(tC) {
			t.Fatal("input slice was reordered")
		}
	})
	t.Run("stable for equal times", func(t *testing.T) {
		// wrong review then clean relearn at the same instant: order must be preserved.
		s := scheduled(2, t0)
		atts := []Attempt{review("MC_meaning_word", false, t0), relearnS5(true, 0, t0)}
		got, _ := ApplyAll(s, atts, p)
		if got.NeedsRelearn || *got.ReviewStage != 0 || got.LapseCount != 1 {
			t.Fatalf("stable order violated: %s", dump(got))
		}
		// reversed: relearn first is a no-op, then the wrong review leaves it lapsed.
		slices.Reverse(atts)
		got, _ = ApplyAll(s, atts, p)
		if !got.NeedsRelearn {
			t.Fatalf("expected needs_relearn: %s", dump(got))
		}
	})
	t.Run("no relevant attempts: unchanged", func(t *testing.T) {
		s := scheduled(2, t0)
		got, ch := ApplyAll(s, []Attempt{att(ContextLearn, "S2_tap", true, 0, t0), att(ContextUnitQuiz, "MC_meaning_word", false, 0, t0)}, p)
		if ch {
			t.Fatal("unexpected change")
		}
		assertState(t, got, *s)
	})
	t.Run("empty batch on nil", func(t *testing.T) {
		got, ch := ApplyAll(nil, nil, p)
		if ch {
			t.Fatal("unexpected change")
		}
		assertState(t, got, State{})
	})
	t.Run("result equals sequential Apply", func(t *testing.T) {
		var cur *State
		for _, a := range inOrder {
			n, ch := Apply(cur, a, p)
			if ch {
				cur = &n
			}
		}
		got, _ := ApplyAll(nil, inOrder, p)
		assertState(t, got, *cur)
	})
}

// ---- daily review list

func TestBuildDailyReviewFiltering(t *testing.T) {
	p := params()
	now := local(2026, 4, 10, 9, 0)
	mk := func(id string, stage int, due time.Time) State {
		s := *scheduled(stage, due)
		s.WordID = id
		return s
	}
	grad := mk("graduated", 5, now.Add(-time.Hour))
	grad.NextReviewAt, grad.GraduatedAt = tp(now.Add(-time.Hour)), tp(now.Add(-48*time.Hour)) // defensive: next set but graduated
	relearn := mk("relearn", 1, now.Add(-time.Hour))
	relearn.NeedsRelearn = true
	notSched := State{WordID: "notsched", UnitID: "u1"}
	noNext := mk("nonext", 1, now)
	noNext.NextReviewAt = nil

	states := []State{
		mk("overdue", 1, days(now, -3)),
		mk("earlier-today", 1, local(2026, 4, 10, 1, 0)),
		mk("later-today", 1, local(2026, 4, 10, 23, 59)),
		mk("last-ns-today", 1, local(2026, 4, 11, 0, 0).Add(-time.Nanosecond)),
		mk("midnight-tomorrow", 1, local(2026, 4, 11, 0, 0)), // exclusive end
		mk("tomorrow", 0, local(2026, 4, 11, 9, 0)),
		grad, relearn, notSched, noNext,
	}
	items, total := BuildDailyReview(states, now, p)
	var ids []string
	for _, it := range items {
		ids = append(ids, it.WordID)
	}
	want := []string{"overdue", "earlier-today", "later-today", "last-ns-today"}
	if !slices.Equal(ids, want) {
		t.Fatalf("ids = %v, want %v", ids, want)
	}
	if total != 4 {
		t.Fatalf("total = %d, want 4", total)
	}
	if items[0].UnitID != "u1" || items[0].Stage != 1 || !items[0].DueAt.Equal(days(now, -3)) {
		t.Fatalf("item fields wrong: %+v", items[0])
	}

	rl := RelearnList(states)
	if len(rl) != 1 || rl[0].WordID != "relearn" {
		t.Fatalf("RelearnList = %v", rl)
	}
}

func TestBuildDailyReviewOrdering(t *testing.T) {
	p := params()
	now := local(2026, 4, 10, 9, 0)
	mk := func(id string, stage int, due time.Time) State {
		return State{WordID: id, UnitID: "u1", ReviewStage: ip(stage), NextReviewAt: tp(due)}
	}
	states := []State{
		mk("s2-old", 2, days(now, -10)),
		mk("s0-new", 0, now),
		mk("s1-b", 1, days(now, -1)),
		mk("s0-old", 0, days(now, -5)),
		mk("s1-a", 1, days(now, -1)), // same stage & time as s1-b -> WordID
		mk("s1-older", 1, days(now, -4)),
		mk("s5", 5, days(now, -40)),
	}
	items, total := BuildDailyReview(states, now, p)
	var ids []string
	for _, it := range items {
		ids = append(ids, it.WordID)
	}
	want := []string{"s0-old", "s0-new", "s1-older", "s1-a", "s1-b", "s2-old", "s5"}
	if !slices.Equal(ids, want) || total != len(want) {
		t.Fatalf("ids = %v (total %d), want %v", ids, total, want)
	}
}

func TestBuildDailyReviewTruncation(t *testing.T) {
	now := local(2026, 4, 10, 9, 0)
	var states []State
	for i := range 100 {
		id := string(rune('a'+i/26)) + string(rune('a'+i%26))
		states = append(states, State{WordID: id, ReviewStage: ip(i % 3), NextReviewAt: tp(now.Add(-time.Duration(i) * time.Minute))})
	}
	for _, tc := range []struct {
		cap, wantLen int
	}{{75, 75}, {100, 100}, {150, 100}, {1, 1}, {0, 100}} {
		p := params()
		p.DailyCap = tc.cap
		items, total := BuildDailyReview(states, now, p)
		if len(items) != tc.wantLen || total != 100 {
			t.Fatalf("cap %d: len=%d total=%d, want len=%d total=100", tc.cap, len(items), total, tc.wantLen)
		}
		// the kept items are the head of the full ordering: all stage-0 words come first
		for i := 1; i < len(items); i++ {
			if items[i-1].Stage > items[i].Stage {
				t.Fatalf("cap %d: order broken at %d", tc.cap, i)
			}
		}
	}
	// 100 words, cap 75: stage 0 (34) + stage 1 (33) fully kept, 8 of stage 2.
	p := params()
	items, _ := BuildDailyReview(states, now, p)
	if items[74].Stage != 2 || items[66].Stage != 1 || items[67].Stage != 2 {
		t.Fatalf("unexpected cut: %+v / %+v", items[66], items[74])
	}
	// Words left over are not penalised: their state is untouched and they are due again tomorrow.
	tomorrow := days(now, 1)
	items2, total2 := BuildDailyReview(states, tomorrow, p)
	if total2 != 100 || len(items2) != 75 {
		t.Fatalf("tomorrow: len=%d total=%d", len(items2), total2)
	}
}

func TestBuildDailyReviewTimezone(t *testing.T) {
	p := params()
	mk := func(id string, due time.Time) State {
		return State{WordID: id, ReviewStage: ip(0), NextReviewAt: tp(due)}
	}
	t.Run("DST spring-forward day (23h)", func(t *testing.T) {
		now := local(2026, 3, 8, 8, 0) // 2026-03-08 is the US spring-forward day
		states := []State{
			mk("late-on-dst-day", local(2026, 3, 8, 23, 30)),
			mk("just-after-midnight", local(2026, 3, 9, 0, 30)), // naive start+24h would include this
		}
		items, total := BuildDailyReview(states, now, p)
		if total != 1 || items[0].WordID != "late-on-dst-day" {
			t.Fatalf("items = %+v", items)
		}
		if end := EndOfLocalDay(now, ny); !end.Equal(local(2026, 3, 9, 0, 0)) || end.Sub(local(2026, 3, 8, 0, 0)) != 23*time.Hour {
			t.Fatalf("EndOfLocalDay = %v", end)
		}
	})
	t.Run("DST fall-back day (25h)", func(t *testing.T) {
		now := local(2026, 11, 1, 0, 30) // 2026-11-01 is the US fall-back day
		states := []State{
			mk("late", local(2026, 11, 1, 23, 30)),
			mk("next-day", local(2026, 11, 2, 0, 0)),
		}
		items, total := BuildDailyReview(states, now, p)
		if total != 1 || items[0].WordID != "late" {
			t.Fatalf("items = %+v", items)
		}
		if end := EndOfLocalDay(now, ny); end.Sub(local(2026, 11, 1, 0, 0)) != 25*time.Hour {
			t.Fatalf("EndOfLocalDay = %v", end)
		}
	})
	t.Run("today is local, not UTC", func(t *testing.T) {
		now := time.Date(2026, 11, 28, 3, 0, 0, 0, time.UTC) // = Nov 27 22:00 in New York
		if d := LocalDate(now, ny); d != (Date{2026, 11, 27}) || d.String() != "2026-11-27" {
			t.Fatalf("LocalDate = %v", d)
		}
		if d := LocalDate(now, time.UTC); d != (Date{2026, 11, 28}) {
			t.Fatalf("LocalDate UTC = %v", d)
		}
		states := []State{
			mk("due-nov27-late-local", local(2026, 11, 27, 23, 0)),   // 04:00Z Nov 28: due today in NY
			mk("due-nov28-morning-local", local(2026, 11, 28, 6, 0)), // tomorrow in NY, though "today" in UTC
			mk("due-utc-today-noon", time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)),
		}
		items, total := BuildDailyReview(states, now, p)
		if total != 1 || items[0].WordID != "due-nov27-late-local" {
			t.Fatalf("items = %+v", items)
		}
		pUTC := params()
		pUTC.Location = time.UTC
		_, totalUTC := BuildDailyReview(states, now, pUTC)
		if totalUTC != 3 {
			t.Fatalf("UTC total = %d, want 3", totalUTC)
		}
	})
	t.Run("Date.Midnight", func(t *testing.T) {
		d := Date{2026, 3, 8}
		if !d.Midnight(ny).Equal(local(2026, 3, 8, 0, 0)) {
			t.Fatal("Midnight wrong")
		}
		if !d.Midnight(nil).Equal(time.Date(2026, 3, 8, 0, 0, 0, 0, time.UTC)) {
			t.Fatal("Midnight nil loc wrong")
		}
	})
}

func TestRelearnList(t *testing.T) {
	mk := func(id string, relearn, graduated bool) State {
		s := State{WordID: id, ReviewStage: ip(1), NeedsRelearn: relearn}
		if graduated {
			s.GraduatedAt = tp(t0)
		}
		return s
	}
	got := RelearnList([]State{mk("zebra", true, false), mk("ant", true, false), mk("cat", false, false), mk("dog", true, true)})
	var ids []string
	for _, s := range got {
		ids = append(ids, s.WordID)
	}
	if !slices.Equal(ids, []string{"ant", "zebra"}) {
		t.Fatalf("ids = %v", ids)
	}
	if RelearnList(nil) != nil {
		t.Fatal("expected nil for empty input")
	}
}

// ---- params

func TestDailyCapFrom(t *testing.T) {
	for _, tc := range []struct{ min, sec, want int }{
		{5, 4, 75}, {5, 7, 42}, {1, 60, 1}, {1, 61, 0}, {10, 4, 150}, {5, 0, 0}, {0, 4, 0}, {-1, 4, 0},
	} {
		if got := DailyCapFrom(tc.min, tc.sec); got != tc.want {
			t.Errorf("DailyCapFrom(%d,%d) = %d, want %d", tc.min, tc.sec, got, tc.want)
		}
	}
}

func TestParamsFrom(t *testing.T) {
	base := config.Config{
		ReviewGapsDays:              []int{1, 2, 4, 7, 16, 30},
		LapsePolicy:                 config.LapseStepBack,
		DormantGraceDays:            2,
		DailyReviewMinutes:          5,
		AvgSecondsPerReviewQuestion: 4,
		AppTimezone:                 "America/New_York",
	}
	p, err := ParamsFrom(base)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(p.ReviewGapsDays, base.ReviewGapsDays) || p.LapsePolicy != LapseStepBack ||
		p.DormantGrace != 48*time.Hour || p.DailyCap != 75 || p.Location.String() != "America/New_York" {
		t.Fatalf("params = %+v", p)
	}
	base.ReviewGapsDays[0] = 99
	if p.ReviewGapsDays[0] != 1 {
		t.Fatal("ReviewGapsDays not copied")
	}
	base.ReviewGapsDays[0] = 1

	for name, mut := range map[string]func(*config.Config){
		"bad tz":     func(c *config.Config) { c.AppTimezone = "Mars/Olympus" },
		"bad policy": func(c *config.Config) { c.LapsePolicy = "forget" },
		"empty gaps": func(c *config.Config) { c.ReviewGapsDays = nil },
		"zero gap":   func(c *config.Config) { c.ReviewGapsDays = []int{1, 0} },
		"neg grace":  func(c *config.Config) { c.DormantGraceDays = -1 },
	} {
		c := base
		c.ReviewGapsDays = slices.Clone(base.ReviewGapsDays)
		mut(&c)
		if _, err := ParamsFrom(c); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}

	// Defaults from the real loader map to the spec defaults.
	cfg, err := config.LoadFrom(func(k string) (string, bool) {
		switch k {
		case "DATABASE_URL":
			return "postgres://x", true
		case "SIGNING_KEY":
			return "0123456789abcdef0123456789abcdef", true
		}
		return "", false
	})
	if err != nil {
		t.Fatal(err)
	}
	p, err = ParamsFrom(*cfg)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(p.ReviewGapsDays, []int{1, 2, 4, 7, 16, 30}) || p.LapsePolicy != LapseReset ||
		p.DormantGrace != 24*time.Hour || p.DailyCap != 75 || p.Location.String() != "America/New_York" {
		t.Fatalf("default params = %+v", p)
	}
}

// Shortened REVIEW_GAPS_DAYS after rows were written must not panic.
func TestStageBeyondConfiguredGaps(t *testing.T) {
	p := params()
	p.ReviewGapsDays = []int{1, 2, 4}
	s := scheduled(5, t0) // stage index beyond the new last index
	got, _ := Apply(s, review("MC_meaning_word", true, t0), p)
	if got.GraduatedAt == nil {
		t.Fatalf("expected graduation: %s", dump(got))
	}
	lapsed := scheduled(5, t0)
	lapsed.NeedsRelearn = true
	got, _ = Apply(lapsed, relearnS5(true, 0, t0), withPolicyGaps(LapseStepBack, []int{1, 2, 4}))
	if *got.ReviewStage != 2 || !got.NextReviewAt.Equal(days(t0, 4)) {
		t.Fatalf("expected clamp to last stage: %s", dump(got))
	}
}

func withPolicyGaps(policy string, gaps []int) Params {
	p := withPolicy(policy)
	p.ReviewGapsDays = gaps
	return p
}
