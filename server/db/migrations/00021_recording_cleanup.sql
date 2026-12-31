-- +goose Up
-- Also track uploads that never get registered (closed browser or deleted account).
CREATE TABLE recording_cleanup (
    storage_key text PRIMARY KEY,
    due_at timestamptz NOT NULL
);
CREATE INDEX recording_cleanup_due ON recording_cleanup(due_at);
CREATE INDEX recording_sentence ON recordings(student_id, unit_id, text_id, sentence_id, activity, client_ts DESC);
-- +goose StatementBegin
CREATE FUNCTION enqueue_recording_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO recording_cleanup VALUES (OLD.storage_key, '-infinity')
  ON CONFLICT (storage_key) DO UPDATE SET due_at = excluded.due_at;
  RETURN OLD;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER recording_cleanup_on_delete AFTER DELETE ON recordings
FOR EACH ROW EXECUTE FUNCTION enqueue_recording_cleanup();

-- +goose Down
DROP TRIGGER recording_cleanup_on_delete ON recordings;
DROP FUNCTION enqueue_recording_cleanup();
DROP INDEX recording_sentence;
DROP TABLE recording_cleanup;
