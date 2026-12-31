package httpapi

import (
	"context"
	"slices"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

type lexeme struct{ spelling, meaning string }
type bankRecord struct {
	api.BankWord
	events           []api.WordEvent
	recent, mistakes int
}

// A detail lookup accepts any encountered edition of the same spelling + meaning.
// The list streams newest first so its representative ID is playable and two
// later correct answers can clear a miss without waiting for the next review.
func (s *Server) bank(ctx context.Context, detail string) ([]*bankRecord, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	return s.studentBank(ctx, st, detail)
}

func (s *Server) studentBank(ctx context.Context, st db.Student, detail string) ([]*bankRecord, error) {
	grants, err := s.grantsOf(ctx, s.q, st.ID)
	if err != nil {
		return nil, err
	}
	reader := readerBooks{ID: st.ID, Textbook: st.TextbookID}
	for id := range grants {
		reader.Books = append(reader.Books, id)
	}
	banks, err := s.readBanks(ctx, []readerBooks{reader}, s.now(), bankScope{detail: detail})
	if err != nil {
		return nil, err
	}
	records := banks[st.ID]
	leaves := map[lexeme]bool{}
	rows, err := s.pool.Query(ctx, "SELECT spelling,meaning FROM leaf_awards WHERE student_id=$1", st.ID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var k lexeme
		if err := rows.Scan(&k.spelling, &k.meaning); err != nil {
			rows.Close()
			return nil, err
		}
		leaves[k] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	items := make([]*bankRecord, 0, len(records))
	for k, r := range records {
		k.meaning = s.content.LeafMeaning(r.WordId, k.meaning)
		r.HasLeaf = leaves[k]
		items = append(items, r)
	}
	return items, nil
}

type bankView map[lexeme]*bankRecord

// The book and dashboard contracts predate the bank. Adapt their display
// buckets only, without changing any stored state or the review scheduler.
func (view bankView) display(k lexeme, original api.WordStatus) api.WordStatus {
	r := view[k]
	if r == nil {
		return original
	}
	switch r.Status {
	case "mastered":
		if original == api.WordStatusGraduated {
			return original
		}
		return api.WordStatusMastered
	case "tricky":
		return api.WordStatusDormant
	default:
		return api.WordStatusLearning
	}
}

func (s *Server) displayBank(ctx context.Context, st db.Student, grants grantSet, states []db.WordState, now time.Time) (bankView, error) {
	reader := readerBooks{ID: st.ID, Textbook: st.TextbookID}
	for id := range grants {
		reader.Books = append(reader.Books, id)
	}
	banks, err := s.readBanks(ctx, []readerBooks{reader}, now, bankScope{states: states})
	return banks[st.ID], err
}

type bankScope struct {
	states  []db.WordState // reuse states loaded by the book or home page
	detail  string         // a single pupil's history, selected by any edition
	group   *uuid.UUID     // class weak words count answers after joining
	wordIDs []string       // unit grid, including matching editions
}

// readBanks is the common projection for pupil and teacher views. A class
// needs only recent mistakes after joining. A grid loads a whole roster in
// bulk, never one query per pupil. Callers supply their authorised roster.
func (s *Server) readBanks(ctx context.Context, readers []readerBooks, now time.Time, scope bankScope) (map[uuid.UUID]bankView, error) {
	banks := make(map[uuid.UUID]bankView, len(readers))
	ids := make([]uuid.UUID, 0, len(readers))
	byID := map[uuid.UUID]map[string]*db.WordState{}
	access := map[uuid.UUID]readerBooks{}
	for _, r := range readers {
		ids = append(ids, r.ID)
		banks[r.ID] = map[lexeme]*bankRecord{}
		byID[r.ID] = map[string]*db.WordState{}
		access[r.ID] = r
	}
	if len(ids) == 0 {
		return banks, nil
	}
	if scope.group == nil {
		states := scope.states
		if states == nil {
			var err error
			states, err = s.q.ListBankStates(ctx, ids)
			if err != nil {
				return nil, err
			}
		}
		for i := range states {
			st := &states[i]
			byID[st.StudentID][st.WordID] = st
		}
	}
	cutoff := now.Add(-30 * 24 * time.Hour)
	rows, err := s.pool.Query(ctx, `
 SELECT a.student_id,a.unit_id,a.word_id,a.client_ts,a.correct,a.context,
 CASE WHEN $3 AND NOT a.correct AND a.activity IN ('S5_spell','BT_spell') THEN nullif(a.answer,'') END
 FROM attempts a LEFT JOIN student_group_members m ON m.student_id=a.student_id AND m.group_id=$4
 WHERE a.student_id=ANY($1::uuid[]) AND a.word_id IS NOT NULL AND a.client_ts<=$2
 AND ($4::uuid IS NULL OR (a.client_ts >= $5 AND a.client_ts >= m.created_at))
 AND ($6::text[] IS NULL OR a.word_id=ANY($6::text[]))
 AND a.activity NOT IN ('S1_view','T2_view','FLASHCARD_self')
 ORDER BY a.student_id,a.client_ts DESC,a.server_ts DESC,a.id DESC`, ids, now, scope.detail != "", scope.group, cutoff, scope.wordIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var selected *bankRecord
	for rows.Next() {
		var sid uuid.UUID
		var unit, id, kind string
		var ev api.WordEvent
		if err := rows.Scan(&sid, &unit, &id, &ev.OccurredAt, &ev.Correct, &kind, &ev.TypedAnswer); err != nil {
			return nil, err
		}
		u, ok := s.content.PublishedUnit(unit)
		reader := access[sid]
		if !ok || u.TextbookID != reader.Textbook || !slices.Contains(reader.Books, u.BookID) {
			continue
		}
		w, ok := u.HistoryWord(id)
		if !ok {
			continue
		}
		k := lexeme{spelling.Normalize(w.Text), w.Zh}
		r := banks[sid][k]
		if r == nil {
			r = &bankRecord{BankWord: api.BankWord{WordId: id, UnitId: unit, BookId: u.BookID, Text: w.Text, Zh: w.Zh, Pos: w.Pos, Status: "consolidating"}}
			banks[sid][k] = r
		}
		// Newest two scored answers across editions take precedence over current
		// mastery in any one edition. Permanent leaves never set current status.
		if r.recent < 2 && !ev.OccurredAt.Before(cutoff) {
			r.recent++
			if !ev.Correct {
				r.mistakes++
				r.Status = "tricky"
			}
		}
		if state := byID[sid][id]; state != nil {
			if r.Status != "tricky" && countsAsMastered(s.wordStateDTO(state, id, unit, now).Status) {
				r.Status = "mastered"
			}
			if due := state.NextReviewAt; state.GraduatedAt == nil && due != nil && (r.NextReviewAt == nil || due.Before(*r.NextReviewAt)) {
				r.NextReviewAt = due
			}
			delete(byID[sid], id)
		}
		r.FirstLearnedAt = ev.OccurredAt
		r.TotalCount++
		if !ev.Correct {
			r.WrongCount++
		}
		if scope.detail != "" {
			if id == scope.detail {
				selected = r
			}
			ev.Kind = api.WordEventKind(kind)
			switch ev.Kind {
			case "group_quiz", "unit_quiz":
				ev.Kind = "quiz"
			case "relearn":
				ev.Kind = "learn"
			}
			r.events = append(r.events, ev)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if scope.detail != "" {
		if selected == nil {
			return nil, errNotFound("单词")
		}
		banks[ids[0]] = map[lexeme]*bankRecord{{spelling.Normalize(selected.Text), selected.Zh}: selected}
	}
	return banks, nil
}

func (s *Server) GetWordBank(ctx context.Context, _ api.GetWordBankRequestObject) (api.GetWordBankResponseObject, error) {
	records, err := s.bank(ctx, "")
	if err != nil {
		return nil, err
	}
	out := api.WordBank{Items: make([]api.BankWord, 0, len(records))}
	out.Summary = bankSummary(records)
	for _, r := range records {
		out.Items = append(out.Items, r.BankWord)
	}
	sort.Slice(out.Items, func(i, j int) bool {
		a, b := out.Items[i], out.Items[j]
		if a.FirstLearnedAt.Equal(b.FirstLearnedAt) {
			return a.WordId < b.WordId
		}
		return a.FirstLearnedAt.After(b.FirstLearnedAt)
	})
	return api.GetWordBank200JSONResponse(out), nil
}

func (s *Server) GetWordHistory(ctx context.Context, req api.GetWordHistoryRequestObject) (api.GetWordHistoryResponseObject, error) {
	records, err := s.bank(ctx, req.WordId)
	if err != nil {
		return nil, err
	}
	r := records[0]
	return api.GetWordHistory200JSONResponse{FirstLearnedAt: r.FirstLearnedAt, NextReviewAt: r.NextReviewAt, TotalAttempts: r.TotalCount, CorrectCount: r.TotalCount - r.WrongCount, WrongCount: r.WrongCount, Events: r.events}, nil
}

func bankSummary(records []*bankRecord) (summary api.BankSummary) {
	summary.Total = len(records)
	for _, r := range records {

		switch r.Status {
		case "tricky":
			summary.Tricky++
		case "mastered":
			summary.Mastered++
		default:
			summary.Consolidating++
		}
	}
	return summary
}
