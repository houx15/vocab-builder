-- +goose Up
-- A pre-upgrade task has no reliable start of observation.
ALTER TABLE learning_tasks ADD COLUMN timed boolean NOT NULL DEFAULT false;
ALTER TABLE learning_tasks ALTER COLUMN timed SET DEFAULT true;
CREATE TABLE study_intervals (
 student_id uuid NOT NULL REFERENCES students(id),
 start_at timestamptz NOT NULL,
 end_at timestamptz NOT NULL,
 task_id uuid,
 part text NOT NULL CHECK (part IN ('learn','read','dictate','review','test')),
 PRIMARY KEY(student_id,start_at),
 FOREIGN KEY(task_id,student_id) REFERENCES task_recipients(task_id,student_id),
 CHECK (end_at>start_at AND end_at<=start_at + interval '20 seconds')
);
CREATE INDEX study_task_time ON study_intervals(task_id,student_id) WHERE task_id IS NOT NULL;
