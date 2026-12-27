-- +goose Up
-- Keep the original publication invariant. Older clients still see a submission
-- with an empty verdict array until the very last spelling is resolved.
ALTER TABLE dictations ADD COLUMN IF NOT EXISTS partial_marks jsonb;
UPDATE dictations SET partial_marks=verdicts, verdicts='[]', published_at=NULL
WHERE verdicts @> '[{"spelling":"unclear"}]';
