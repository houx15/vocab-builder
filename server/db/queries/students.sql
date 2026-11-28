-- name: GetActiveStudentByNumber :one
SELECT * FROM students WHERE student_number = $1 AND deleted_at IS NULL;

-- name: GetStudentForTeacher :one
-- Ownership-scoped lookup: a teacher can only see students in their own classes.
SELECT s.*
FROM students s
JOIN classes c ON c.id = s.class_id
WHERE s.id = $1 AND c.teacher_id = $2 AND s.deleted_at IS NULL;
