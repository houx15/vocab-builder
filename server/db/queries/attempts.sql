-- name: InsertAttempt :execrows
-- Returns 0 when the attempt id was already stored (idempotent re-upload).
INSERT INTO attempts (
  id, student_id, word_id, unit_id, context, activity, correct, hints_used,
  error_block_index, error_grapheme, answer, response_ms, client_ts
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
)
ON CONFLICT (id) DO NOTHING;

-- name: ListWordStatesForUnit :many
SELECT * FROM word_states WHERE student_id = $1 AND unit_id = $2;
