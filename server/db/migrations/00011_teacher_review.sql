-- +goose Up
-- A teacher's publish key is reserved in the same transaction as its task.
CREATE TABLE task_publications (
 teacher_id uuid NOT NULL REFERENCES teachers(id),
 request_id uuid NOT NULL,
 task_id uuid NOT NULL REFERENCES learning_tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
 input_digest bytea NOT NULL,
 PRIMARY KEY(teacher_id,request_id)
);

-- Existing effective grants have no reliable class attribution. Preserve them.
-- A removed class leaves a protected grant, never an implicit revocation.
CREATE TABLE book_grant_sources (
 student_id uuid NOT NULL,
 book_id text NOT NULL,
 group_id uuid REFERENCES student_groups(id) ON DELETE SET NULL,
 FOREIGN KEY(student_id,book_id) REFERENCES book_grants(student_id,book_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX book_grant_one_group ON book_grant_sources(student_id,book_id,group_id);
INSERT INTO book_grant_sources(student_id,book_id) SELECT student_id,book_id FROM book_grants;

-- Reconcile withdrawals that happened through only one of the two old entry points.
UPDATE learning_tasks t SET cancelled_at=now() WHERE legacy AND cancelled_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM student_assignments a WHERE a.id=t.id);
DELETE FROM student_assignments a USING learning_tasks t
 WHERE t.legacy AND t.id=a.id AND t.cancelled_at IS NOT NULL;

-- +goose Down
DROP TABLE task_publications,book_grant_sources;
