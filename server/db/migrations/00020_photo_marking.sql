-- +goose Up
-- Only a new submission can enter the queue. Existing photos remain private.
ALTER TABLE dictations ADD COLUMN marking_state text NOT NULL DEFAULT '',
  ADD COLUMN marking_after timestamptz, ADD COLUMN marking_tries integer NOT NULL DEFAULT 0;
CREATE INDEX dictations_marking_due ON dictations(marking_after) WHERE marking_after IS NOT NULL;
CREATE TABLE marking_spend (
  week date PRIMARY KEY,
  micro_yuan bigint NOT NULL CHECK (micro_yuan >= 0)
);
