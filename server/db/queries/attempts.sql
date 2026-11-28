-- name: InsertAttempt :execrows
-- Returns 0 when the attempt id was already stored (idempotent re-upload).
INSERT INTO attempts (
  id, student_id, word_id, unit_id, context, activity, correct, hints_used,
  error_block_index, error_grapheme, answer, response_ms, client_ts
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
)
ON CONFLICT (id) DO NOTHING;

-- name: ListRecentAttempts :many
SELECT * FROM attempts WHERE student_id = $1 ORDER BY client_ts DESC LIMIT $2;

-- name: ListSpellingAttemptsSince :many
-- Inputs for personalised-blanking error stats (decisions.md #13).
SELECT word_id, unit_id, correct, error_grapheme FROM attempts
WHERE student_id = $1 AND client_ts >= $2 AND word_id IS NOT NULL
  AND activity IN ('S3_blank', 'S4_assemble', 'S5_spell', 'MC_listen_spelling');
