package mastery

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

// ReviewItem is one entry of a daily review list (SPEC 7.3).
type ReviewItem struct {
	WordID, UnitID string
	Stage          int
	DueAt          time.Time
}

// Date is a civil (calendar) date in the app timezone; it is the
// daily_reviews.review_date key.
type Date struct {
	Year  int
	Month time.Month
	Day   int
}

// String formats the date as YYYY-MM-DD (the SQL date literal).
func (d Date) String() string { return fmt.Sprintf("%04d-%02d-%02d", d.Year, d.Month, d.Day) }

// Midnight returns the start of the date in loc.
func (d Date) Midnight(loc *time.Location) time.Time {
	if loc == nil {
		loc = time.UTC
	}
	return time.Date(d.Year, d.Month, d.Day, 0, 0, 0, 0, loc)
}

// LocalDate returns the calendar date of now in loc (nil = UTC).
func LocalDate(now time.Time, loc *time.Location) Date {
	if loc == nil {
		loc = time.UTC
	}
	y, m, d := now.In(loc).Date()
	return Date{Year: y, Month: m, Day: d}
}

// EndOfLocalDay returns the next local midnight after now (exclusive end of
// today). time.Date normalises the day overflow and handles DST days of 23 or
// 25 hours.
func EndOfLocalDay(now time.Time, loc *time.Location) time.Time {
	d := LocalDate(now, loc)
	return time.Date(d.Year, d.Month, d.Day+1, 0, 0, 0, 0, d.Midnight(loc).Location())
}

// IsDueToday reports whether s belongs on today's review list: in the
// schedule, not graduated, not waiting for relearning (those go to the
// relearn list), and due before the end of the local day of now.
func IsDueToday(s State, now time.Time, p Params) bool {
	return s.ReviewStage != nil && s.GraduatedAt == nil && !s.NeedsRelearn &&
		s.NextReviewAt != nil && s.NextReviewAt.Before(EndOfLocalDay(now, p.Location))
}

// BuildDailyReview builds today's review list (SPEC 7.3): due words sorted by
// stage ascending, then most overdue first, then WordID; truncated to
// p.DailyCap (<= 0 means no cap). totalDue is the count before truncation.
func BuildDailyReview(states []State, now time.Time, p Params) (items []ReviewItem, totalDue int) {
	for _, s := range states {
		if IsDueToday(s, now, p) {
			items = append(items, ReviewItem{WordID: s.WordID, UnitID: s.UnitID, Stage: *s.ReviewStage, DueAt: *s.NextReviewAt})
		}
	}
	slices.SortFunc(items, func(a, b ReviewItem) int {
		if a.Stage != b.Stage {
			return a.Stage - b.Stage
		}
		if c := a.DueAt.Compare(b.DueAt); c != 0 {
			return c
		}
		return strings.Compare(a.WordID, b.WordID)
	})
	totalDue = len(items)
	if p.DailyCap > 0 && len(items) > p.DailyCap {
		items = items[:p.DailyCap]
	}
	return items, totalDue
}

// RelearnList returns the words waiting for the shortened relearning flow
// (NeedsRelearn and not graduated), sorted by WordID.
func RelearnList(states []State) []State {
	var out []State
	for _, s := range states {
		if s.NeedsRelearn && s.GraduatedAt == nil {
			out = append(out, s.clone())
		}
	}
	slices.SortFunc(out, func(a, b State) int { return strings.Compare(a.WordID, b.WordID) })
	return out
}
