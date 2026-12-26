-- +goose Up
-- Learning days use China civil time, independent of the server/session time zone.
CREATE VIEW learning_events AS
 SELECT student_id,client_ts AS occurred_at FROM attempts
 WHERE context<>'dictation' AND activity NOT IN ('S1_view','T2_view','FLASHCARD_self')
 UNION ALL SELECT student_id,occurred_at FROM reading_receipts
 UNION ALL SELECT student_id,submitted_at FROM dictations WHERE submitted_at IS NOT NULL
 UNION ALL SELECT student_id,completed_at FROM unit_progress WHERE completed_at IS NOT NULL;

ALTER TABLE task_papers DROP CONSTRAINT IF EXISTS task_papers_dictation_id_key;
CREATE INDEX IF NOT EXISTS task_paper_links ON task_papers(dictation_id);
CREATE TABLE unit_papers (
 dictation_id uuid PRIMARY KEY REFERENCES dictations(id) ON DELETE CASCADE,
 student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
 unit_id text NOT NULL,
 version text NOT NULL,
 part int NOT NULL CHECK(part>0),
 practice boolean NOT NULL DEFAULT false
);
CREATE INDEX unit_paper_lookup ON unit_papers(student_id,unit_id,version,part);
INSERT INTO unit_papers(dictation_id,student_id,unit_id,version,part)
 SELECT DISTINCT p.dictation_id,p.student_id,p.unit_id,m.version,p.part FROM task_papers p
 JOIN task_modules m ON m.task_id=p.task_id AND m.unit_id=p.unit_id AND m.module='dictate';

-- Preserve every original paper. Point each live allocation at its first qualifying
-- submission or, for legacy duplicates still open, the same oldest open paper.
WITH choices AS (
 SELECT p.task_id,p.student_id,p.unit_id,p.part,choice.id
 FROM task_papers p JOIN task_recipients r USING(task_id,student_id)
 JOIN learning_tasks t ON t.id=p.task_id JOIN unit_papers u USING(dictation_id)
 JOIN LATERAL (
  SELECT d.id FROM unit_papers x JOIN dictations d ON d.id=x.dictation_id
  WHERE x.student_id=p.student_id AND x.unit_id=p.unit_id AND x.part=p.part AND x.version=u.version
    AND ((d.submitted_at>=r.assigned_at AND (t.cancelled_at IS NULL OR d.submitted_at<t.cancelled_at))
      OR (d.submitted_at IS NULL AND t.cancelled_at IS NULL AND EXISTS (
        SELECT 1 FROM task_papers q JOIN learning_tasks l ON l.id=q.task_id
        WHERE q.dictation_id=d.id AND l.cancelled_at IS NULL)))
  ORDER BY d.submitted_at NULLS LAST,d.created_at,d.id LIMIT 1
 ) choice ON true
)
UPDATE task_papers p SET dictation_id=c.id FROM choices c
WHERE (p.task_id,p.student_id,p.unit_id,p.part)=(c.task_id,c.student_id,c.unit_id,c.part)
 AND p.dictation_id<>c.id;

CREATE VIEW paper_access AS
 SELECT u.dictation_id,u.practice,
 EXISTS (SELECT 1 FROM task_papers p JOIN learning_tasks t ON t.id=p.task_id
 WHERE p.dictation_id=u.dictation_id AND t.cancelled_at IS NULL) AS assigned
 FROM unit_papers u;

-- +goose Down
-- Keep the non-unique index because several allocations may share one paper.
DROP VIEW paper_access,learning_events;
DROP TABLE unit_papers;
