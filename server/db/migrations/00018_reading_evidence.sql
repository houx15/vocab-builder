-- +goose Up
-- First voiced and first self-declared attempt stay distinct. No audio.
ALTER TABLE task_sentence_plays ADD COLUMN voice_ms integer,
 ADD COLUMN voiced_at timestamptz, ADD COLUMN declared_at timestamptz;
CREATE TABLE self_sentence_plays (
 student_id uuid REFERENCES students ON DELETE CASCADE,
 day date NOT NULL, unit_id text NOT NULL, turn_id text NOT NULL,
 total integer NOT NULL CHECK(total>0), played_at timestamptz NOT NULL,
 voice_ms integer, voiced_at timestamptz, declared_at timestamptz,
 PRIMARY KEY(student_id,day,unit_id,turn_id)
);
