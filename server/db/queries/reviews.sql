-- name: ListDailyReview :many
SELECT * FROM daily_reviews WHERE student_id = $1 AND review_date = $2 ORDER BY position;

-- name: InsertDailyReviewItem :exec
INSERT INTO daily_reviews (student_id, review_date, word_id, unit_id, position, review_stage, due_at, total_due)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
ON CONFLICT DO NOTHING;

-- name: CompleteDailyReviewItem :exec
UPDATE daily_reviews SET completed_at = $4
WHERE student_id = $1 AND review_date = $2 AND word_id = $3 AND completed_at IS NULL;

-- name: ReviewHistory :many
SELECT review_date, count(*)::int AS planned, count(completed_at)::int AS completed
FROM daily_reviews WHERE student_id = $1
GROUP BY review_date ORDER BY review_date DESC LIMIT $2;
