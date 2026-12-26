-- +goose Up
ALTER TABLE attempts DROP CONSTRAINT attempts_context_check;
ALTER TABLE attempts ADD CONSTRAINT attempts_context_check
 CHECK (context IN ('learn','group_quiz','unit_quiz','review','relearn','book_test','dictation','practice'));

ALTER TABLE leaf_awards ADD COLUMN self_checked boolean NOT NULL DEFAULT false;
-- Previous grades used the same publication timestamp for every answer and
-- first award on the paper. Match the pupil and frozen word as well as the time.
UPDATE attempts a SET client_ts=d.submitted_at
 FROM dictations d
 WHERE a.context='dictation' AND a.student_id=d.student_id AND a.client_ts=d.published_at
 AND d.submitted_at<>d.published_at AND EXISTS (
 SELECT 1 FROM jsonb_array_elements(d.words) w WHERE w->>'wordId'=a.word_id AND w->>'unitId'=a.unit_id);

UPDATE leaf_awards a SET earned_at=d.submitted_at,self_checked=coalesce(p.practice,false)
 FROM dictations d LEFT JOIN unit_papers p ON p.dictation_id=d.id
 WHERE a.student_id=d.student_id AND a.earned_at=d.published_at AND d.submitted_at IS NOT NULL
 AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.words) w
 WHERE w->>'unitId'=a.unit_id AND w->>'zh'=a.meaning);
CREATE INDEX leaf_awards_student_earned_idx ON leaf_awards(student_id,earned_at DESC);

CREATE OR REPLACE VIEW learning_events AS
 SELECT student_id,client_ts AS occurred_at FROM attempts
 WHERE context<>'dictation' AND activity NOT IN ('S1_view','T2_view','FLASHCARD_self')
 UNION ALL SELECT student_id,occurred_at FROM reading_receipts
 UNION ALL SELECT student_id,submitted_at FROM dictations WHERE submitted_at IS NOT NULL
 UNION ALL SELECT student_id,completed_at FROM unit_progress WHERE completed_at IS NOT NULL
 UNION ALL SELECT student_id,completed_at FROM book_test_takers WHERE completed_at IS NOT NULL;

-- +goose Down
CREATE OR REPLACE VIEW learning_events AS
 SELECT student_id,client_ts AS occurred_at FROM attempts
 WHERE context<>'dictation' AND activity NOT IN ('S1_view','T2_view','FLASHCARD_self')
 UNION ALL SELECT student_id,occurred_at FROM reading_receipts
 UNION ALL SELECT student_id,submitted_at FROM dictations WHERE submitted_at IS NOT NULL
 UNION ALL SELECT student_id,completed_at FROM unit_progress WHERE completed_at IS NOT NULL;
DROP INDEX leaf_awards_student_earned_idx;
ALTER TABLE leaf_awards DROP COLUMN self_checked;
-- Existing optional answers remain history, without replaying them as scheduled reviews.
ALTER TABLE attempts DROP CONSTRAINT attempts_context_check;
UPDATE attempts SET context='group_quiz' WHERE context='practice';
ALTER TABLE attempts ADD CONSTRAINT attempts_context_check
 CHECK (context IN ('learn','group_quiz','unit_quiz','review','relearn','book_test','dictation'));
