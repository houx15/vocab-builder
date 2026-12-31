package httpapi

import (
	"context"
	"sort"
	"strings"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
)

type answerEvent struct {
	ID, Word, Answer, Unit string
	MS                     *int64
	Correct                bool
}
type wordSummary struct {
	api.TaskMistake
	spellings map[string]int
	pupils    map[uuid.UUID]bool
}
type studyTotals struct {
	seen    map[string]bool
	words   map[[2]string]*wordSummary
	leaves  map[string]bool
	correct int
	ms      *int64
}

func newTotals() *studyTotals {
	return &studyTotals{leaves: map[string]bool{}, seen: map[string]bool{}, words: map[[2]string]*wordSummary{}}
}

func (a *studyTotals) add(s *Server, unit string, student uuid.UUID, e answerEvent) {
	if a.seen[e.ID] {
		return
	}
	a.seen[e.ID] = true
	if e.Unit != "" {
		unit = e.Unit
	}
	k := [2]string{unit, e.Word}
	w := a.words[k]
	if w == nil {
		w = &wordSummary{TaskMistake: api.TaskMistake{UnitId: unit, WordId: e.Word, StudentIds: []uuid.UUID{}, Spellings: []string{}}, spellings: map[string]int{}, pupils: map[uuid.UUID]bool{}}
		if u, ok := s.content.Unit(unit); ok {
			if word, ok := u.HistoryWord(e.Word); ok {
				w.Word = word.Text
				w.Meaning = word.Zh
			}
		}
		a.words[k] = w
	}
	w.Attempts++
	if e.MS != nil {
		if a.ms == nil {
			a.ms = new(int64)
		}
		*a.ms += *e.MS
	}
	if e.Correct {
		a.correct++
		return
	}
	w.Errors++
	if !w.pupils[student] {
		w.StudentIds = append(w.StudentIds, student)
		w.pupils[student] = true
	}
	if answer := strings.TrimSpace(e.Answer); answer != "" {
		w.spellings[answer]++
	}
}

func (a *studyTotals) summary() api.StudyStats {
	out := api.StudyStats{Leaves: len(a.leaves), ResponseMs: a.ms, Words: []api.TaskMistake{}, WrongWords: []api.TaskMistake{}}
	if len(a.seen) > 0 {
		pct := 100 * float64(a.correct) / float64(len(a.seen))
		out.Accuracy = &pct
	}
	for _, w := range a.words {
		for spelling := range w.spellings {
			w.Spellings = append(w.Spellings, spelling)
		}
		sort.Slice(w.Spellings, func(i, j int) bool {
			x, y := w.Spellings[i], w.Spellings[j]
			if w.spellings[x] == w.spellings[y] {
				return x < y
			}
			return w.spellings[x] > w.spellings[y]
		})
		w.Spellings = w.Spellings[:min(3, len(w.Spellings))]
		out.Words = append(out.Words, w.TaskMistake)
	}
	sort.Slice(out.Words, func(i, j int) bool {
		x, y := out.Words[i], out.Words[j]
		if x.Errors != y.Errors {
			return x.Errors > y.Errors
		}
		if x.UnitId != y.UnitId {
			return x.UnitId < y.UnitId
		}
		return x.WordId < y.WordId
	})
	for _, w := range out.Words {
		if w.Errors > 0 {
			out.WrongWords = append(out.WrongWords, w)
		}
	}
	return out
}

func (s *Server) attendance(ctx context.Context, out *api.TaskOverview) error {
	rows, err := s.pool.Query(ctx, learningCalendar+`student_id IN (SELECT id FROM students WHERE teacher_id=$1 AND deleted_at IS NULL)
 ) SELECT s.id,c.checked_in_at IS NOT NULL,`+missedDays+` AS missed,max(d) IS NULL
 FROM students s LEFT JOIN days ON days.student_id=s.id
 LEFT JOIN student_checkins c ON c.student_id=s.id AND c.teacher_id=s.teacher_id AND c.local_day=($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
 WHERE s.teacher_id=$1 AND s.deleted_at IS NULL GROUP BY s.id,c.checked_in_at ORDER BY missed DESC,s.id`, mustTeacher(ctx), s.now())
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var pupil api.InactiveStudent
		var checked bool
		if err := rows.Scan(&pupil.StudentId, &checked, &pupil.MissedDays, &pupil.NeverStarted); err != nil {
			return err
		}
		if checked {
			out.CheckedIn = append(out.CheckedIn, pupil.StudentId)
		}
		if pupil.MissedDays >= 3 {
			out.Inactive = append(out.Inactive, pupil)
		}
	}
	return rows.Err()
}
