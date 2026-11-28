-- name: GetThrottle :one
SELECT * FROM login_throttle WHERE scope = $1 AND key = $2;

-- name: UpsertThrottle :exec
INSERT INTO login_throttle (scope, key, failure_count, first_failed_at, last_failed_at, locked_until)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (scope, key) DO UPDATE SET
  failure_count = EXCLUDED.failure_count,
  first_failed_at = EXCLUDED.first_failed_at,
  last_failed_at = EXCLUDED.last_failed_at,
  locked_until = EXCLUDED.locked_until;

-- name: ClearThrottle :exec
DELETE FROM login_throttle WHERE scope = $1 AND key = $2;
