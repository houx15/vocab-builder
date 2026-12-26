-- name: ListWordStatesForUnit :many
SELECT * FROM word_states WHERE student_id = $1 AND unit_id = $2;

-- name: ListWordStatesForStudent :many
SELECT * FROM word_states WHERE student_id = $1;

-- name: GetWordStatesForUpdate :many
SELECT * FROM word_states WHERE student_id = $1 AND word_id = ANY(@word_ids::text[]) FOR UPDATE;

-- name: UpsertWordState :one
INSERT INTO word_states (student_id, word_id, unit_id, has_mastered_once, review_stage, next_review_at,
  needs_relearn, last_correct_at, first_mastered_at, graduated_at, lapse_count, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
ON CONFLICT (student_id, word_id) DO UPDATE SET
  has_mastered_once = EXCLUDED.has_mastered_once,
  review_stage = EXCLUDED.review_stage,
  next_review_at = EXCLUDED.next_review_at,
  needs_relearn = EXCLUDED.needs_relearn,
  last_correct_at = EXCLUDED.last_correct_at,
  first_mastered_at = EXCLUDED.first_mastered_at,
  graduated_at = EXCLUDED.graduated_at,
  lapse_count = EXCLUDED.lapse_count,
  updated_at = now()
RETURNING *;

-- name: ListWordStatesForTeacherUnit :many
SELECT ws.* FROM word_states ws
JOIN students s ON s.id = ws.student_id
WHERE s.teacher_id = $1 AND s.deleted_at IS NULL AND ws.unit_id = $2;

-- name: ListBankStates :many
SELECT * FROM word_states WHERE student_id = ANY(@ids::uuid[]);
