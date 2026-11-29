package mastery

import (
	"testing"
	"time"
)

func TestReviewCalendar(t *testing.T) {
	loc, _ := time.LoadLocation("America/New_York")
	at := func(d Date) time.Time { return d.Midnight(loc).Add(15 * time.Hour) }
	today := Date{2026, 12, 10}
	d := func(n int) Date { return today.AddDays(n) }
	items := []ReviewListItem{
		// day -5: list opened and finished (2 words)
		{Date: d(-5), DueAt: at(d(-5)), Completed: true},
		{Date: d(-5), DueAt: at(d(-6)), Completed: true},
		// word due on day -3, child came back only on day -1 (missed -3 and -2), did not finish
		{Date: d(-1), DueAt: at(d(-3)), Completed: false},
		{Date: d(-1), DueAt: at(d(-1)), Completed: true},
	}
	// a word due yesterday is still pending today (no list today yet)
	got := ReviewCalendar(items, []time.Time{at(d(-1))}, today, 30, loc)
	want := []ReviewDay{
		{Date: d(-6), Planned: 1, Status: DayMissed}, // the second -5 word was already due on -6
		{Date: d(-5), Planned: 2, Completed: 2, Status: DayDone},
		{Date: d(-3), Planned: 1, Status: DayMissed},
		{Date: d(-2), Planned: 1, Status: DayMissed},
		{Date: d(-1), Planned: 2, Completed: 1, Status: DayPartial},
		{Date: d(0), Planned: 1, Status: DayToday},
	}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("day %d: got %+v want %+v", i, got[i], want[i])
		}
	}
}

func TestReviewCalendarWindowAndEmpty(t *testing.T) {
	today := Date{2027, 1, 28}
	if got := ReviewCalendar(nil, nil, today, 30, time.UTC); len(got) != 0 {
		t.Fatalf("no work → no days, got %+v", got)
	}
	// overdue for 58 days: only the last 29 days before today are missed, today is pending
	due := today.AddDays(-58).Midnight(time.UTC)
	got := ReviewCalendar(nil, []time.Time{due}, today, 30, time.UTC)
	if len(got) != 30 || got[0].Status != DayMissed || got[0].Date != today.AddDays(-29) || got[29].Status != DayToday {
		t.Fatalf("got %d days: first %+v last %+v", len(got), got[0], got[len(got)-1])
	}
	if (Date{2026, 12, 31}).AddDays(1) != (Date{2027, 1, 1}) {
		t.Fatal("AddDays across year")
	}
}
