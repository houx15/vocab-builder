-- +goose Up
-- A roster is frozen on publish. The group label survives a subsequent rename or removal.
CREATE TABLE learning_tasks (
  id uuid PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES teachers(id),
  group_id uuid REFERENCES student_groups(id) ON DELETE SET NULL,
  group_name text,
  assigned_at timestamptz NOT NULL,
  due_at timestamptz,
  cancelled_at timestamptz,
  rank_enabled boolean NOT NULL DEFAULT true,
  pace text NOT NULL DEFAULT 'normal' CHECK(pace IN ('slow','normal','fast')),
  shuffle boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '',
  legacy boolean NOT NULL DEFAULT false
);
CREATE INDEX learning_tasks_teacher ON learning_tasks(teacher_id, assigned_at DESC);
CREATE TABLE task_modules (
  task_id uuid NOT NULL REFERENCES learning_tasks(id) ON DELETE CASCADE,
  unit_id text NOT NULL,
  module text NOT NULL CHECK(module IN ('read','learn','dictate')),
  ordinal int NOT NULL,
  version text NOT NULL,
  word_ids text[] NOT NULL,
  PRIMARY KEY(task_id, unit_id, module)
);
CREATE TABLE task_recipients (
  task_id uuid NOT NULL REFERENCES learning_tasks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '',
  PRIMARY KEY(task_id,student_id)
);
CREATE INDEX task_recipients_student ON task_recipients(student_id,assigned_at);
CREATE TABLE task_papers (
  task_id uuid NOT NULL,
  student_id uuid NOT NULL,
  unit_id text NOT NULL,
  part int NOT NULL CHECK(part > 0),
  dictation_id uuid NOT NULL UNIQUE REFERENCES dictations(id) ON DELETE CASCADE,
  PRIMARY KEY(task_id,student_id,unit_id,part),
  FOREIGN KEY(task_id,student_id) REFERENCES task_recipients(task_id,student_id) ON DELETE CASCADE
);
CREATE INDEX task_papers_shared ON task_papers(student_id,unit_id,part);
CREATE TABLE reading_receipts (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  unit_id text NOT NULL,
  occurred_at timestamptz NOT NULL
);
CREATE INDEX reading_receipts_student ON reading_receipts(student_id,unit_id,occurred_at);
CREATE TABLE student_sprouts (
  student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('sprout1','sprout2','sprout3'))
);
CREATE TABLE leaf_awards (
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  unit_id text NOT NULL,
  spelling text NOT NULL,
  meaning text NOT NULL,
  earned_at timestamptz NOT NULL,
  PRIMARY KEY(student_id,spelling,meaning)
);
-- There is no former class/task identity to infer. Keep every existing allocation distinct.
INSERT INTO learning_tasks(id,teacher_id,assigned_at,due_at,rank_enabled,legacy)
SELECT id,assigned_by,created_at,due_at,false,true FROM student_assignments;
INSERT INTO task_modules(task_id,unit_id,module,ordinal,version,word_ids)
SELECT id,unit_id,'learn',0,'legacy','{}' FROM student_assignments;
INSERT INTO task_recipients(task_id,student_id,assigned_at)
SELECT id,student_id,created_at FROM student_assignments;

-- +goose Down
DROP TABLE leaf_awards,student_sprouts,reading_receipts,task_papers,task_recipients,task_modules,learning_tasks;
