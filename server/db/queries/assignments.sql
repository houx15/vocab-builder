-- name: ListAssignmentsForClass :many
SELECT * FROM assignments WHERE class_id = $1 ORDER BY created_at DESC;

-- name: CreateAssignment :one
INSERT INTO assignments (id, class_id, unit_id, due_at)
VALUES ($1, $2, $3, $4)
RETURNING *;
