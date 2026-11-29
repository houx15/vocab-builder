-- +goose Up
-- Last activity lives on the student: sessions are deleted on logout / password reset / expiry,
-- so deriving it from sessions made it disappear (QA finding).
ALTER TABLE students ADD COLUMN last_active_at timestamptz;
UPDATE students s SET last_active_at = x.t
FROM (SELECT user_id, max(last_seen_at) AS t FROM sessions WHERE user_type = 'student' GROUP BY user_id) x
WHERE x.user_id = s.id;
UPDATE students s SET last_active_at = GREATEST(s.last_active_at, x.t)
FROM (SELECT student_id, max(server_ts) AS t FROM attempts GROUP BY student_id) x
WHERE x.student_id = s.id;

-- +goose Down
ALTER TABLE students DROP COLUMN last_active_at;
