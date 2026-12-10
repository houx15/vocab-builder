-- name: CreateSession :exec
INSERT INTO sessions (id_hash, user_type, user_id, expires_at)
VALUES ($1, $2, $3, $4);

-- name: GetSession :one
-- now is the app clock (the same clock that set expires_at), not the database's now().
SELECT * FROM sessions WHERE id_hash = sqlc.arg(id_hash) AND expires_at > sqlc.arg(now)::timestamptz;

-- name: TouchSession :exec
UPDATE sessions SET last_seen_at = now() WHERE id_hash = $1;

-- name: DeleteSession :exec
DELETE FROM sessions WHERE id_hash = $1;

-- name: DeleteSessionsForUser :exec
DELETE FROM sessions WHERE user_type = $1 AND user_id = $2;

-- name: DeleteExpiredSessions :execrows
DELETE FROM sessions WHERE expires_at <= now();
