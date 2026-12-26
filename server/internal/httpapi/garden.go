package httpapi

import (
	"context"
	"time"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/spelling"
)

// Keep the same lexical identity as the book progress bar, across all editions.
// A lapse, a later hint or loss of access never reverses an award.
func (s *Server) awardLeaf(ctx context.Context, q *db.Queries, student uuid.UUID, unit, word string, earned time.Time) error {
	u, ok := s.content.Unit(unit)
	if !ok {
		return nil
	}
	w, ok := u.Word(word)
	if !ok {
		return nil
	}
	return q.AwardLeaf(ctx, db.AwardLeafParams{StudentID: student, UnitID: unit, Spelling: spelling.Normalize(w.Text), Meaning: w.Zh, EarnedAt: earned})
}

func (s *Server) backfillLeaves(ctx context.Context) error {
	// Rerunnable: an unavailable edition may be restored on a later startup.
	rows, err := s.q.ListMasteredForLeaves(ctx)
	if err != nil {
		return err
	}
	return s.tx(ctx, func(q *db.Queries) error {
		for _, w := range rows {
			if err := s.awardLeaf(ctx, q, w.StudentID, w.UnitID, w.WordID, w.EarnedAt); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Server) SetSprout(ctx context.Context, req api.SetSproutRequestObject) (api.SetSproutResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	_, err = s.pool.Exec(ctx, "INSERT INTO student_sprouts(student_id,kind) VALUES($1,$2) ON CONFLICT(student_id) DO UPDATE SET kind=excluded.kind", st.ID, string(req.Body.SproutKind))
	return api.SetSprout204Response{}, err
}

const gardenSQL = `
WITH activity(at) AS (
 SELECT client_ts FROM attempts WHERE student_id=$1 AND context<>'dictation' AND activity NOT IN ('S1_view','FLASHCARD')
 UNION ALL SELECT occurred_at FROM reading_receipts WHERE student_id=$1
 UNION ALL SELECT submitted_at FROM dictations WHERE student_id=$1 AND submitted_at IS NOT NULL
 UNION ALL SELECT completed_at FROM unit_progress WHERE student_id=$1 AND completed_at IS NOT NULL
), days AS (
 SELECT DISTINCT (at AT TIME ZONE $2)::date AS d FROM activity WHERE at<=$3
), streak AS (
 SELECT d, max(d) OVER () - d AS age,row_number() OVER(ORDER BY d DESC)-1 AS n FROM days
)
SELECT (SELECT count(*) FROM leaf_awards WHERE student_id=$1),
 (SELECT kind FROM student_sprouts WHERE student_id=$1),
 count(*),to_char(max(d),'YYYY-MM-DD'),
 CASE WHEN max(d)>=($3::timestamptz AT TIME ZONE $2)::date-1 THEN count(*) FILTER(WHERE age=n) ELSE 0 END,
 greatest(0,($3::timestamptz AT TIME ZONE $2)::date-max(d)-1)
FROM streak`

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
	err = s.pool.QueryRow(ctx, gardenSQL, st.ID, s.mp.Location.String(), s.now()).Scan(&out.Leaves, &out.SproutKind, &out.Days, &out.LastDay, &out.Streak, &missed)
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
	for _, threshold := range []int{100, 300, 500, 800, 1000} {
		if out.Leaves >= threshold {
			out.Stage++
		}
	}
	return api.GetGarden200JSONResponse(out), nil
}
