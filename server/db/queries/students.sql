-- name: GetActiveStudentByNumber :one
SELECT * FROM students WHERE student_number = $1 AND deleted_at IS NULL;

-- name: GetActiveStudentByID :one
SELECT * FROM students WHERE id = $1 AND deleted_at IS NULL;

-- name: GetStudentForTeacher :one
-- Ownership-scoped lookup: a teacher can only see their own students.
SELECT * FROM students WHERE id = $1 AND teacher_id = $2 AND deleted_at IS NULL;

-- name: ListStudentsForTeacher :many
-- Optionally only the members of one group.
SELECT s.* FROM students s
WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL
  AND (sqlc.narg(group_id)::uuid IS NULL OR EXISTS (
    SELECT 1 FROM student_group_members m WHERE m.student_id = s.id AND m.group_id = sqlc.narg(group_id)::uuid))
ORDER BY s.student_number;

-- name: ListStudentsForTeacherByIDs :many
SELECT * FROM students
WHERE teacher_id = @teacher_id AND deleted_at IS NULL AND id = ANY(@ids::uuid[]) ORDER BY id;

-- name: TouchStudentActive :exec
-- Called (throttled) on authenticated student requests and on attempt uploads.
UPDATE students SET last_active_at = @at::timestamptz
WHERE id = @id AND (last_active_at IS NULL OR last_active_at < @at::timestamptz);

-- name: CreateStudent :one
INSERT INTO students (id, teacher_id, textbook_id, current_book_id, student_number, display_name, password_hash)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: FindTakenStudentNumbers :many
-- Which of these student numbers are already used (by any teacher)?
SELECT student_number, teacher_id, display_name FROM students
WHERE deleted_at IS NULL AND student_number = ANY(@numbers::text[]);

-- name: UpdateStudentProfile :one
UPDATE students SET display_name = $2, current_book_id = $3
WHERE id = $1 AND deleted_at IS NULL RETURNING *;

-- name: SetStudentsBook :execrows
UPDATE students SET current_book_id = @book_id
WHERE teacher_id = @teacher_id AND deleted_at IS NULL AND id = ANY(@ids::uuid[]);

-- name: UpdateStudentPassword :exec
UPDATE students SET password_hash = $2 WHERE id = $1 AND deleted_at IS NULL;

-- name: SoftDeleteStudent :execrows
UPDATE students SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL;

-- name: SetStudentCompanion :exec
UPDATE students SET companion = $2 WHERE id = $1 AND deleted_at IS NULL;

-- Erasing a student (DELETE /students/{id}?erase=true, decisions.md #67): every row that
-- belongs to the student, then the student. Recording files are deleted by the caller.

-- name: ListRecordingKeysForStudent :many
SELECT storage_key FROM recordings WHERE student_id = $1;

-- name: EraseStudentAttempts :exec
DELETE FROM attempts WHERE student_id = $1;

-- name: EraseStudentWordStates :exec
DELETE FROM word_states WHERE student_id = $1;

-- name: EraseStudentProgress :exec
DELETE FROM unit_progress WHERE student_id = $1;

-- name: EraseStudentDailyReviews :exec
DELETE FROM daily_reviews WHERE student_id = $1;

-- name: EraseStudentRecordings :exec
DELETE FROM recordings WHERE student_id = $1;

-- name: EraseStudentAssignments :exec
DELETE FROM student_assignments WHERE student_id = $1;

-- name: EraseStudentGroupMemberships :exec
DELETE FROM student_group_members WHERE student_id = $1;

-- name: EraseStudentSessions :exec
DELETE FROM sessions WHERE user_type = 'student' AND user_id = $1;

-- name: HardDeleteStudent :execrows
DELETE FROM students WHERE id = $1;

-- name: EraseStudyIntervals :exec
DELETE FROM study_intervals WHERE student_id=$1;
