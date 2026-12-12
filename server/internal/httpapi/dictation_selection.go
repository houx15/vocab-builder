package httpapi

import (
	"cmp"
	"context"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// docs/dictation-design.md §2.2. Stable sorting preserves textbook order for
// ties. Lower priority numbers come first; the tie-breaker depends on the band.
type rankedWord struct {
	item     api.DictationItem
	priority int
	order    int64
}

func dictationRank(row db.DictationCandidatesRow, unitIndex int, now time.Time, p mastery.Params) (int, int64) {
	state := toMastery(row.WordState)
	status := mastery.StatusOf(&state, now, p)
	switch {
	case status == mastery.StatusGraduated:
		return 8, 0
	case state.NeedsRelearn:
		return 1, 0
	case status == mastery.StatusDormant:
		return 2, state.NextReviewAt.UnixMicro()
	case status == mastery.StatusLearning:
		return 3, 0
	case row.Mistakes > 0:
		return 4, -row.Mistakes
	case row.Dictated == 0 && state.FirstMasteredAt != nil && !state.FirstMasteredAt.Before(now.AddDate(0, 0, -14)):
		return 5, -int64(unitIndex)
	case state.NextReviewAt != nil && !state.NextReviewAt.After(now.AddDate(0, 0, 3)):
		return 6, state.NextReviewAt.UnixMicro()
	case state.LastCorrectAt != nil:
		return 7, state.LastCorrectAt.UnixMicro()
	default:
		return 7, 0
	}
}

func selectDictationWords(tb *content.Textbook, grants []db.BookGrant, rows []db.DictationCandidatesRow, count int, now time.Time, p mastery.Params) []api.DictationItem {
	books := map[string]bool{}
	for _, g := range grants {
		books[g.BookID] = true
	}
	states := map[string]db.DictationCandidatesRow{}
	for _, r := range rows {
		states[r.WordState.WordID] = r
	}
	var candidates []rankedWord
	seen := map[string]bool{}
	for unitIndex, u := range tb.Units {
		if !books[u.BookID] {
			continue
		}
		for _, w := range u.Words {
			r, ok := states[w.ID]
			if !ok || r.WordState.UnitID != u.ID {
				continue
			}
			key := spelling.Normalize(w.Text)
			if seen[key] {
				continue
			}
			seen[key] = true
			if r.RecentCorrect > 0 {
				continue
			}
			priority, order := dictationRank(r, unitIndex, now, p)
			item := api.DictationItem{WordId: w.ID, UnitId: u.ID, Text: w.Text, Zh: w.Zh, Pos: w.Pos}
			candidates = append(candidates, rankedWord{item, priority, order})
		}
	}
	slices.SortStableFunc(candidates, func(a, b rankedWord) int {
		if a.priority != b.priority {
			return a.priority - b.priority
		}
		return cmp.Compare(a.order, b.order)
	})
	items := make([]api.DictationItem, min(len(candidates), count))
	for i := range items {
		items[i] = candidates[i].item
	}
	return items
}

func saveDictation(ctx context.Context, q *db.Queries, teacher uuid.UUID, d api.Dictation, redoOf *uuid.UUID) error {
	key, err := json.Marshal(d.Words)
	if err != nil {
		return err
	}
	return q.CreateDictation(ctx, db.CreateDictationParams{
		ID: d.Id, TeacherID: teacher, StudentID: d.StudentId, Title: d.Title, Pace: string(d.Pace), Words: key, CreatedAt: d.CreatedAt, DueAt: d.DueAt, RedoOf: redoOf,
	})
}

func (s *Server) CreateDictation(ctx context.Context, req api.CreateDictationRequestObject) (api.CreateDictationResponseObject, error) {
	teacher := mustTeacher(ctx)
	b := req.Body
	title := strings.TrimSpace(b.Title)
	if title == "" || strings.ContainsRune(title, 0) {
		return nil, errBadRequest("请填写听写标题。")
	}
	students, err := s.ownStudents(ctx, b.StudentIds)
	if err != nil {
		return nil, err
	}
	grants, err := s.grantsByStudent(ctx, teacher)
	if err != nil {
		return nil, err
	}
	now := s.now()
	history, err := s.q.DictationCandidates(ctx, db.DictationCandidatesParams{
		StudentIds: b.StudentIds, MistakesSince: now.AddDate(0, 0, -30), Cooldown: now.AddDate(0, 0, -7),
	})
	if err != nil {
		return nil, err
	}
	rows := map[uuid.UUID][]db.DictationCandidatesRow{}
	for _, r := range history {
		id := r.WordState.StudentID
		rows[id] = append(rows[id], r)
	}
	byID := map[uuid.UUID]db.Student{}
	for _, st := range students {
		byID[st.ID] = st
	}
	out := api.DictationList{Items: []api.Dictation{}}
	rng := newRand()
	for _, id := range b.StudentIds {
		st := byID[id]
		tb, ok := s.content.Textbook(st.TextbookID)
		if !ok {
			return nil, errBadRequest("找不到学生的教材。")
		}
		words := selectDictationWords(tb, grants[id], rows[id], b.Count, now, s.mp)
		d := api.Dictation{StudentId: id, DisplayName: st.DisplayName, StudentNumber: st.StudentNumber, Title: title, Pace: b.Pace,
			CreatedAt: now, DueAt: b.DueAt, Status: api.Assigned, Words: words, Verdicts: []api.DictationVerdict{}}
		if !b.Preview {
			if len(words) == 0 {
				return nil, errBadRequest(st.DisplayName + " 目前没有可听写的词。")
			}
			d.Id = uuid.New()
			if b.Shuffle {
				rng.Shuffle(len(words), func(i, j int) { words[i], words[j] = words[j], words[i] })
			}
		}
		out.Items = append(out.Items, d)
	}
	if !b.Preview {
		err = s.tx(ctx, func(q *db.Queries) error {
			for _, d := range out.Items {
				if err := saveDictation(ctx, q, teacher, d, nil); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return api.CreateDictation200JSONResponse(out), nil
}
