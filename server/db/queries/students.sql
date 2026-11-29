-- name: GetActiveStudentByNumber :one
SELECT * FROM students WHERE student_number = $1 AND deleted_at IS NULL;

-- name: GetActiveStudentByID :one
SELECT * FROM students WHERE id = $1 AND deleted_at IS NULL;

-- name: GetStudentForTeacher :one
-- Ownership-scoped lookup: a teacher can only see students in their own classes.
SELECT s.*
FROM students s
JOIN classes c ON c.id = s.class_id
WHERE s.id = $1 AND c.teacher_id = $2 AND s.deleted_at IS NULL;

-- name: ListStudentsInClass :many
SELECT * FROM students
WHERE class_id = $1 AND deleted_at IS NULL
ORDER BY student_number;

-- name: TouchStudentActive :exec
-- Called (throttled) on authenticated student requests and on attempt uploads.
UPDATE students SET last_active_at = @at::timestamptz
WHERE id = @id AND (last_active_at IS NULL OR last_active_at < @at::timestamptz);

-- name: CreateStudent :one
INSERT INTO students (id, class_id, student_number, display_name, password_hash)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: FindTakenStudentNumbers :many
-- Which of these student numbers are already used (in any class)?
SELECT s.student_number, c.name AS class_name
FROM students s JOIN classes c ON c.id = s.class_id
WHERE s.deleted_at IS NULL AND s.student_number = ANY(@numbers::text[]);

-- name: UpdateStudentName :one
UPDATE students SET display_name = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING *;

-- name: UpdateStudentPassword :exec
UPDATE students SET password_hash = $2 WHERE id = $1 AND deleted_at IS NULL;

-- name: SoftDeleteStudent :execrows
UPDATE students SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL;
