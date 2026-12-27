-- name: GetDailyDefaults :one
SELECT preview_first, dictation_size FROM teachers WHERE id = $1;

-- name: UpdateDailyDefaults :one
UPDATE teachers SET preview_first = $2, dictation_size = $3
WHERE id = $1 RETURNING preview_first, dictation_size;

-- name: CheckInStudent :exec
-- Repeated taps (including retries) keep the original timestamp.
INSERT INTO student_checkins (teacher_id,student_id,local_day,checked_in_at)
SELECT s.teacher_id, s.id, @local_day::date, @checked_in_at::timestamptz
FROM students s WHERE s.id = @student_id AND s.teacher_id = @teacher_id AND s.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- name: UndoStudentCheckin :exec
DELETE FROM student_checkins WHERE teacher_id=$1 AND student_id=$2 AND local_day=$3;

-- name: TeacherCheckins :many
SELECT student_id, local_day, checked_in_at
FROM student_checkins
WHERE teacher_id = @teacher_id AND local_day BETWEEN @first_day AND @today
ORDER BY local_day DESC;

-- name: TeacherDailyTasks :many
-- Unit completion may precede the teacher's assignment. For paper dictation
-- the student's work finishes at submission, independently of teacher review.
SELECT a.student_id, 'unit'::text AS kind, a.unit_id AS task_id, a.unit_id AS label,
       a.created_at AS assigned_at, a.due_at, p.completed_at,
       coalesce(p.status <> 'not_started', false)::boolean AS started, false::boolean AS pending_review
FROM student_assignments a
JOIN students s ON s.id=a.student_id AND s.teacher_id=a.assigned_by
LEFT JOIN unit_progress p ON p.student_id=s.id AND p.unit_id=a.unit_id
WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL
UNION ALL
SELECT k.student_id, 'test', t.id::text, t.book_id, k.assigned_at, t.due_at, k.completed_at,
       k.started_at IS NOT NULL OR k.position > 0, false
FROM book_test_takers k
JOIN book_tests t ON t.id=k.test_id
JOIN students s ON s.id=k.student_id AND s.teacher_id=t.teacher_id
WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL
UNION ALL
SELECT d.student_id, 'dictation', d.id::text, d.title, d.created_at, d.due_at, d.submitted_at,
       d.submitted_at IS NOT NULL, d.submitted_at IS NOT NULL AND (d.published_at IS NULL OR d.verdicts @> '[{"spelling":"unclear"}]')
FROM dictations d
JOIN students s ON s.id=d.student_id AND s.teacher_id=d.teacher_id
WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL
ORDER BY due_at ASC NULLS LAST, assigned_at, task_id;

-- name: CompletedUnitsForTeacher :many
-- Include independently learned units when looking for the next assignment.
SELECT p.student_id,p.unit_id
FROM unit_progress p JOIN students s ON s.id=p.student_id
WHERE s.teacher_id=$1 AND s.deleted_at IS NULL AND p.status='completed';

-- name: TeacherDailyPractice :many
-- Count objective word exercises, excluding views, self-assessments and teacher grading.
WITH recent AS (
  SELECT a.student_id,a.unit_id,a.word_id,a.correct,a.client_ts,
         a.activity IN ('S3_blank','S4_assemble','S5_spell','S6_discriminate',
                        'MC_listen_spelling','MC_meaning_word','MC_word_meaning','BT_spell') AS scored
  FROM attempts a JOIN students s ON s.id=a.student_id
  WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL
    AND a.client_ts >= @first_day AND a.client_ts < @next_day
    AND a.context <> 'dictation' AND a.activity <> 'D_spell'
  UNION ALL
  -- D_spell is written at publication, which may be days after the child
  -- submitted the paper. Use the submission day and only score reviewed work.
  SELECT d.student_id, d.words -> n.i ->> 'unitId', d.words -> n.i ->> 'wordId',
         ((CASE WHEN d.published_at IS NULL THEN d.partial_marks ELSE d.verdicts END) -> n.i ->> 'spelling') = 'correct', d.submitted_at, (d.published_at IS NOT NULL OR d.partial_marks IS NOT NULL) AND (CASE WHEN d.published_at IS NULL THEN d.partial_marks ELSE d.verdicts END) -> n.i ->> 'spelling' <> 'unclear'
  FROM dictations d JOIN students s ON s.id=d.student_id AND s.teacher_id=d.teacher_id
  CROSS JOIN LATERAL generate_series(0, jsonb_array_length(d.words)-1) n(i)
  WHERE d.teacher_id = @teacher_id AND s.deleted_at IS NULL
    AND d.submitted_at >= @first_day AND d.submitted_at < @next_day
)
SELECT student_id, unit_id, word_id,
       bool_or(client_ts >= @today)::boolean AS seen_today,
       bool_or(scored)::boolean AS attempted,
       bool_or(scored AND NOT correct)::boolean AS missed
FROM recent
GROUP BY student_id,unit_id,word_id
ORDER BY student_id, min(client_ts) FILTER (WHERE client_ts >= @today),unit_id,word_id;

-- name: TeacherStudyTimes :many
-- Responses are incremental, whereas unit_progress holds lifetime totals.
-- Count time up to each answer, capped at 3 minutes and clipped to midnight.
-- range_agg merges overlaps (e.g. concurrent tabs or a cumulative timer).
WITH sessions AS (
  SELECT a.student_id, range_agg(tstzrange(
    greatest(@today::timestamptz, a.client_ts - least(a.response_ms,180000) * interval '1 millisecond'),
    a.client_ts, '[)'
  )) AS spans
  FROM attempts a JOIN students s ON s.id=a.student_id
  WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL
    AND a.client_ts >= @today AND a.client_ts < @next_day AND a.response_ms > 0
    AND a.context <> 'dictation' AND a.activity <> 'D_spell'
  GROUP BY a.student_id
)
SELECT student_id, round(sum(extract(epoch FROM (upper(span) - lower(span)))) * 1000)::bigint AS study_ms
FROM sessions CROSS JOIN LATERAL unnest(spans) AS span
GROUP BY student_id;

-- name: TeacherDailyReviewCounts :many
-- Once a student opens the app, the day's list is fixed even if more
-- words become due or previously scheduled words enter relearn.
SELECT d.student_id, count(*) AS planned, count(d.completed_at) AS done
FROM daily_reviews d JOIN students s ON s.id=d.student_id
WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL AND d.review_date = @today
GROUP BY d.student_id;

-- name: TeacherDailyStates :many
-- Eligibility uses the same seven-day cooldown as the assignment preview.
-- Ranking changes which words are selected but never their number, so avoid
-- reading the entire attempt history merely to count the eligible candidates.
SELECT sqlc.embed(w), EXISTS (
  SELECT 1 FROM attempts a
  WHERE a.student_id=w.student_id AND a.word_id=w.word_id
    AND a.context='dictation' AND a.correct AND a.client_ts >= @cooldown
) AS recent_correct
FROM word_states w JOIN students s ON s.id=w.student_id
WHERE s.teacher_id = @teacher_id AND s.deleted_at IS NULL;
