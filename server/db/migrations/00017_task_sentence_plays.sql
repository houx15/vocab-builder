-- +goose Up
-- One pressable turn may comprise multiple source sentence fragments.
-- Historical completion receipts do not establish that audio was played.
CREATE TABLE task_sentence_plays (
    task_id uuid NOT NULL,
    student_id uuid NOT NULL,
    unit_id text NOT NULL,
    turn_id text NOT NULL,
    page_number integer,
    total integer NOT NULL CHECK (total > 0),
    played_at timestamptz NOT NULL,
    PRIMARY KEY (task_id, student_id, unit_id, turn_id),
    FOREIGN KEY (task_id, student_id) REFERENCES task_recipients ON DELETE CASCADE
);
