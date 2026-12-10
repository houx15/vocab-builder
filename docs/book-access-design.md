# Book access, book progress, graduation test, printable word lists — design

Status: **agreed with the product owner on 2026-12-10** (decisions.md #75), from the teacher conversation of 2026-12-09.
Not built yet. Build order and gates are in section 7. SPEC §2 / §8 / §12 / §13 get updated when each step is built.

## 0. What the teacher asked for

1. Students are **granted access to a book (册)**, one or several.
2. **Once granted, always granted**: the student keeps that book for good.
3. See **how a book's vocabulary learning is going**.
4. A **book-level test** at the end of a book, i.e. a graduation test.
5. A **printable word list**, from both the teacher's side and the student's side.

## 1. What changes compared with today

| Today (SPEC 8.2/8.3, decisions #66) | Now |
|---|---|
| Every student can open every 册 and unit; 当前册 only picks the default view | A student sees **only the books granted to them** |
| 当前册 is set by the teacher, any book | 当前册 is one of the granted books. The teacher sets it; the student can switch it too (rarely, from the side rail, not the home page) |
| Assigning a unit has no preconditions | Assigning a unit in a book the student doesn't have **also grants that book** (the dialog says so) |
| Data page is per unit | A new **按册 view**: a progress bar per student, which opens the book's word list with each word's status |
| Tests exist only inside a unit (4.8, 4.9) | A **graduation test (毕业测试)** per book: a 听写 (dictation) of the book's words, scored as a percentage, measurement only |
| Only the credentials sheet is printable | **Word-list print pages** for a book or chosen units |

The tutor model (no classes, per-teacher students, optional groups) stays as it is. A grant is per student. Groups are only a quick way to pick students.

## 2. Book access (书的开通)

### 2.1 Rules

- A **grant** = (student, book), with who granted it, when, and how (by the teacher directly, through an assignment, or by migration).
- **Permanent once used.** The teacher can **undo a grant only while the student has no learning record in that book** (no attempts, no unit progress), to fix a wrong tick. After that the grant is locked: 🔒 "已开始学习，不能取消".
- Adding or importing a student asks for the book(s) to grant (instead of today's 当前册 picker). The first granted book becomes 当前册.
- **当前册** is the granted book the home page opens on. The teacher sets it as today. The student can switch it from a small **我的书** entry on the side rail, next to 我的伙伴. With one granted book, the entry just shows the name.
- **Reviews and relearning are never blocked.** Every learnt word is in a granted book, because grants are permanent.
- **Assigning a unit** in a book that some ticked students don't have: the dialog shows "其中 3 人还没有开通《三年级下册》，发布后会一起开通", and publishing grants it (`source = 'assignment'`).
- The teacher's **教材内容** page keeps showing every book.
- The server enforces access. Only books listed in the student's `books` come back from the content endpoint, and attempts or progress for a unit in a book the student doesn't have are rejected (403). Content files stay public hashed CDN files. The gate is the app and the API.

### 2.2 Migration of existing students (nobody loses anything)

Each existing student is granted their 当前册 (or the textbook's first book if unset), plus every book in which they already have unit progress, word states or an assignment. These get `source = 'migration'` and `granted_by` = their teacher.

### 2.3 Data model: everything is recorded

```sql
CREATE TABLE book_grants (                     -- current access
  student_id   uuid NOT NULL REFERENCES students(id),
  book_id      text NOT NULL,                  -- content index book id, e.g. tb1-g3a
  granted_by   uuid NOT NULL REFERENCES teachers(id),
  granted_at   timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL CHECK (source IN ('teacher','assignment','migration')),
  assignment_id uuid REFERENCES student_assignments(id),  -- set when source = 'assignment'
  PRIMARY KEY (student_id, book_id)
);

CREATE TABLE book_grant_events (               -- append-only history, never deleted
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id   uuid NOT NULL REFERENCES students(id),
  book_id      text NOT NULL,
  action       text NOT NULL CHECK (action IN ('grant','undo')),
  source       text NOT NULL CHECK (source IN ('teacher','assignment','migration')),
  teacher_id   uuid NOT NULL REFERENCES teachers(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_grant_events_student_idx ON book_grant_events (student_id, created_at);
```

An undo deletes the `book_grants` row, but the grant and the undo both stay in `book_grant_events`, written in the same transaction. Changes to 当前册 are logged the same way (`current_book_events`: student, from, to, changed by teacher or student, when). Nothing uses these logs yet; they're there for when we need them.

### 2.4 Where the teacher grants

- **学生列表**: an "已开通" column (chips: 三上 · 三下). Bulk action **"开通册…"** for the ticked students, multi-select books. "开通 5 人，已有 2 人".
- **学生详情**: an "已开通的册" card with dates and an undo link while undo is still allowed.
- **教材内容** (per book): "开通给学生…" next to "布置给学生…".

```
学生详情 · 王小明                                        [重置密码]
┌ 已开通的册 ─────────────────────────────────────────────────┐
│ 三年级上册   2026-11-29 开通  · 当前册            🔒 已开始学习 │
│ 三年级下册   2026-12-10 开通                        [取消开通] │
│                                              [ + 开通更多册 ] │
└──────────────────────────────────────────────────────────────┘
```

## 3. Book progress (册学习情况)

No status labels and no extra scores. There's one **progress bar per student per book: `xx / xxx` words**, and clicking it opens the book's full word list with each word's status.

- **xx** = words currently **mastered** in that book (mastered + graduated). **xxx** = words in the book. The bar is segmented in the existing word-status colours (掌握 / 学习中 / 沉睡 / 未学), so "learnt but forgotten" is visible without a separate number. The text shows only `82 / 114`.
- **Word list** (the click target): grouped by unit; each word with its picture, phonics blocks, Chinese and a status chip. A filter row lets you show 全部 / 未学 / 学习中 / 已掌握 / 沉睡. This is the same data as the unit word grid, for one student and one whole book.
- Everything is computed from existing tables (word_states, content index). Nothing new is stored.

**Teacher, Data page**: new **[按册]** tab next to today's per-unit page.

```
数据 · 按册   《三年级上册》 ▾    分组：全部 ▾                          [打印词表]
┌────────┬──────────────────────────────────┬──────────────┐
│ 学生   │ 单词                              │ 毕业测试       │
├────────┼──────────────────────────────────┼──────────────┤
│ 王小明 │ ██████████████████░░░░  82 / 114  │ 85%  12-08   │
│ 李乐   │ ██████░░░░░░░░░░░░░░░░  30 / 114  │ —            │
│ 陈一   │ ░░░░░░░░░░░░░░░░░░░░░░   0 / 114  │ —            │
└────────┴──────────────────────────────────┴──────────────┘
          click a bar → 王小明 · 三年级上册 word list with statuses
```

**Teacher, 学生详情**: one bar per granted book, same click target.

**Student**: the home page shows the 当前册 bar ("三年级上册 · 82 / 114"), and tapping it opens the same word list in the child's style. Dormant words don't need a special call-out, since the daily review already brings them back.

## 4. Graduation test (毕业测试)

### 4.1 Shape

- **One test per book, at the end of the book.** It covers the **whole book** and is taken as a **听写**: hear the word (with picture and Chinese), type the whole word, no hints, no phonics blocks.
- It **builds on the 听写 feature** that is coming soon. The graduation test is a 听写 session in test mode over a fixed set of the book's words. So 听写 should be built first and the test reuses its question screen.
- **Set by the teacher** for chosen students who have the book (only they are listed), with an optional due date. It shows on the student home like an assignment: "毕业测试：三年级上册".
- **Words**: the whole book. The word set is fixed when the teacher creates the test, so every student gets the same words and per-word results compare. **[still open]** All words (114 in 三年级上册, roughly 15–20 min, pausable) or a sample (e.g. 50, evenly across units)? Suggested: the teacher picks, default **全部**.
- **Test mode**: no right/wrong per word, a calm "12 / 114" progress bar, pause and resume (position saved), **taken once**. A retest is a new test.
- **Result for the child**: the **percentage**, plus a friendly end screen. Wrong words are listed (word + Chinese) so they know what to look at.

### 4.2 Measurement only

The test **does not touch mastery or the review schedule**. Answers are stored as attempts with `context = 'book_test'` and are excluded from the state machine (SPEC 6.4). No relearn is triggered.

### 4.3 Results for the teacher

- Test list (a "测试" section under 布置任务): book, date, done / total, average %.
- One test: per student, % and time, with the wrong words and what was typed (useful for spotting ea→ee type confusions). Per word, % correct across students. Per unit, % correct.
- The latest score per student shows in the 按册 table.

### 4.4 Data model

```sql
CREATE TABLE book_tests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id    uuid NOT NULL REFERENCES teachers(id),
  book_id       text NOT NULL,
  word_ids      text[] NOT NULL,           -- the fixed word set, in test order
  content_version text,                    -- content index version at creation (so results stay interpretable)
  due_at        timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE book_test_takers (
  test_id       uuid NOT NULL REFERENCES book_tests(id),
  student_id    uuid NOT NULL REFERENCES students(id),
  assigned_at   timestamptz NOT NULL DEFAULT now(),
  position      int NOT NULL DEFAULT 0,
  started_at    timestamptz,
  completed_at  timestamptz,
  correct_count int,
  total_count   int,
  time_spent_ms bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (test_id, student_id)
);
-- answers: attempts rows, context = 'book_test', new nullable column attempts.book_test_id,
-- answer = what was typed, so error analysis (SPEC 8.4 P2) can use them later.
```

## 5. Printable word list (打印词表)

Printing happens **in the browser** (a print page plus `@media print`, like the credentials sheet). "Save as PDF" covers PDF.

- **Scope**: a whole book, or ticked units. A4 portrait, one table per unit.
- **Versions**:
  - **完整版**: # · 单词 (coloured phonics blocks) · 音标 · 词性 · 中文
  - **默写版**: # · 词性 · 中文 · ______
  - **看英文写中文**: # · 单词 · ______
- **Options**: pictures (off by default), 音标, coloured or plain black blocks, example sentence.
- Header: book · units · date. Footer: page numbers. The answer key is the 完整版 of the same selection.
- **Teacher**: from 教材内容 and Data 按册, any book.
- **Student**: from 我的书 / the book's word list, **granted books only**.
- No per-student "not yet mastered" sheet.

```
打印词表                                                   [打印]
册：三年级上册 ▾   单元：☑U1 ☑U2 ☐U3 …  [全选]
版本：(●) 完整版  ( ) 默写版  ( ) 看英文写中文
选项：☑ 音标  ☑ 彩色拼读块  ☐ 图片  ☐ 例句
─────────── 预览（与打印一致）───────────
Unit 1 On the Farm                         三年级上册 · 2026-12-10
 1  sh ee p   /ʃiːp/   n.   绵羊
 2  sh i p    /ʃɪp/    n.   船
```

## 6. API sketch (to be written into openapi.yaml)

- `GET /student/me` gains `books: [{bookId, grantedAt}]`; `PUT /student/me/current-book` (logged).
- `GET /student/books/{bookId}/words` → word id + status for the word list (or reuse the existing word-state endpoint if it can filter by book).
- Teacher: `POST /teacher/book-grants` `{studentIds[], bookIds[]}` → `{granted, skipped}`; `DELETE /teacher/book-grants/{studentId}/{bookId}` (409 once started).
- The assign endpoint response gains `granted: n`.
- `GET /teacher/books/{bookId}/progress?groupId=` → per student: counts per status + latest test %.
- `GET /teacher/students/{id}/books/{bookId}/words` → the word list with statuses.
- Graduation test: `POST /teacher/book-tests`, `GET /teacher/book-tests`, `GET /teacher/book-tests/{id}`; student `GET /student/book-tests`, `POST /student/book-tests/{id}/start`, answers via the attempts endpoint (`context=book_test`), `POST …/complete`.
- Word lists need no endpoint beyond these (content packs + statuses).

## 7. Build order (layouts → feedback → build, as usual)

1. **Book access**: grants and logs, migration, server gate, 我的书 on the rail, teacher grant UI, auto-grant on assign.
2. **Book progress**: the bars and the word-list view (teacher and student).
3. **Printable word lists.**
4. **听写** (planned separately), then the **graduation test** on top of it.

## 8. Still open

- Graduation test size: all words of the book (suggested default) or a sample the teacher picks?
