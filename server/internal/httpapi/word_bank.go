package httpapi

import (
	"context"
	"sort"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

type lexeme struct{ spelling, meaning string }
type bankRecord struct {
	api.BankWord
	events []api.WordEvent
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
	states, err := s.q.ListWordStatesForStudent(ctx, st.ID)
	if err != nil {
		return nil, err
	}
	byID := map[string]*db.WordState{}
	for i := range states {
		byID[states[i].WordID] = &states[i]
	}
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
	now := s.now()
	rows, err = s.pool.Query(ctx, `
 SELECT unit_id,word_id,client_ts,correct,context,
 CASE WHEN NOT correct AND activity IN ('S5_spell','BT_spell') THEN nullif(answer,'') END
 FROM attempts WHERE student_id=$1 AND word_id IS NOT NULL AND client_ts<=$2
 AND activity NOT IN ('S1_view','T2_view','FLASHCARD_self')
 ORDER BY client_ts DESC,server_ts DESC,id DESC`, st.ID, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := map[lexeme]*bankRecord{}
	var selected *bankRecord
	for rows.Next() {
		var unit, id string
		var ev api.WordEvent
		var kind string
		if err := rows.Scan(&unit, &id, &ev.OccurredAt, &ev.Correct, &kind, &ev.TypedAnswer); err != nil {
			return nil, err
		}
		u, ok := s.studentUnit(st, grants, unit)
		if !ok {
			continue
		}
		w, ok := u.Word(id)
		if !ok {
			continue
		}
		k := lexeme{spelling.Normalize(w.Text), w.Zh}
		r := records[k]
		if r == nil {
			r = &bankRecord{BankWord: api.BankWord{WordId: id, UnitId: unit, BookId: u.BookID, Text: w.Text, Zh: w.Zh, Pos: w.Pos, HasLeaf: leaves[k], Status: "consolidating"}}
			records[k] = r
		}
		// Keep the newest playable edition, but carry mastery and the earliest
		// active review from every edition of this spelling and meaning.
		if state := byID[id]; state != nil {
			if countsAsMastered(s.wordStateDTO(state, id, unit, now).Status) && r.Status != "tricky" {
				r.Status = "mastered"
			}
			if due := state.NextReviewAt; state.GraduatedAt == nil && due != nil && (r.NextReviewAt == nil || due.Before(*r.NextReviewAt)) {
				r.NextReviewAt = due
			}
			delete(byID, id)
		}
		r.FirstLearnedAt = ev.OccurredAt
		r.TotalCount++
		if !ev.Correct {
			r.WrongCount++
			if r.TotalCount <= 2 && !ev.OccurredAt.Before(now.AddDate(0, 0, -30)) {
				r.Status = "tricky"
			}
		}
		if detail != "" {
			if id == detail {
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
	if detail != "" {
		if selected == nil {
			return nil, errNotFound("单词")
		}
		return []*bankRecord{selected}, nil
	}
	items := make([]*bankRecord, 0, len(records))
	for _, r := range records {
		items = append(items, r)
	}
	return items, nil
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
