-- name: InsertRecording :execrows
INSERT INTO recordings (id, student_id, unit_id, text_id, sentence_id, activity, storage_key, duration_ms, client_ts)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (id) DO NOTHING;

-- name: GetRecording :one
SELECT * FROM recordings WHERE id = $1;

-- name: ListRecordingsForStudent :many
SELECT * FROM recordings
WHERE student_id = $1 AND (sqlc.narg(unit_id)::text IS NULL OR unit_id = sqlc.narg(unit_id))
ORDER BY unit_id, text_id, sentence_id, client_ts DESC;

-- name: ListExpiredRecordings :many
-- Recordings older than the retention period (decisions.md #67), oldest first.
SELECT id, storage_key FROM recordings WHERE server_ts < $1 ORDER BY server_ts LIMIT $2;

-- name: DeleteRecording :exec
DELETE FROM recordings WHERE id = $1;
