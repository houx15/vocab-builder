-- name: ListAssignmentsForStudent :many
SELECT * FROM student_assignments WHERE student_id = $1 ORDER BY created_at DESC, unit_id;

-- name: CreateStudentAssignment :execrows
-- 0 rows = the student already has this unit (skipped).
INSERT INTO student_assignments (id, student_id, unit_id, due_at, assigned_by)
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (student_id, unit_id) DO NOTHING;

-- name: DeleteStudentAssignment :execrows
DELETE FROM student_assignments WHERE student_id = $1 AND unit_id = $2;

-- name: ListAssignmentStatusForTeacher :many
-- Every assignment of the teacher's (non-deleted) students with the student's progress on it.
SELECT sa.unit_id, sa.student_id, sa.due_at, sa.created_at, coalesce(up.status, 'not_started')::text AS status
FROM student_assignments sa
JOIN students s ON s.id = sa.student_id
LEFT JOIN unit_progress up ON up.student_id = sa.student_id AND up.unit_id = sa.unit_id
WHERE s.teacher_id = $1 AND s.deleted_at IS NULL;

-- name: ListAssignmentsForTeacherUnit :many
SELECT sa.* FROM student_assignments sa
JOIN students s ON s.id = sa.student_id
WHERE s.teacher_id = $1 AND s.deleted_at IS NULL AND sa.unit_id = $2;
