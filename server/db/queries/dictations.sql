-- name: CreateDictation :exec
INSERT INTO dictations (id, teacher_id, student_id, title, pace, words, created_at, due_at, redo_of)
VALUES (@id, @teacher_id, @student_id, @title, @pace, @words, @created_at, sqlc.narg(due_at), sqlc.narg(redo_of));

-- name: DictationRedoID :one
SELECT id FROM dictations WHERE redo_of = $1;

-- name: ListDictations :many
SELECT sqlc.embed(d), s.display_name, s.student_number, EXISTS (SELECT 1 FROM unit_papers u WHERE u.dictation_id=d.id AND u.practice) AS self_check,
  (SELECT count(*) FROM dictation_photos p WHERE p.dictation_id = d.id AND p.created_at > @cutoff) AS photo_count
FROM dictations d JOIN students s ON s.id = d.student_id AND s.teacher_id = d.teacher_id
WHERE s.deleted_at IS NULL AND
  NOT EXISTS (
   SELECT 1 FROM paper_access a WHERE a.dictation_id=d.id AND
   ((@is_teacher::boolean AND a.practice) OR
    (d.submitted_at IS NULL AND NOT a.assigned AND NOT a.practice))
  ) AND
  ((@is_teacher::boolean AND d.teacher_id = @viewer_id) OR (NOT @is_teacher::boolean AND d.student_id = @viewer_id))
ORDER BY d.created_at DESC, d.id;

-- name: GetDictation :one
-- Within a transaction this serializes duplicate submissions, grades, and redos.
SELECT sqlc.embed(d), s.display_name, s.student_number, EXISTS (SELECT 1 FROM unit_papers u WHERE u.dictation_id=d.id AND u.practice) AS self_check,
  (SELECT count(*) FROM dictation_photos p WHERE p.dictation_id = d.id AND p.created_at > @cutoff) AS photo_count
FROM dictations d JOIN students s ON s.id = d.student_id AND s.teacher_id = d.teacher_id
WHERE d.id = @id AND s.deleted_at IS NULL AND
  NOT EXISTS (
   SELECT 1 FROM paper_access a WHERE a.dictation_id=d.id AND
   ((@is_teacher::boolean AND a.practice) OR
    (d.submitted_at IS NULL AND NOT a.assigned AND NOT a.practice))
  ) AND
  ((@is_teacher::boolean AND d.teacher_id = @viewer_id) OR (NOT @is_teacher::boolean AND d.student_id = @viewer_id))
FOR UPDATE OF d;

-- name: InsertDictationPhoto :exec
INSERT INTO dictation_photos (dictation_id,page,storage_key,created_at) VALUES ($1,$2,$3,$4);

-- name: DictationPhotosForTeacher :many
SELECT p.storage_key FROM dictation_photos p JOIN dictations d ON d.id=p.dictation_id
JOIN students s ON s.id=d.student_id AND s.teacher_id=d.teacher_id
WHERE d.id = @id AND d.teacher_id = @teacher_id AND s.deleted_at IS NULL AND p.created_at > @cutoff
ORDER BY p.page;

-- name: DeleteExpiredDictationPhotos :execrows
DELETE FROM dictation_photos WHERE created_at <= $1;

-- name: ReserveDictationPhotoKeys :exec
-- Reserve before upload. A crash leaves the keys available for cleanup.
INSERT INTO dictation_photo_deletions (storage_key, delete_after)
SELECT unnest(@keys::text[]), @delete_after;

-- name: ClaimDictationPhotoKeys :execrows
-- Transactional claim. Rollback restores every key for cleanup.
DELETE FROM dictation_photo_deletions WHERE storage_key = ANY(@keys::text[]);

-- name: PendingDictationPhotoDeletes :many
SELECT storage_key FROM dictation_photo_deletions
WHERE storage_key > @after_key::text AND storage_key LIKE @prefix::text || '%' AND delete_after <= @cutoff
ORDER BY storage_key LIMIT 200;

-- name: SubmitDictation :exec
UPDATE dictations SET submitted_at = @submitted_at WHERE id = @id;

-- name: PublishDictation :exec
UPDATE dictations SET partial_marks=NULL, published_at = @published_at, verdicts = @verdicts, comment = @comment WHERE id = @id;

-- name: DictationCandidates :many
-- Gather each student's learning history in one pass, including the recent
-- spelling mistakes and correct dictations that affect selection.
SELECT sqlc.embed(w),
  count(*) FILTER (WHERE NOT a.correct AND a.activity IN ('S5_spell','MC_listen_spelling','D_spell') AND a.client_ts >= @mistakes_since) AS mistakes,
  count(*) FILTER (WHERE a.context='dictation') AS dictated,
  count(*) FILTER (WHERE a.context='dictation' AND a.correct AND a.client_ts >= @cooldown) AS recent_correct
FROM word_states w
LEFT JOIN attempts a ON a.student_id=w.student_id AND a.word_id=w.word_id
WHERE w.student_id=ANY(@student_ids::uuid[])
GROUP BY w.student_id, w.word_id;

-- name: SavePhotoReceipt :exec
INSERT INTO photo_receipts(dictation_id,digest) VALUES ($1,$2);

-- name: SamePhotos :one
SELECT EXISTS(SELECT 1 FROM photo_receipts WHERE dictation_id=$1 AND digest=$2);

-- name: CorrectDictationAttempt :one
-- Older papers have no stored attempt id. Only match an unambiguous original.
WITH candidate AS (
 SELECT a.id FROM attempts a WHERE a.student_id = @student_id AND a.unit_id = @unit_id
 AND a.word_id = @word_id AND a.context='dictation'
 AND (a.id=sqlc.narg(attempt_id)::uuid OR (sqlc.narg(attempt_id)::uuid IS NULL AND a.client_ts IN (@handed::timestamptz,@graded::timestamptz)))
)
UPDATE attempts SET correct = @correct WHERE id IN (SELECT id FROM candidate)
 AND (SELECT count(*) FROM candidate)=1 RETURNING id;

-- name: SavePartialMarks :exec
UPDATE dictations SET partial_marks = @marks::jsonb,comment = @comment WHERE id = @id AND published_at IS NULL;

-- name: RetractPaperLeaf :exec
-- Only retract a leaf earned by this exact hand-in. Check all editions and
-- other graded papers after updating the attempt and restoring the prior state.
DELETE FROM leaf_awards l WHERE l.student_id = @student_id AND spelling = @spelling AND meaning = @meaning
 AND earned_at = @submitted::timestamptz AND l.unit_id = @unit_id AND NOT self_checked
 AND NOT EXISTS(SELECT 1 FROM word_states w WHERE w.student_id=l.student_id AND w.has_mastered_once AND w.word_id=ANY(@ids::text[]))
 AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.student_id=l.student_id AND a.context='dictation' AND a.correct AND a.word_id=ANY(@ids::text[]));

-- name: SchedulePhotoMarking :exec
UPDATE dictations SET marking_state='working', marking_after=now() WHERE id=$1;

-- name: FinishPhotoMarking :exec
UPDATE dictations SET marking_state='', marking_after=NULL WHERE id=$1;

-- name: MyPaperPhotos :many
SELECT p.storage_key FROM dictation_photos p JOIN dictations d ON d.id=p.dictation_id
JOIN students s ON s.id=d.student_id AND s.teacher_id=d.teacher_id
WHERE d.id = @id AND d.student_id = @student_id AND s.deleted_at IS NULL AND p.created_at > @cutoff
ORDER BY p.page;

-- name: ReplaceUnreadablePhotos :exec
WITH old_photos AS (DELETE FROM dictation_photos WHERE dictation_id = @id),
old_receipt AS (DELETE FROM photo_receipts WHERE dictation_id = @id)
UPDATE dictations SET marking_state='',marking_tries=0 WHERE id = @id;
