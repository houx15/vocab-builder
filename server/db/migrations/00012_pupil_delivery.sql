-- +goose Up
CREATE TABLE task_positions (
 task_id uuid NOT NULL, student_id uuid NOT NULL, unit_id text NOT NULL,
 position jsonb NOT NULL, client_ts timestamptz NOT NULL,
 PRIMARY KEY(task_id,student_id,unit_id),
 FOREIGN KEY(task_id,student_id) REFERENCES task_recipients ON DELETE CASCADE
);
CREATE TABLE progress_events (
 student_id uuid REFERENCES students ON DELETE CASCADE, event_id uuid,
 PRIMARY KEY(student_id,event_id)
);
CREATE TABLE photo_receipts (
 dictation_id uuid PRIMARY KEY REFERENCES dictations ON DELETE CASCADE, digest bytea NOT NULL
);
-- +goose Down
DROP TABLE photo_receipts,progress_events,task_positions;
