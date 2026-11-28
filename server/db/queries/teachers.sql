-- name: CreateTeacher :one
INSERT INTO teachers (id, username, password_hash, display_name)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetTeacherByUsername :one
SELECT * FROM teachers WHERE lower(username) = lower($1);

-- name: GetTeacherByID :one
SELECT * FROM teachers WHERE id = $1;

-- name: UpdateTeacherPassword :exec
UPDATE teachers SET password_hash = $2 WHERE id = $1;
