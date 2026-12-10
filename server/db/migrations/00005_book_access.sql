-- +goose Up
-- Books are granted per student (decisions.md #75, docs/book-access-design.md).
-- Existing students are granted their books by a one-off backfill in Go at server start
-- (httpapi.Server.RunBackfills): it needs the content index to map units to books and to know
-- the textbook's first book, which SQL cannot see. data_backfills records that it ran, so a
-- grant a teacher later undoes is never re-created.

-- current access: one row per (student, book)
CREATE TABLE book_grants (
  student_id    uuid NOT NULL REFERENCES students(id),
  book_id       text NOT NULL,
  granted_by    uuid NOT NULL REFERENCES teachers(id),
  granted_at    timestamptz NOT NULL DEFAULT now(),
  source        text NOT NULL CHECK (source IN ('teacher','assignment','migration')),
  assignment_id uuid REFERENCES student_assignments(id) ON DELETE SET NULL,
  PRIMARY KEY (student_id, book_id)
);

-- append-only history of grants and undos (kept even when the grant row is deleted)
CREATE TABLE book_grant_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id    uuid NOT NULL REFERENCES students(id),
  book_id       text NOT NULL,
  action        text NOT NULL CHECK (action IN ('grant','undo')),
  source        text NOT NULL CHECK (source IN ('teacher','assignment','migration')),
  teacher_id    uuid NOT NULL REFERENCES teachers(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_grant_events_student_idx ON book_grant_events (student_id, created_at);

-- append-only history of 当前册 changes (by the teacher or by the student)
CREATE TABLE current_book_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id    uuid NOT NULL REFERENCES students(id),
  from_book_id  text,
  to_book_id    text,
  changed_by    text NOT NULL CHECK (changed_by IN ('teacher','student','system')),
  teacher_id    uuid REFERENCES teachers(id),            -- set when changed_by = 'teacher'
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX current_book_events_student_idx ON current_book_events (student_id, created_at);

-- one-off data jobs that must run exactly once (see above)
CREATE TABLE data_backfills (
  name          text PRIMARY KEY,
  done_at       timestamptz NOT NULL DEFAULT now(),
  detail        jsonb
);

-- graduation test (毕业测试): a fixed sample of a book's words, typed 听写, measurement only
CREATE TABLE book_tests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      uuid NOT NULL REFERENCES teachers(id),
  textbook_id     text NOT NULL,
  book_id         text NOT NULL,
  word_ids        text[] NOT NULL,                     -- the fixed sample, in test order
  unit_ids        text[] NOT NULL,                     -- unit of each word (same order)
  requested_size  int NOT NULL,
  content_version text NOT NULL,                       -- pack versions at creation, for interpreting results later
  due_at          timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_tests_teacher_idx ON book_tests (teacher_id, created_at DESC);

CREATE TABLE book_test_takers (
  test_id         uuid NOT NULL REFERENCES book_tests(id),
  student_id      uuid NOT NULL REFERENCES students(id),
  assigned_at     timestamptz NOT NULL DEFAULT now(),
  position        int NOT NULL DEFAULT 0,              -- number of words answered
  started_at      timestamptz,
  completed_at    timestamptz,
  correct_count   int,
  total_count     int,
  time_spent_ms   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (test_id, student_id)
);
CREATE INDEX book_test_takers_student_idx ON book_test_takers (student_id);

-- test answers are attempts (context book_test) tied to their test; never fed to the mastery state machine
ALTER TABLE attempts DROP CONSTRAINT attempts_context_check;
ALTER TABLE attempts ADD CONSTRAINT attempts_context_check
  CHECK (context IN ('learn','group_quiz','unit_quiz','review','relearn','book_test'));
ALTER TABLE attempts ADD COLUMN book_test_id uuid REFERENCES book_tests(id);
CREATE UNIQUE INDEX attempts_book_test_word_key ON attempts (book_test_id, student_id, word_id) WHERE book_test_id IS NOT NULL;

-- +goose Down
DROP INDEX attempts_book_test_word_key;
DELETE FROM attempts WHERE context = 'book_test';
ALTER TABLE attempts DROP COLUMN book_test_id;
ALTER TABLE attempts DROP CONSTRAINT attempts_context_check;
ALTER TABLE attempts ADD CONSTRAINT attempts_context_check
  CHECK (context IN ('learn','group_quiz','unit_quiz','review','relearn'));
DROP TABLE book_test_takers;
DROP TABLE book_tests;
DROP TABLE data_backfills;
DROP TABLE current_book_events;
DROP TABLE book_grant_events;
DROP TABLE book_grants;
