-- +goose Up
ALTER TABLE teachers
  ADD COLUMN preview_first boolean NOT NULL DEFAULT true,
  ADD COLUMN dictation_size integer NOT NULL DEFAULT 5 CHECK (dictation_size IN (0, 5, 10));

-- +goose Down
ALTER TABLE teachers
  DROP COLUMN dictation_size,
  DROP COLUMN preview_first;
