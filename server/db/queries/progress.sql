-- name: GetUnitProgress :one
SELECT * FROM unit_progress WHERE student_id = $1 AND unit_id = $2;

-- name: ListUnitProgressForStudent :many
SELECT * FROM unit_progress WHERE student_id = $1;

-- name: ListUnitProgressForTeacherUnit :many
SELECT up.* FROM unit_progress up
JOIN students s ON s.id = up.student_id
WHERE s.teacher_id = $1 AND s.deleted_at IS NULL AND up.unit_id = $2;

-- name: UpsertUnitProgress :one
INSERT INTO unit_progress (student_id, unit_id, status, position, position_client_ts, started_at, completed_at, time_spent_ms, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
ON CONFLICT (student_id, unit_id) DO UPDATE SET
  status = EXCLUDED.status,
  position = EXCLUDED.position,
  position_client_ts = EXCLUDED.position_client_ts,
  started_at = EXCLUDED.started_at,
  completed_at = EXCLUDED.completed_at,
  time_spent_ms = EXCLUDED.time_spent_ms,
  updated_at = now()
RETURNING *;

-- name: CountWordsWithS5 :one
-- SPEC 5.5: every word of the unit must have at least one S5 attempt (with or without hints).
SELECT count(DISTINCT word_id)::int FROM attempts
WHERE student_id = $1 AND unit_id = $2 AND activity = 'S5_spell' AND word_id = ANY(@word_ids::text[]);
