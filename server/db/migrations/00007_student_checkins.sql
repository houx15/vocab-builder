-- +goose Up
-- A teacher's attendance mark is independent of the student's login/activity.
-- Keep the calendar date as originally recorded, even if the app timezone changes.
CREATE TABLE student_checkins (
  teacher_id    uuid NOT NULL REFERENCES teachers(id),
  student_id    uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  local_day     date NOT NULL,
  checked_in_at timestamptz NOT NULL,
  PRIMARY KEY (teacher_id, student_id, local_day)
);
CREATE INDEX student_checkins_teacher_day_idx ON student_checkins (teacher_id, local_day DESC);
-- The dashboard checks the seven-day cooldown across all learned words.
CREATE INDEX attempts_dictation_correct_idx ON attempts (student_id, word_id, client_ts)
  WHERE context='dictation' AND correct;

-- +goose Down
DROP INDEX attempts_dictation_correct_idx;
DROP TABLE student_checkins;
