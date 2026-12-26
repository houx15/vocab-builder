-- +goose Up
ALTER TABLE learning_tasks ADD COLUMN weak_word_count integer CHECK (weak_word_count BETWEEN 1 AND 50);
-- Personal papers have one link per source unit, but no reusable unit paper.
-- Old standalone papers remain outside the view.
CREATE OR REPLACE VIEW paper_access AS
 SELECT u.dictation_id,u.practice,
 EXISTS (SELECT 1 FROM task_papers p JOIN learning_tasks t ON t.id=p.task_id
 WHERE p.dictation_id=u.dictation_id AND t.cancelled_at IS NULL) AS assigned
 FROM unit_papers u
 UNION ALL
 SELECT p.dictation_id,false,bool_or(t.cancelled_at IS NULL)
 FROM task_papers p JOIN learning_tasks t ON t.id=p.task_id
 WHERE NOT EXISTS (SELECT FROM unit_papers u WHERE u.dictation_id=p.dictation_id)
 GROUP BY p.dictation_id;
