package httpapi

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Keep the same lexical identity as the book progress bar, across all editions.
// A lapse, a later hint or loss of access never reverses an award.
func (s *Server) awardLeaf(ctx context.Context, q *db.Queries, student uuid.UUID, unit, word string, earned time.Time, selfChecked bool) error {
	u, ok := s.content.Unit(unit)
	if !ok {
		return nil
	}
	w, ok := u.HistoryWord(word)
	if !ok {
		return nil
	}
	return q.AwardLeaf(ctx, db.AwardLeafParams{StudentID: student, UnitID: unit, Spelling: spelling.Normalize(w.Text), Meaning: s.content.LeafMeaning(w.ID, w.Zh), EarnedAt: earned, SelfChecked: selfChecked})
}

func (s *Server) backfillLeaves(ctx context.Context) error {
	// Resolve lexical identities once per pack, not once per student's word.
	var units, ids, spellings, meanings []string
	for _, id := range s.content.TextbookIDs() {
		tb, ok := s.content.Textbook(id)
		if !ok {
			continue
		}
		for _, u := range tb.Units {
			for _, w := range u.Words {
				units = append(units, u.ID)
				ids = append(ids, w.ID)
				spellings = append(spellings, spelling.Normalize(w.Text))
				meanings = append(meanings, s.content.LeafMeaning(w.ID, w.Zh))
			}
		}
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO leaf_awards(student_id,unit_id,spelling,meaning,earned_at,proven_at)
 SELECT w.student_id,w.unit_id,c.spelling,c.meaning,coalesce(w.first_mastered_at,w.updated_at),coalesce(w.first_mastered_at,w.updated_at)
 FROM word_states w JOIN unnest($1::text[],$2::text[],$3::text[],$4::text[]) AS c(unit_id,word_id,spelling,meaning)
 USING(unit_id,word_id)
 WHERE w.has_mastered_once AND NOT EXISTS (SELECT 1 FROM leaf_awards l
 WHERE l.student_id=w.student_id AND l.spelling=c.spelling AND l.meaning=c.meaning)
 ORDER BY 5,w.word_id ON CONFLICT DO NOTHING`, units, ids, spellings, meanings)
	return err
}

func (s *Server) SetSprout(ctx context.Context, req api.SetSproutRequestObject) (api.SetSproutResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body.Replace != nil && *req.Body.Replace {
		_, err = s.pool.Exec(ctx, "INSERT INTO student_sprouts(student_id,kind) VALUES($1,$2) ON CONFLICT(student_id) DO UPDATE SET kind=excluded.kind", st.ID, string(req.Body.SproutKind))
		return api.SetSprout204Response{}, err
	}
	// First-time seed choice refuses to overwrite an already-chosen sprout (Codex 7).
	var chosen string
	err = s.pool.QueryRow(ctx, "INSERT INTO student_sprouts(student_id,kind) VALUES($1,$2) ON CONFLICT(student_id) DO NOTHING RETURNING kind", st.ID, string(req.Body.SproutKind)).Scan(&chosen)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errConflict("sprout_already_chosen", "你已经选过小芽啦，想换一颗请去收集册里点「换一颗芽」。")
	}
	return api.SetSprout204Response{}, err
}

// Both dashboards use the same event filter and complete calendar-day boundary.
const heardEvents = `
 SELECT student_id,unit_id,played_at AS occurred_at FROM task_sentence_plays
 UNION ALL SELECT student_id,unit_id,played_at FROM self_sentence_plays`

const learningCalendar = `
WITH days AS (
 SELECT DISTINCT student_id,(occurred_at AT TIME ZONE 'Asia/Shanghai')::date AS d
 FROM (SELECT student_id,occurred_at FROM learning_events
 UNION ALL SELECT student_id,occurred_at FROM (` + heardEvents + `) heard) events WHERE occurred_at<=$2 AND `
const missedDays = `greatest(0,($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date-
 coalesce(max(d),(s.created_at AT TIME ZONE 'Asia/Shanghai')::date)-1)`

const gardenSQL = learningCalendar + `student_id=$1
), streak AS (
 SELECT d, max(d) OVER () - d AS age,row_number() OVER(ORDER BY d DESC)-1 AS n FROM days
)
SELECT (SELECT count(*) FROM leaf_awards WHERE student_id=$1),
 (SELECT kind FROM student_sprouts WHERE student_id=$1),
 count(d),to_char(max(d),'YYYY-MM-DD'),
 CASE WHEN max(d)>=($2::timestamptz AT TIME ZONE 'Asia/Shanghai')::date-1 THEN count(*) FILTER(WHERE age=n) ELSE 0 END,
 ` + missedDays + `
FROM students s LEFT JOIN streak ON true WHERE s.id=$1 GROUP BY s.id`

func (s *Server) GetGarden(ctx context.Context, _ api.GetGardenRequestObject) (api.GetGardenResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	out := api.Garden{Companion: "peach"}
	if st.Companion != nil {
		out.Companion = *st.Companion
	}
	var missed int
	err = s.pool.QueryRow(ctx, gardenSQL, st.ID, s.now()).Scan(&out.Leaves, &out.SproutKind, &out.Days, &out.LastDay, &out.Streak, &missed)
	if err != nil {
		return nil, err
	}
	out.Mood = "well"
	if missed >= 3 {
		out.Drooping = true
		out.Mood = "wilting"
	} else if missed > 0 {
		out.Mood = "thirsty"
	}
	out.Stage = sproutStage(out.Leaves)
	return api.GetGarden200JSONResponse(out), nil
}

func sproutStage(leaves int) int {
	stage := 0
	for _, threshold := range []int{100, 300, 500, 800, 1000} {
		if leaves >= threshold {
			stage++
		}
	}
	return stage
}
