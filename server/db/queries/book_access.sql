-- Book access (decisions.md #75): grants, their history, 当前册 history, one-off backfills.

-- name: ListBookGrantsForStudent :many
SELECT * FROM book_grants WHERE student_id = $1 ORDER BY granted_at, book_id;

-- name: ListBookGrantsForTeacher :many
SELECT g.* FROM book_grants g
JOIN students s ON s.id = g.student_id
WHERE s.teacher_id = $1 AND s.deleted_at IS NULL
ORDER BY g.granted_at, g.book_id;

-- name: HasBookGrant :one
SELECT EXISTS (SELECT 1 FROM book_grants WHERE student_id = $1 AND book_id = $2);

-- name: InsertBookGrant :execrows
-- 0 rows = the student already has the book (skipped; no event is written).
INSERT INTO book_grants (student_id, book_id, granted_by, granted_at, source, assignment_id)
VALUES (@student_id, @book_id, @granted_by, @granted_at, @source, sqlc.narg(assignment_id))
ON CONFLICT (student_id, book_id) DO NOTHING;

-- name: DeleteBookGrant :execrows
DELETE FROM book_grants WHERE student_id = $1 AND book_id = $2;

-- name: InsertBookGrantEvent :exec
INSERT INTO book_grant_events (student_id, book_id, action, source, teacher_id, created_at)
VALUES (@student_id, @book_id, @action, @source, @teacher_id, @created_at);

-- name: ListBookGrantEventsForStudent :many
SELECT * FROM book_grant_events WHERE student_id = $1 ORDER BY created_at, id;

-- name: InsertCurrentBookEvent :exec
INSERT INTO current_book_events (student_id, from_book_id, to_book_id, changed_by, teacher_id, created_at)
VALUES (@student_id, sqlc.narg(from_book_id), sqlc.narg(to_book_id), @changed_by, sqlc.narg(teacher_id), @created_at);

-- name: SetStudentCurrentBook :exec
UPDATE students SET current_book_id = $2 WHERE id = $1 AND deleted_at IS NULL;

-- name: ListUnitIDsUsedByStudent :many
-- Units in which the student has any learning record or an assignment (grant undo rule, backfill).
SELECT unit_id FROM unit_progress WHERE unit_progress.student_id = @student_id
UNION SELECT unit_id FROM word_states WHERE word_states.student_id = @student_id
UNION SELECT unit_id FROM attempts WHERE attempts.student_id = @student_id
UNION SELECT unit_id FROM student_assignments WHERE student_assignments.student_id = @student_id
UNION SELECT rr.unit_id FROM reading_receipts rr WHERE rr.student_id = @student_id
UNION SELECT tm.unit_id FROM task_modules tm JOIN task_recipients tr USING(task_id)
JOIN learning_tasks lt ON lt.id=tm.task_id
WHERE tr.student_id = @student_id AND lt.cancelled_at IS NULL AND NOT lt.legacy
UNION SELECT p.unit_id FROM task_papers p JOIN learning_tasks lt ON lt.id=p.task_id
WHERE p.student_id = @student_id AND lt.cancelled_at IS NULL AND lt.weak_word_count IS NOT NULL
UNION SELECT unnest(t.unit_ids) FROM book_test_takers k JOIN book_tests t ON t.id = k.test_id
WHERE k.student_id = @student_id;

-- name: ListLearningUnitIDsForStudent :many
-- Units in which the student has learnt anything (attempts or unit progress); assignments excluded.
SELECT unit_id FROM unit_progress WHERE unit_progress.student_id = @student_id
UNION SELECT unit_id FROM attempts WHERE attempts.student_id = @student_id;

-- name: ListAllStudentsForBackfill :many
SELECT * FROM students ORDER BY created_at, id;

-- name: BackfillDone :one
SELECT EXISTS (SELECT 1 FROM data_backfills WHERE name = $1);

-- name: MarkBackfillDone :exec
INSERT INTO data_backfills (name, detail) VALUES ($1, $2);

-- name: ListWordStatesForTeacherUnits :many
-- Word states of the teacher's (non-deleted) students in a set of units (one book).
SELECT ws.* FROM word_states ws
JOIN students s ON s.id = ws.student_id
WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL AND ws.unit_id = ANY(@unit_ids::text[]);

-- name: EraseStudentBookGrants :exec
DELETE FROM book_grants WHERE student_id = $1;

-- name: EraseStudentBookGrantEvents :exec
DELETE FROM book_grant_events WHERE student_id = $1;

-- name: EraseStudentCurrentBookEvents :exec
DELETE FROM current_book_events WHERE student_id = $1;

-- name: EraseStudentBookTestTakers :exec
DELETE FROM book_test_takers WHERE student_id = $1;

-- ---------------------------------------------------------------- graduation test (毕业测试)

-- name: CreateBookTest :one
INSERT INTO book_tests (id, teacher_id, textbook_id, book_id, word_ids, unit_ids, requested_size, content_version, due_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
RETURNING *;

-- name: AddBookTestTaker :exec
INSERT INTO book_test_takers (test_id, student_id) VALUES ($1, $2);

-- name: GetBookTestForTeacher :one
SELECT * FROM book_tests WHERE id = $1 AND teacher_id = $2;

-- name: ListBookTestsForTeacher :many
SELECT * FROM book_tests WHERE teacher_id = $1 ORDER BY created_at DESC, id;

-- name: ListBookTestTakersForTeacher :many
-- Takers of the teacher's tests (non-deleted students only).
SELECT k.*, s.display_name, s.student_number FROM book_test_takers k
JOIN book_tests t ON t.id = k.test_id
JOIN students s ON s.id = k.student_id
WHERE t.teacher_id = $1 AND s.deleted_at IS NULL
ORDER BY s.student_number;

-- name: ListBookTestsForStudent :many
SELECT t.*, k.position, k.started_at, k.completed_at, k.correct_count, k.total_count, k.time_spent_ms, k.assigned_at
FROM book_test_takers k JOIN book_tests t ON t.id = k.test_id
WHERE k.student_id = $1
ORDER BY k.assigned_at DESC, t.id;

-- name: GetBookTestTakerForUpdate :one
SELECT * FROM book_test_takers WHERE test_id = $1 AND student_id = $2 FOR UPDATE;

-- name: GetBookTestByID :one
SELECT * FROM book_tests WHERE id = $1;

-- name: UpdateBookTestTaker :exec
UPDATE book_test_takers
SET position = @position, started_at = sqlc.narg(started_at), completed_at = sqlc.narg(completed_at),
    correct_count = sqlc.narg(correct_count), total_count = sqlc.narg(total_count), time_spent_ms = @time_spent_ms
WHERE test_id = @test_id AND student_id = @student_id;

-- name: InsertBookTestAttempt :execrows
-- One answer per (test, student, word); a replay of the same word is ignored (0 rows).
INSERT INTO attempts (id, student_id, word_id, unit_id, context, activity, correct, hints_used, answer, response_ms, client_ts, book_test_id)
VALUES (@id, @student_id, @word_id, @unit_id, 'book_test', 'BT_spell', @correct, 0, @answer, sqlc.narg(response_ms), @client_ts, @book_test_id)
ON CONFLICT DO NOTHING;

-- name: ListBookTestAttempts :many
SELECT * FROM attempts WHERE book_test_id = $1 ORDER BY student_id, client_ts;

-- name: ListBookTestAttemptsForStudent :many
SELECT * FROM attempts WHERE book_test_id = $1 AND student_id = $2 ORDER BY client_ts;

-- name: AwardLeaf :exec
INSERT INTO leaf_awards(student_id,unit_id,spelling,meaning,earned_at,self_checked,proven_at)
VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $6::boolean THEN NULL ELSE $5::timestamptz END)
ON CONFLICT (student_id,spelling,meaning) DO UPDATE
SET proven_at=excluded.proven_at
WHERE excluded.proven_at IS NOT NULL AND
 (leaf_awards.proven_at IS NULL OR excluded.proven_at<leaf_awards.proven_at);

-- name: RecordGrantSource :exec
INSERT INTO book_grant_sources(student_id,book_id,group_id)
SELECT @student_id::uuid,@book_id::text,sqlc.narg(group_id)::uuid
WHERE NOT EXISTS (SELECT 1 FROM book_grant_sources b WHERE b.student_id = @student_id AND b.book_id = @book_id
 AND b.group_id IS NOT DISTINCT FROM sqlc.narg(group_id)::uuid)
ON CONFLICT DO NOTHING;
