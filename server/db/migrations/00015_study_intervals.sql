-- +goose Up
-- A pre-upgrade task has no reliable start of observation.
ALTER TABLE learning_tasks ADD COLUMN timed boolean NOT NULL DEFAULT false;
ALTER TABLE learning_tasks ALTER COLUMN timed SET DEFAULT true;
CREATE TABLE study_intervals (
 student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
 start_at timestamptz NOT NULL,
 end_at timestamptz NOT NULL,
 task_id uuid,
 unit_id text,
 part text NOT NULL CHECK (part IN ('learn','read','dictate','review','test')),
 PRIMARY KEY(student_id,start_at),
 FOREIGN KEY(task_id,student_id) REFERENCES task_recipients(task_id,student_id) ON DELETE CASCADE,
 CHECK (end_at>start_at AND end_at<=start_at + interval '20 seconds')
);
CREATE INDEX study_task_time ON study_intervals(task_id,student_id) WHERE task_id IS NOT NULL;

-- A pupil has one wall clock across all devices. Replay keys are independent
-- of reconstructed wall times, which can shift on a later delivery.
CREATE TABLE study_clock (
 student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
 available_from timestamptz NOT NULL
);
-- Existing sessions may start collecting offline without another login.
INSERT INTO study_clock SELECT id,now() FROM students WHERE deleted_at IS NULL;
CREATE TABLE study_receipts (
 student_id uuid REFERENCES students(id) ON DELETE CASCADE,
 id uuid,
 PRIMARY KEY(student_id,id)
);
