-- +goose Up
-- Each child receives a separate paper, with a frozen, ordered answer key.
-- Status is derived from the submission and publication timestamps.
CREATE TABLE dictations (
  id             uuid PRIMARY KEY,
  teacher_id     uuid NOT NULL REFERENCES teachers(id),
  student_id     uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  redo_of        uuid UNIQUE REFERENCES dictations(id) ON DELETE CASCADE,
  title          text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 64),
  pace           text NOT NULL CHECK (pace IN ('slow','normal','fast')),
  words          jsonb NOT NULL CHECK (jsonb_array_length(words) BETWEEN 1 AND 50),
  created_at     timestamptz NOT NULL,
  due_at         timestamptz,
  submitted_at   timestamptz,
  published_at   timestamptz,
  verdicts       jsonb NOT NULL DEFAULT '[]'::jsonb,
  comment        text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 300),
  CHECK ((published_at IS NULL AND verdicts = '[]'::jsonb)
    OR (published_at IS NOT NULL AND submitted_at IS NOT NULL AND jsonb_array_length(verdicts) = jsonb_array_length(words)))
);
CREATE INDEX dictations_teacher_idx ON dictations (teacher_id, created_at DESC);
CREATE INDEX dictations_student_idx ON dictations (student_id, created_at DESC);

-- The private object store holds JPEGs. PostgreSQL holds only the ordered keys.
CREATE TABLE dictation_photos (
  dictation_id uuid NOT NULL REFERENCES dictations(id) ON DELETE CASCADE,
  page         integer NOT NULL CHECK (page BETWEEN 1 AND 6),
  storage_key  text NOT NULL UNIQUE CHECK (storage_key LIKE 'dictations/%'),
  created_at   timestamptz NOT NULL,
  PRIMARY KEY (dictation_id, page)
);
CREATE INDEX dictation_photos_created_idx ON dictation_photos (created_at);

-- Durable compensation for interrupted uploads and failed OSS deletes.
-- A deletion request survives a student's hard deletion, with no student FK.
CREATE TABLE dictation_photo_deletions (
  storage_key  text PRIMARY KEY CHECK (storage_key LIKE 'dictations/%'),
  delete_after timestamptz NOT NULL
);
CREATE INDEX dictation_photo_deletions_due_idx ON dictation_photo_deletions (delete_after);

-- Enqueue on both expiration and cascaded student erasure, transactionally.
-- +goose StatementBegin
CREATE FUNCTION enqueue_dictation_photo_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO dictation_photo_deletions (storage_key, delete_after) VALUES (OLD.storage_key, 'epoch');
  RETURN OLD;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER dictation_photo_deleted AFTER DELETE ON dictation_photos
  FOR EACH ROW EXECUTE FUNCTION enqueue_dictation_photo_deletion();

ALTER TABLE attempts DROP CONSTRAINT attempts_context_check;
ALTER TABLE attempts ADD CONSTRAINT attempts_context_check
  CHECK (context IN ('learn','group_quiz','unit_quiz','review','relearn','book_test','dictation'));

-- +goose Down
DELETE FROM attempts WHERE context = 'dictation';
ALTER TABLE attempts DROP CONSTRAINT attempts_context_check;
ALTER TABLE attempts ADD CONSTRAINT attempts_context_check
  CHECK (context IN ('learn','group_quiz','unit_quiz','review','relearn','book_test'));
DROP TABLE dictation_photos;
DROP FUNCTION enqueue_dictation_photo_deletion();
DROP TABLE dictation_photo_deletions;
DROP TABLE dictations;
