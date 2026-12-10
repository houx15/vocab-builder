# Book access, book progress, book tests, printable word lists — design draft

Status: **draft for discussion** (2026-12-10), from the teacher conversation of 2026-12-09.
Nothing here is built yet. Decisions marked **[decide]** need the product owner / teacher.
Once agreed, this becomes a decisions.md entry and SPEC §2 / §8 / §12 / §13 edits.

## 0. What the teacher asked for

1. Students are **granted access to a book (册)**, one or several.
2. **Once granted, always granted**: the student keeps that book for good.
3. See **how a book is going**: vocabulary progress per book.
4. A **general comprehension status** (how well the book is really known).
5. A **book-level test**.
6. A **printable word list**, from both the teacher's side and the student's side.

## 1. What changes compared with today

| Today (SPEC 8.2/8.3, decisions #66) | Proposed |
|---|---|
| Every student can open every 册 and unit; 当前册 only picks the default view | A student sees **only the books granted to them** |
| 当前册 is set by the teacher, any book | 当前册 must be one of the granted books; it is the book the home page opens on |
| Assigning a unit has no preconditions | Assigning a unit in a book the student doesn't have **also grants that book** (the dialog says so) |
| Data page is per unit | A new **book view** (progress + comprehension per book), and the unit view stays as it is |
| Tests exist only inside a unit (4.8 group quiz, 4.9 unit quiz) | A **book test** the teacher sets for chosen students |
| Only the credentials sheet is printable | **Word-list print pages** for a book or for chosen units |

The tutor model (no classes, per-teacher students, optional groups) stays as it is. A grant is per student, never per group. A group is only a quick way to pick students, like it is for assignments.

## 2. Book access (书的开通)

### 2.1 Rules

- A **grant** = (student, book), with who granted it and when. Each student holds a set of granted books.
- **Permanent.** There is no revoke once the student has used the book. Mistakes still happen (wrong student ticked), so:
  **[decide]** *Recommended:* the teacher can **undo a grant only while the student has no learning record in that book** (no attempts, no unit progress). After that the grant is locked, and the UI shows a 🔒 with "已开始学习，不能取消".
  Alternative: no undo at all.
- A student **must have at least one book** before they can log in to anything useful. Adding or importing a student asks for the book(s) to grant (it replaces the current "当前册" picker there). The first granted book becomes 当前册.
- **当前册** = the granted book the home page opens on. **[decide]** *Recommended:* the **student can switch** between their granted books on the home page (a small book switcher), and the teacher can still set it. With a single granted book the switcher is hidden.
- **Reviews and relearning are never blocked.** Every word a student has learnt is in a granted book, because grants are permanent. So the daily review needs no change.
- **Assigning a unit** in a book that some ticked students don't have: the assign dialog shows "其中 3 人还没有开通《三年级下册》，发布后会一起开通", and publishing grants the book. (The alternative, blocking the assignment, just makes the teacher do two steps.)
- The **教材内容** page (teacher) keeps showing every book. Teachers aren't limited.
- The server enforces access. Only books listed in the student's `books` come back from the content endpoint, and attempts or progress for a unit in a book the student doesn't have are rejected (403). The content files themselves are public CDN files (hashed names). We don't try to make them secret; the gate is the app and the API, which fits a tutor setting.

### 2.2 Migration of existing students (nobody loses anything)

Each existing student is granted:
- their 当前册 (or the textbook's first book if unset), **plus**
- every book in which they already have unit progress, word states or an assignment.

`granted_by` = their teacher and `granted_at` = migration time, flagged `source = 'migration'` so it is clear these weren't explicit decisions.

### 2.3 Data model

```sql
CREATE TABLE book_grants (
  student_id   uuid NOT NULL REFERENCES students(id),
  book_id      text NOT NULL,              -- e.g. tb1-g3a (content index book id)
  granted_by   uuid NOT NULL REFERENCES teachers(id),
  granted_at   timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL CHECK (source IN ('teacher','assignment','migration')),
  PRIMARY KEY (student_id, book_id)
);
-- students.current_book_id stays; it must reference a granted book (checked in the app, not by FK).
```

There is no `revoked_at`. An undo inside the "not started" window is a real delete. Nothing has happened yet in that window, so there is nothing to keep.

### 2.4 Where the teacher grants

- **学生列表**: a new "已开通" column (chips: 三上 · 三下). Bulk action **"开通册…"** for the ticked students (multi-select books). Students who already have a book are skipped: "开通 5 人，已有 2 人".
- **学生详情**: a "已开通的册" card. It lists the granted books with the date granted and who granted them, an [开通更多] button, and an undo link only while undo is still allowed.
- **教材内容** (per book): a "开通给学生…" button next to the existing "布置给学生…".

```
学生详情 · 王小明                                        [重置密码]
┌ 已开通的册 ─────────────────────────────────────────────────┐
│ 三年级上册   2026-11-29 开通  · 当前册            🔒 已开始学习 │
│ 三年级下册   2026-12-10 开通                        [取消开通] │
│                                              [ + 开通更多册 ] │
└──────────────────────────────────────────────────────────────┘
```

## 3. Book progress and comprehension (册学习情况)

### 3.1 What "comprehension" means here

Everything is derived from data we already keep (word_states, unit_progress, attempts), so no new tracking is needed. For one student × one book:

| Measure | Definition | Why |
|---|---|---|
| **学习进度** units | completed units / units in the book | "how far along" |
| **已学词** learnt | words with status ≠ not_started / words in book | coverage |
| **掌握率** retention | (mastered + graduated) / learnt words | "what's actually known *now*". Dormant words count against it, so it drops if the child stops reviewing |
| **待唤醒** dormant | count of dormant words | what needs attention |
| **长期记住** graduated | count | long-term success |
| **册测试** test | latest book-test score, if any | an independent check (section 4) |
| 学习用时 / 最近学习 | sum of time spent, last activity in this book | effort |

**Comprehension status** is shown as one short label per student/book, built from 掌握率 over the learnt words and a minimum of learnt words:
- 🟢 **扎实** 掌握率 ≥ 85%
- 🟡 **还行** 60–85%
- 🔴 **需要巩固** < 60%
- ⚪ **刚开始** fewer than 10 learnt words (too few to judge)

When a book test exists, its score is shown **next to** the label, not mixed into it. The teacher sees "掌握率 88% · 测试 72%" and can judge the gap herself. A gap like that is useful: it often means recognition is fine but spelling isn't. **[decide]** thresholds (85 / 60 / 10 are guesses).

### 3.2 Teacher: Data page gets a book view

Data page: **[按册] [按单元]** tabs. 按单元 is today's page, unchanged.

按册: pick a book (+ optional group) and the list shows every student who has the book:

```
数据 · 按册   《三年级上册》 ▾    分组：全部 ▾                       [打印词表]
┌────────┬──────────────┬─────────┬────────┬───────┬──────────┬────────┐
│ 学生   │ 单元进度      │ 已学词   │ 掌握率  │ 待唤醒 │ 册测试     │ 状态   │
├────────┼──────────────┼─────────┼────────┼───────┼──────────┼────────┤
│ 王小明 │ ■■■■■□□ 5/7  │ 82/114  │ 91%    │ 3     │ 85% 12-08│ 🟢 扎实 │
│ 李乐   │ ■■□□□□□ 2/7  │ 30/114  │ 63%    │ 11    │ —        │ 🟡 还行 │
│ 陈一   │ □□□□□□□ 0/7  │ 0/114   │ —      │ —     │ —        │ ⚪ 刚开始│
└────────┴──────────────┴─────────┴────────┴───────┴──────────┴────────┘
```

Below it, a **student × unit grid**. Each cell is that unit's 掌握率 for that student, shaded, with a grey cell for not started. Clicking a cell opens the existing unit word grid. This shows at a glance "everyone is weak on Unit 4".

### 3.3 Student detail

The per-unit list is grouped under book headings. Each book header shows the same row of numbers and the status label.

### 3.4 Student side

The book switcher card on home shows the book's progress in kid terms: "三年级上册 · 学会了 82 个词 ⭐ 5/7 单元". There is no "需要巩固" label for the child; the dormant words already come back through daily review.

## 4. Book test (册测试)

### 4.1 Shape

- **Set by the teacher** for one book and chosen students (group shortcuts as with assignments), with an optional due date. It appears on the student home like an assignment: "老师布置了《三年级上册》测试".
- **Which words** **[decide]**:
  *Recommended:* **"学过的词"** (only words the student has learnt in that book). This tests retention and differs per student. The option **"整册"** (every word in the book) tests the same words for everyone, which works as an end-of-term test or as a pre-test before teaching.
- **How many**: a book has ~110+ words, and one question per word would take 15+ minutes for an 8-year-old. Default **30 words**, sampled evenly across units. The teacher can pick 20 / 30 / 50 / 全部.
  For "整册" every student gets the **same sampled words** (fixed when the test is created), so per-word results are comparable across students.
- **Question types**: production matters more in a test than in a review, so each word gets **one** question, roughly in thirds:
  1. 听音选拼写 (as 7.4.1)
  2. 看图/中文选单词 (as 7.4.2)
  3. **听写**: hear the word (+ picture), type the whole word, no hints, no blocks (S5 without the help)
- **Test mode**: no right/wrong feedback per question and no hints. A calm progress bar ("12 / 30"). It can be paused and resumed (position saved like unit progress). It is **taken once**; to test again, the teacher sets a new test (so pre/post comparisons are simply two tests).
- **At the end** (student): score as stars/percent and a friendly message, then **"再学一次"** for the wrong learnt words using the existing short relearn flow (7.5). The child sees which words they missed. **[decide]** whether the student sees the percentage or only stars.

### 4.2 Effect on mastery **[decide]**

*Recommended:* the test is **mostly a measurement**:
- a **wrong** answer on a learnt word → `needs_relearn = true` (it *is* evidence of forgetting; the word becomes dormant and goes through relearn as in 7.2);
- a **correct** answer → recorded only, no schedule change (so a test doesn't skip or delay the spaced reviews);
- words not yet learnt (in an "整册" test) → recorded only.

Alternative: the test is pure measurement, with no effect at all.

### 4.3 Results for the teacher

- Test list (under 布置任务, or a "测试" tab): book, date, students done / total, average.
- One test: per student, score, time, and split by **认读** (types 1–2) vs **拼写** (type 3), plus wrong words. Per word (whole-book tests), the % correct across students. Per unit, the % correct.
- The latest score feeds the 册测试 column in 3.2.

### 4.4 Data model

```sql
CREATE TABLE book_tests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id    uuid NOT NULL REFERENCES teachers(id),
  book_id       text NOT NULL,
  scope         text NOT NULL CHECK (scope IN ('learnt','whole_book')),
  size          int,                       -- NULL = all
  word_ids      text[],                    -- fixed sample for whole_book; NULL for learnt
  due_at        timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE book_test_takers (
  test_id       uuid NOT NULL REFERENCES book_tests(id),
  student_id    uuid NOT NULL REFERENCES students(id),
  questions     jsonb,                     -- generated on first open (word, type); stable on resume
  position      int NOT NULL DEFAULT 0,
  started_at    timestamptz,
  completed_at  timestamptz,
  score         numeric,                   -- correct / total, set on completion
  PRIMARY KEY (test_id, student_id)
);
-- answers are ordinary attempts with context = 'book_test' (+ a test_id column on attempts),
-- so the existing statistics and grapheme analysis (P2) can use them.
```

Setting a test for a student who doesn't have the book is not allowed. The picker only lists students who have it. Unlike unit assignment, it doesn't auto-grant, because testing a book nobody gave them makes no sense.

## 5. Printable word list (打印词表)

Printing happens **in the browser** (a print page plus `@media print`, the same approach as the credentials sheet). "Save as PDF" in the print dialog covers PDF. There's no server-side PDF; the server is small.

### 5.1 What can be printed

- **Scope**: a whole book, or ticked units of it.
- **Layout** (A4 portrait, one table per unit with a unit heading):

| Version | Columns | Use |
|---|---|---|
| **完整版** | # · 单词 (phonics blocks in their colours) · 音标 · 词性 · 中文 · (picture) | study sheet |
| **默写版 (看中文写英文)** | # · 词性 · 中文 · ______ | dictation at home |
| **看英文写中文** | # · 单词 · ______ | meaning check |

- **Options**: show pictures (off by default; with pictures, a 114-word book becomes ~8 pages instead of ~3), show 音标, colour blocks or plain black (for b/w printers), include the example sentence.
- **Teacher only, per student**: "只打印 王小明 待唤醒/没掌握的词" uses the student's word states for a personal revision sheet. This is the most useful variant for a tutor. **[decide]** whether it's in the first version.
- Header: book · units · (student name for personal sheets) · date. Footer: page numbers. An answer key is the 完整版 of the same selection.

### 5.2 Where

- Teacher: 教材内容 (per book / unit), Data 按册 (the [打印词表] button), 学生详情 (personal sheet).
- Student: on home, the granted book → "打印词表". **Only granted books.** Students get 完整版 / 默写版 with no per-student filter (it's a parent printing at home; keep it simple).

```
打印词表                                                   [打印]
册：三年级上册 ▾   单元：☑U1 ☑U2 ☐U3 …  [全选]
版本：(●) 完整版  ( ) 默写版  ( ) 看英文写中文
选项：☑ 音标  ☑ 彩色拼读块  ☐ 图片  ☐ 例句
─────────── 预览（与打印一致）───────────
Unit 1 On the Farm                         三年级上册 · 2026-12-10
 1  sh ee p   /ʃiːp/   n.   绵羊
 2  sh i p    /ʃɪp/    n.   船
 …
```

## 6. API sketch (to be written into openapi.yaml)

- `GET /student/me` gains `books: [{bookId, grantedAt}]` and `currentBookId`; `PUT /student/me/current-book`.
- Teacher: `POST /teacher/book-grants` `{studentIds[], bookIds[]}` → `{granted, skipped}`; `DELETE /teacher/book-grants/{studentId}/{bookId}` (409 once started).
- Assign endpoint response gains `granted: n`.
- `GET /teacher/books/{bookId}/progress?groupId=` → rows of section 3.1 + the unit grid.
- Book tests: `POST /teacher/book-tests`, `GET /teacher/book-tests`, `GET /teacher/book-tests/{id}`; student `GET /student/book-tests`, `POST /student/book-tests/{id}/start`, answers via the existing attempts endpoint (`context=book_test`), `POST …/complete`.
- Word lists need no new endpoint (content packs + word states the teacher can already read). Exception: the personal sheet needs `GET /teacher/students/{id}/word-states?bookId=` if the current endpoint is per unit.

## 7. Suggested order (following the usual layout → feedback → build gates)

1. **Book access** (grants, migration, server gate, student book switcher, teacher grant UI, assign auto-grant). This changes what students see, so it goes first.
2. **Printable word lists** (small, independent, immediately useful to the teacher).
3. **Book progress / comprehension view** (read-only; just queries over existing data).
4. **Book test** (the biggest: new student flow, new tables, teacher results).

For each step, layouts first for a round of feedback, then the full build and e2e.

## 8. Open decisions (summary)

1. Undo a grant only while not started (recommended), or never?
2. Can the student switch 当前册 themselves among granted books (recommended), or teacher only?
3. Comprehension thresholds 85% / 60% / at least 10 learnt words: OK?
4. Book test default scope: 学过的词 (recommended) or 整册? Default size 30?
5. Test effect: wrong → relearn, correct → no change (recommended), or pure measurement?
6. Does the child see a test percentage, or only stars?
7. Personal "not-yet-mastered" word sheet in the first version?
8. Is the grant date needed for anything else the teacher does (e.g. billing per book)? If so, a 开通记录 export may be worth adding.
