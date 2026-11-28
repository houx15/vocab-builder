-- name: ListClassesForTeacher :many
SELECT c.*, (SELECT count(*) FROM students s WHERE s.class_id = c.id AND s.deleted_at IS NULL)::int AS student_count
FROM classes c
WHERE c.teacher_id = $1
ORDER BY c.created_at;

-- name: CreateClass :one
INSERT INTO classes (id, teacher_id, name, class_code, textbook_id)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetClassForTeacher :one
-- Ownership-scoped: returns no row for another teacher's class.
SELECT c.*, (SELECT count(*) FROM students s WHERE s.class_id = c.id AND s.deleted_at IS NULL)::int AS student_count
FROM classes c
WHERE c.id = $1 AND c.teacher_id = $2;

-- name: GetClassByID :one
SELECT * FROM classes WHERE id = $1;

-- name: ClassCodeExists :one
SELECT EXISTS (SELECT 1 FROM classes WHERE class_code = $1);
