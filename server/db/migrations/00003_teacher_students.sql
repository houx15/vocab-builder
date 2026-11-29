-- +goose Up
-- No more classes (decisions.md #66): every student belongs to one teacher, can be in any number
-- of the teacher's groups, and has a current book (当前册). Assignments are per student.
-- Existing data is preserved: each class becomes a group with the same id, name and students,
-- and each class assignment becomes one assignment per (non-deleted) student of that class.

-- students: owner, textbook and current book
ALTER TABLE students ADD COLUMN teacher_id uuid REFERENCES teachers(id);
ALTER TABLE students ADD COLUMN textbook_id text;
ALTER TABLE students ADD COLUMN current_book_id text;   -- NULL = the textbook's first book
UPDATE students s SET teacher_id = c.teacher_id, textbook_id = c.textbook_id
FROM classes c WHERE c.id = s.class_id;
ALTER TABLE students ALTER COLUMN teacher_id SET NOT NULL;
ALTER TABLE students ALTER COLUMN textbook_id SET NOT NULL;
CREATE INDEX students_teacher_id_idx ON students (teacher_id);

-- optional groups (hard delete; memberships go with the group)
CREATE TABLE student_groups (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      uuid NOT NULL REFERENCES teachers(id),
  name            text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX student_groups_teacher_id_idx ON student_groups (teacher_id);

CREATE TABLE student_group_members (
  group_id        uuid NOT NULL REFERENCES student_groups(id) ON DELETE CASCADE,
  student_id      uuid NOT NULL REFERENCES students(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, student_id)
);
CREATE INDEX student_group_members_student_id_idx ON student_group_members (student_id);

INSERT INTO student_groups (id, teacher_id, name, created_at)
SELECT id, teacher_id, name, created_at FROM classes;
INSERT INTO student_group_members (group_id, student_id)
SELECT class_id, id FROM students WHERE deleted_at IS NULL;

-- per-student assignments
CREATE TABLE student_assignments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      uuid NOT NULL REFERENCES students(id),
  unit_id         text NOT NULL,
  due_at          timestamptz,
  assigned_by     uuid NOT NULL REFERENCES teachers(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, unit_id)
);
CREATE INDEX student_assignments_unit_id_idx ON student_assignments (unit_id);

INSERT INTO student_assignments (student_id, unit_id, due_at, assigned_by, created_at)
SELECT DISTINCT ON (s.id, a.unit_id) s.id, a.unit_id, a.due_at, c.teacher_id, a.created_at
FROM assignments a
JOIN classes c ON c.id = a.class_id
JOIN students s ON s.class_id = a.class_id AND s.deleted_at IS NULL
ORDER BY s.id, a.unit_id, a.created_at;

-- credential sheets belong to the teacher. Batches are encrypted with their class id as
-- associated data and live at most CREDENTIAL_BATCH_TTL_MINUTES, so they are dropped, not re-keyed.
DELETE FROM credential_batches;
DROP INDEX credential_batches_class_created_idx;
ALTER TABLE credential_batches DROP COLUMN class_id;
ALTER TABLE credential_batches ADD COLUMN teacher_id uuid NOT NULL REFERENCES teachers(id);
CREATE INDEX credential_batches_teacher_created_idx ON credential_batches (teacher_id, created_at DESC);

-- classes are gone
DROP TABLE assignments;
DROP INDEX students_class_id_idx;
ALTER TABLE students DROP COLUMN class_id;
DROP TABLE classes;

-- +goose Down
-- Best effort: one class per (teacher, textbook) named 全部学生 holding all of that teacher's
-- students; groups and current books are dropped; per-student assignments collapse into one
-- class assignment per unit (earliest due date).
CREATE TABLE classes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id      uuid NOT NULL REFERENCES teachers(id),
  name            text NOT NULL,
  class_code      char(6) UNIQUE NOT NULL,
  textbook_id     text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX classes_teacher_id_idx ON classes (teacher_id);
INSERT INTO classes (teacher_id, name, class_code, textbook_id)
SELECT DISTINCT teacher_id, '全部学生',
  upper(substr(translate(md5(random()::text || teacher_id::text || textbook_id), '01', 'ab'), 1, 6)),
  textbook_id
FROM students;

ALTER TABLE students ADD COLUMN class_id uuid REFERENCES classes(id);
UPDATE students s SET class_id = c.id FROM classes c
WHERE c.teacher_id = s.teacher_id AND c.textbook_id = s.textbook_id;
ALTER TABLE students ALTER COLUMN class_id SET NOT NULL;
CREATE INDEX students_class_id_idx ON students (class_id);

CREATE TABLE assignments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id        uuid NOT NULL REFERENCES classes(id),
  unit_id         text NOT NULL,
  due_at          timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assignments_class_id_idx ON assignments (class_id);
INSERT INTO assignments (class_id, unit_id, due_at, created_at)
SELECT s.class_id, sa.unit_id, min(sa.due_at), min(sa.created_at)
FROM student_assignments sa JOIN students s ON s.id = sa.student_id
GROUP BY s.class_id, sa.unit_id;

DELETE FROM credential_batches;
DROP INDEX credential_batches_teacher_created_idx;
ALTER TABLE credential_batches DROP COLUMN teacher_id;
ALTER TABLE credential_batches ADD COLUMN class_id uuid NOT NULL REFERENCES classes(id);
CREATE INDEX credential_batches_class_created_idx ON credential_batches (class_id, created_at DESC);

DROP TABLE student_assignments;
DROP TABLE student_group_members;
DROP TABLE student_groups;
DROP INDEX students_teacher_id_idx;
ALTER TABLE students DROP COLUMN current_book_id;
ALTER TABLE students DROP COLUMN textbook_id;
ALTER TABLE students DROP COLUMN teacher_id;
