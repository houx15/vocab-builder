-- Placeholder queries; business logic is implemented in a later phase.

-- name: CreateTeacher :one
INSERT INTO teachers (id, username, password_hash, display_name)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetTeacherByUsername :one
SELECT * FROM teachers WHERE username = $1;

-- name: GetTeacherByID :one
SELECT * FROM teachers WHERE id = $1;
