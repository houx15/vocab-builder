package mastery

import "time"

// AddDays returns the date n days later (n may be negative).
func (d Date) AddDays(n int) Date {
	t := time.Date(d.Year, d.Month, d.Day+n, 12, 0, 0, 0, time.UTC)
	return Date{Year: t.Year(), Month: t.Month(), Day: t.Day()}
}

// Before reports whether d is an earlier calendar day than o.
func (d Date) Before(o Date) bool {
	if d.Year != o.Year {
		return d.Year < o.Year
	}
	if d.Month != o.Month {
		return d.Month < o.Month
	}
	return d.Day < o.Day
}

// ReviewListItem is one word on a generated daily review list.
type ReviewListItem struct {
	Date      Date      // the list's day
	DueAt     time.Time // when the word became due (next_review_at at generation)
	Completed bool
}

// DayStatus values.
const (
	DayDone    = "done"    // the day's list was finished
	DayPartial = "partial" // the list was opened but not finished
	DayMissed  = "missed"  // words were due but the child never opened the review
	DayToday   = "today"   // today, not finished yet
)

// ReviewDay is one calendar day that had review work.
type ReviewDay struct {
	Date      Date
	Planned   int // words due that day
	Completed int
	Status    string
}

// ReviewCalendar reconstructs, for the last `days` calendar days up to today, which days had
// review work and whether it was done. Daily lists only exist for days the child opened the
// app, so skipped days are recovered from due dates: a word that became due on D and was next
// listed on L was "missed" on every day from D up to L-1. `pendingDue` are due dates of words
// that are due now but not on today's list yet (child hasn't opened today, or was away).
// Days with nothing due are omitted. Result is oldest first.
func ReviewCalendar(items []ReviewListItem, pendingDue []time.Time, today Date, days int, loc *time.Location) []ReviewDay {
	type agg struct{ planned, completed int }
	lists := map[Date]*agg{}
	for _, it := range items {
		a := lists[it.Date]
		if a == nil {
			a = &agg{}
			lists[it.Date] = a
		}
		a.planned++
		if it.Completed {
			a.completed++
		}
	}
	missed := map[Date]int{}
	start := today.AddDays(-(days - 1))
	markGap := func(from, until Date) { // [from, until)
		if from.Before(start) {
			from = start
		}
		for d := from; d.Before(until); d = d.AddDays(1) {
			if lists[d] == nil {
				missed[d]++
			}
		}
	}
	for _, it := range items {
		markGap(LocalDate(it.DueAt, loc), it.Date)
	}
	dueToday := 0
	for _, due := range pendingDue {
		markGap(LocalDate(due, loc), today)
		dueToday++
	}
	var out []ReviewDay
	for d := start; !today.Before(d); d = d.AddDays(1) {
		switch a := lists[d]; {
		case a != nil:
			st := DayDone
			if a.completed < a.planned {
				st = DayPartial
				if d == today {
					st = DayToday
				}
			}
			out = append(out, ReviewDay{Date: d, Planned: a.planned, Completed: a.completed, Status: st})
		case d == today && dueToday > 0:
			out = append(out, ReviewDay{Date: d, Planned: dueToday, Status: DayToday})
		case missed[d] > 0:
			out = append(out, ReviewDay{Date: d, Planned: missed[d], Status: DayMissed})
		}
	}
	return out
}
