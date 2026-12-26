-- +goose Up
ALTER TABLE attempts DROP CONSTRAINT attempts_context_check;
ALTER TABLE attempts ADD CONSTRAINT attempts_context_check
 CHECK (context IN ('learn','group_quiz','unit_quiz','review','relearn','book_test','dictation','practice'));

ALTER TABLE leaf_awards ADD COLUMN self_checked boolean NOT NULL DEFAULT false;
-- Previous grades used the same publication timestamp for every answer and
-- first award on the paper. Match the pupil and frozen word as well as the time.
WITH handins AS (
 SELECT d.student_id,d.published_at,w->>'wordId' AS word_id,w->>'unitId' AS unit_id,
        min(d.submitted_at) AS handed_in
 FROM dictations d CROSS JOIN LATERAL jsonb_array_elements(d.words) w
 WHERE d.published_at IS NOT NULL GROUP BY 1,2,3,4
)
UPDATE attempts a SET client_ts=h.handed_in FROM handins h
 WHERE a.context='dictation' AND a.student_id=h.student_id AND a.client_ts=h.published_at
 AND a.unit_id=h.unit_id AND a.word_id=h.word_id AND a.client_ts<>h.handed_in;

-- Match spelling.Normalize and the meaning, even for two words in one unit.
-- At identical publish times take the earliest hand-in, preferring a teacher
-- at identical hand-in times. The paper UUID breaks any remaining tie.
WITH papers AS (
 SELECT d.student_id,d.published_at,d.submitted_at,d.id,coalesce(p.practice,false) AS practice,
        w->>'unitId' AS unit_id,w->>'zh' AS meaning,
        btrim(regexp_replace(lower(translate(btrim(regexp_replace(normalize(w->>'text', NFKC),
       '[[:space:]]+', ' ', 'g')), '’‘´`', repeat(chr(39),4))), '[.]$', '')) AS spelling
 FROM dictations d LEFT JOIN unit_papers p ON p.dictation_id=d.id
 CROSS JOIN LATERAL jsonb_array_elements(d.words) w WHERE d.published_at IS NOT NULL
), first_paper AS (
 SELECT DISTINCT ON (student_id,published_at,unit_id,meaning,spelling) * FROM papers
 ORDER BY student_id,published_at,unit_id,meaning,spelling,submitted_at,practice,id
)
UPDATE leaf_awards a SET earned_at=p.submitted_at,self_checked=p.practice
 FROM first_paper p WHERE a.student_id=p.student_id AND a.earned_at=p.published_at
 AND a.unit_id=p.unit_id AND a.meaning=p.meaning AND a.spelling=p.spelling;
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
