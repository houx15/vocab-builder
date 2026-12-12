# 听写 (Dictation) — Design and Verification Standard

Status: **signed off** (2026-12-10). The original design below covers the full target.
The [teacher workflow](teacher-today.md) supports optional, teacher-initiated OCR drafts for anonymous papers. A teacher reviews and publishes the result.
[OSS and the standalone Qwen benchmark](dictation-integration-2026-12-12.md) have been tested on kookat.
The reader measures transcription and spelling. The automatic grading pipeline and the
remaining §9.2 metrics are still planned. No automatic grades are published.
The deployed version has not been changed by this local work.
Decision points are marked **[DP-n]** with a recommendation; everything else is a proposal that
becomes binding once signed off and is then logged in `decisions.md`.

---

## 1. What it is

A teacher-assigned review module. The app reads up to 50 words aloud, with no picture,
spelling or hint on screen; the child writes each word on paper (英文 → 中文 → 词性),
photographs the paper, and gets a score and a short comment. Spelling must be exact;
中文 and 词性 are encouraged but judged leniently.

It is the strongest recall check in the app (from sound only, no choices, no hints), so wrong
words feed back into the existing review/relearn loop.

### Spec change this requires

SPEC 1.3 lists **运行时调用大模型** as out of scope. Grading handwriting needs a vision model at
runtime, so this feature deliberately reverses that for this module only. Scope of the
exception: only the dictation grader calls a model; it sends only photos and the word key
(never names, student numbers or other data); keys stay on the server.

---

## 2. Which words are dictated

### 2.1 The system picks the words (decided 2026-12-10)

Words only ever come from the textbook content packs (no free typing): a word in a dictation is
always a `wordId` with its `text`, `zh`, `pos`, audio and example sentence.

**The teacher does not choose words.** Assigning a dictation is: pick students → (optionally
change the number of words, default `DICTATION_DEFAULT_WORDS` = 20) → publish. The server builds
**each student's own list** from what that student has learned (2.2). The publish dialog shows a
preview per student ("小明 20 个词: sheep, ship, …"); the teacher *can* open a student's list and
remove a word or add one from 教材内容, but this is meant to be rare, so it sits behind a small
"调整" link, not in the main flow.

**Scope = the student's current textbook** (decided 2026-12-10, product feedback). Words come only
from the textbook the student is on now (`students.textbook_id`; the textbook structure is being
built on another branch), never from another textbook the child may have used before. Within it,
the default is every unit the student has learned. Optional, also rare: narrow it to some units
("只从 Unit 1–2 里出"), e.g. right before a school test.

### 2.2 How the list is picked

Candidates = words **of the student's current textbook**, in the scope, that **the student has learned** (has a `word_states` row; never a
word they have not started). Words dictated **correctly** to this student in the last
`DICTATION_COOLDOWN_DAYS` (7) are left out. Ordered by need, take the first N:

1. `needs_relearn` (got it wrong in review or an earlier dictation, not relearned yet)
2. Dormant by overdue review (6.2 rule 2), most overdue first
3. `learning` (finished S5 but never spelled right without help)
4. Spelling mistakes in the last 30 days (`S5_spell` / `MC_listen_spelling` / `D_spell` wrong), most first
5. Learned in the last 14 days and never dictated, newest unit first (so a dictation also checks
   what was just taught, not only old weak spots)
6. Due for review within the next 3 days, soonest first
7. Everything else learned, least recently correct first (`last_correct_at`, oldest first)
8. Graduated words, only when nothing else is left

Ties break by unit order then word order, so the result is deterministic and testable. If
fewer than N candidates exist the list is just shorter (the teacher sees "小明 只有 12 个可听写的词";
a student with no learned words cannot be given a dictation, and the dialog says why).

### 2.3 Other rules

- **Textbook and book grants** (decisions.md #75): candidates are learned words of the current
  textbook, so they always come from books the student has been granted; the 调整 search only offers
  words from the student's current textbook (granted books first).

- Hard cap `DICTATION_MAX_WORDS` = 50; minimum 1.
- **Teacher adds a word the student has not learned** (via 调整): allowed, with a warning
  "小明 还没学过 xx".
- **Order**: 打乱顺序 on by default; the order actually used is stored per student, since grading
  relies on it.
- **Duplicates** (the same spelling in two units, e.g. `red` in g3a and g3b): de-duplicated by
  spelling; the earliest unit's entry wins.
- **Homophones**: if a word sounds like another word **the same student could know**
  (`sea`/`see`, `two`/`too`, `right`/`write` …), the player reads the word, then its example
  sentence, then the word again, so the child can tell which one is meant. The homophone groups
  are a small list in the pipeline that writes `homophoneOf` into the pack. In the current PEP
  content `sea`/`see` already occur together.

### 2.4 Edge cases in the current content

The PEP test content has 145 distinct words. Spelling rules must cover:

| Case | Example | Rule (3.1) |
|---|---|---|
| Capital letter | `Miss` | Case is ignored by default. |
| Space | `red panda` | Space required; any amount of whitespace counts as one space. |
| Apostrophe | `o'clock` | `'` `’` `‘` are all the same; a missing apostrophe is wrong. |
| British spelling | `colour`, `mum` | US variant also accepted (`color`, `mom`), via `spellingVariants`. |
| Several meanings / classes | `n./v.`, `更矮的；更短的` | Any one listed class or meaning counts. |

---

## 3. Grading rules (what counts as right)

### 3.1 Spelling — exact, decided by code, never by the model

`normalize(s)` = Unicode NFKC → trim → collapse whitespace to one space → map `’ ‘ ´ \`` to `'` →
lowercase → strip one trailing `.`. 

Correct ⇔ `normalize(written) == normalize(target)` or equals the normalized form of one of the
word's accepted variants (`spellingVariants` in the pack: the US spelling of British words).

Everything else is wrong. There is no "close enough": `sheap` for `sheep` is wrong. Specifically:

| Written | Result |
|---|---|
| nothing on that line | **没写** (counts as wrong) |
| crossed out, with a new answer next to it | the new answer is judged |
| crossed out, nothing else | 没写 |
| two different answers, neither crossed out | wrong, flagged for teacher |
| the reader cannot tell a letter (`a` vs `d`, `u` vs `v`) | **看不清**: not decided, goes to the teacher |
| a homophone that is a real word (`see` for `sea`) | wrong (the sentence told them which one) |

### 3.2 中文 meaning — lenient, judged by a text model, never "wrong" to the child

Internally four results: **对** / **接近** / **不对** / **没写** (the teacher sees these). The child
never sees 中文 marked wrong: anything other than 对 is **circled** (圈出来) with the textbook meaning
shown next to it, the way a teacher circles something on paper to look at again (4.4).

- 对: means the same as any one sense in `zh` (`母亲` = `妈妈`; `书桌` for `书桌；课桌`); wrong
  characters that sound the same are 对 (`书卓`); missing 的 on an adjective is 对.
- 接近: right area, wrong detail (`更高的` for `taller` written as `高的`; `动物` for `熊猫`).
- 不对: a different meaning, or pinyin / English instead of Chinese.

### 3.3 词性 — lenient, mostly code

Accepted forms for each class: `n.` = `n` / `名` / `名词`; `v.` = `v` / `动` / `动词`; same pattern
for `adj.` `adv.` `num.` `pron.` `interj.` `det.` `modal v.` Any one of the word's listed classes
counts (`n./v.` accepts either). Anything else is 不对, an empty cell is 没写. Only odd
handwritten forms the code does not recognise go to the model. As with 中文, the child never sees
词性 marked wrong: 不对 and 没写 are circled with the right class shown.

### 3.4 Score, grade and comment (decided 2026-12-10)

- **Score = spelling only, exact**: **拼写 正确数 / 总词数**, e.g. **17 / 20**. The denominator is
  always the number of words dictated; 没写 counts as not correct. 中文 and 词性 never change the
  score or the grade.
- **Grade** from the spelling percentage (`DICTATION_GRADE_BANDS`, default):

  | Spelling | Grade |
  |---|---|
  | 100% | **A+ 全对** |
  | ≥ 90% | **A 优秀** |
  | ≥ 75% | **B 良好** |
  | ≥ 60% | **C 合格** |
  | < 60% | **继续加油** (no failing letter for a child) |

- While lines still wait for the teacher (看不清), the score shows the lines decided so far and says
  how many are waiting ("17 / 20 · 还有 1 个老师确认中"); the grade appears once every line is final
  (with auto-publish that is immediate in most cases).
- 中文 and 词性 are reported as **praise**, not as a score: "中文意思写对了 18 个，词性写对了 15 个".
  Circled items are mentioned gently ("圈出来的地方，再看一看书上的意思"), never as 错.

The comment is 2–3 short sentences in Chinese for the child: what was done well first (spelling
and the correct 中文 / 词性), then the one spelling pattern to watch (taken from the mistakes, e.g.
"ee 和 ea 容易写混：sheep, feet"), then encouragement. It is written by the text model from the
graded table only and must not call a 中文 / 词性 item wrong; if the model fails, a fixed template
fills in the counts and the misspelled words.

---

## 4. The child's experience

### 4.1 Before starting

Card on the student home, under 老师布置的任务: **听写 · Unit 1–2 复习 · 30 个词 · 截止 12月14日**.

Start screen: "准备好纸和笔" with a picture of a correctly laid-out sheet. **Sheet layout = a grid
of numbered boxes, 3 per row** (decided 2026-12-10; one line per word was rejected): one word per
box, **英文 on top, 中文 and 词性 underneath** (e.g. box 1: `sheep` / `绵羊 n.`). A **template**: a
printable sheet with the numbered boxes (20 words fit one page; strongly recommended, and the box
borders help the reader keep each answer with its number). Children without a printer draw the
boxes on any paper, copying the picture. A test-sound button.

### 4.2 Listening

- The screen shows only: **第 12 个 / 共 30 个** (big), a sound-wave animation (moves with the
  actual audio via the Web Audio analyser; gentle idle wave while waiting), a ring that counts down
  to the next word, and a **writing hint**: one empty box of the sheet with the current number,
  `英文` on top and `中文 · 词性` underneath, so the child always knows where and what to write.
  It never shows anything about the word itself.
- Each word: play → 2 s pause → play again (homophones: word → example sentence → word). Then
  wait the gap and move on automatically.
- Gap by pace **[teacher setting]**: 慢 15 s / 中 10 s / 快 6 s, default 中. The child can adjust
  one step slower or faster during the dictation.
- Controls: **暂停 / 继续**, **再听一遍** (teacher can turn it off or cap it, default unlimited),
  **下一个** (skip the rest of the wait). No "previous": numbering must stay in step with the paper.
- Leaving the app pauses; coming back resumes at the same word (position saved on the device
  and on the server, like unit progress).
- All of it works offline once started (the audio is prefetched before the first word).
- We record per word: replays, pauses, time spent. The teacher sees it (a word replayed 4 times is
  telling); it does not affect the score.

### 4.3 Photos

- After the last word: "拍下你的听写纸". The child adds 1–6 photos (camera or album), sees
  thumbnails, can delete and retake, then taps 交给老师.
- Before upload, on the device: shrink to ≤ 1600 px on the long side, JPEG, strip EXIF/location.
- Quick checks before upload, with a child-friendly message: image too dark or too blurry
  (simple brightness / sharpness measure) → "照片有点暗，再拍一张吧".
- The listening part and the photo part are separate: a child can finish listening in class and
  upload at home later.

### 4.4 Result

- While grading (target < 60 s): a waiting animation, "老师正在批改…". The child may leave; the
  result shows up on the home card later.
- Result page: the grade and **拼写 17 / 20** (big), a praise line for 中文 / 词性 ("中文意思写对了
  18 个，词性写对了 15 个"), the comment, then each word: ✓ / ✗ for spelling only; for a misspelling
  what they wrote (as read, struck through) and the right spelling; then 中文 and 词性: correct ones
  plain, the others **circled** with the textbook answer (no ✗, no red); a play button.
- Items still waiting for the teacher show **老师确认中**; see 3.4 for the score while waiting.
- **Marks on the photo** (decided 2026-12-10): the main result view is the child's **own photo marked
  in red pen**, the way a teacher marks paper: a red ✓ after a correctly spelled word; a red ✗ and the
  right spelling written above a misspelling (or an empty box); a red **circle** around a 中文 / 词性 to
  look at again (never ✗; an empty one gets the book's answer written inside the circle); a grey dashed
  circle and "?" for a line the teacher still checks; the score (and grade once final) written in red
  at the top. Tapping a box plays the word and shows its line below. A second tab **看列表** shows the
  same result as a list (also the fallback when positions are not reliable, see 7).
- Misspelled words get a **去练习** button that opens the existing relearn flow for them (6).

---

## 5. Teacher side

### 5.1 Create and assign

New page **听写** in the teacher nav (学生 | 布置任务 | 听写 | 教材内容 | 数据), plus 布置听写 entry
points from 教材内容 (a unit) and from the student list (selected students).

Create dialog, main flow: students (same picker as assigning a unit), number of words (default
20), due date → 发布. Folded under 更多设置: title (auto: "12月10日 听写"), scope (units),
pace, 再听一遍 setting, 打乱顺序. Before publishing, a preview line per student with the word count
and the first few words; 调整 opens that student's list (2.1). On publish the server writes one
attempt per student with that student's final word list and order. A student who still has an
unfinished dictation gets a warning (not blocked).

### 5.2 Review and results

- Per dictation: student list with status (未开始 / 听写中 / 待拍照 / 批改中 / **待确认 n** / 已完成)
  and scores.
- Per attempt: the photos (zoomable) next to the table: # · target word · what was read
  (both readers when they differ) · spelling ✓✗ · 中文 + verdict (对/接近/不对/没写) · 词性 + verdict ·
  flags. The teacher sees the full verdicts; the child sees them as circles (3.2).
  Every verdict is one click to flip. **确认** publishes the remaining items to the child.
- Flagged items are sorted to the top; with no flags the attempt is published automatically and
  the teacher can still change any verdict afterwards (the child's result updates).
- 错词再听写: one click creates a new dictation (fixed list) from an attempt's wrong words for
  that student. Cheap to add, closes the loop.
- If grading fails (provider down, unreadable photos), the attempt shows 批改失败 with the
  reason; the teacher can retry, or mark it by hand in the same table.

---

## 6. Effect on mastery and review

New attempt context `dictation`, activity `D_spell`, one attempt per word, written when an item's
spelling verdict becomes final (auto or teacher).

- **Wrong spelling (incl. 没写)** → same as a wrong review answer: `needs_relearn = true` (the word
  goes dormant and shows up in 再学一次). Lapse handling as in 7.2.
- **Right spelling** → only `last_correct_at` is updated (and a `learning` word becomes
  `mastered`, as a correct review would). The review stage and next date do **not** move: a
  dictation is extra practice and must not let a word skip its schedule.
- A word the student has never learned (fixed-list pre-test): the attempt is recorded, no state
  is created.
- A teacher flipping a verdict later writes a correcting attempt; state is recomputed for that
  word.
- `看不清` items never touch mastery until the teacher decides.

This needs one new branch in `mastery.Apply` (pure function, unit-tested like the rest).

---

## 7. Grading pipeline (server)

```
photos ──► (A) READ, blind ──► lines {n, en, pos, zh, confidence, crossed_out, illegible}
           │                     merged across photos by line number
           ├─ (A') second reader, blind (different model) ──► compare per line
           ▼
       (B) SPELLING by code (3.1)  ──► ✓ / ✗ / 看不清
       (C) 词性 by code (3.3), unknown forms → model
       (D) 中文 by text model (3.2), one call for all lines
       (E) FLAG if: readers disagree on `en`, confidence < threshold, illegible, line missing or
           duplicated, two answers, photo unreadable
       (F) COMMENT by text model (3.4)
```

- **The reader never sees the answer key**, only "a numbered list of up to M lines"; it is told to
  copy letters exactly, never correct them, and to mark letters it cannot read. Showing the key
  makes vision models "fix" misspellings into the right word (see the research notes), which is
  the one mistake we cannot afford (marking a misspelling correct).
- **Positions for the marks.** Every read line also carries where it is on the photo: the box and
  the English / 中文 / 词性 parts, normalised 0–1000 (Qwen-VL and Doubao both return boxes). With the
  printed template, the four **corner markers** (three squares and one dot, so orientation is known)
  are found in the photo and every box's position is computed from the known layout; the readers'
  boxes are then only a cross-check. On plain paper, the readers' boxes are used directly. A mark is
  drawn only when its position is consistent (inside its box, not overlapping another box); when a
  photo has too many inconsistent positions, the result opens on 看列表 for that attempt. Marks are
  drawn on the client as an overlay (SVG over the photo); the photo itself is never modified.
- Two independent readers from different vendors; a word is auto-finalized only when both read
  the same letters. Disagreements go to the teacher. The benchmark (9.2) chooses the vendors, and whether reader B is needed at all.
- Runs as a background job on the API server (a Postgres-backed queue: `status = 'grading'`,
  claimed with `FOR UPDATE SKIP LOCKED`, retried 2× with backoff, then 批改失败). No new service on
  kookat; the work is network-bound calls.
- One `Grader` interface with three implementations: `qwen` (百炼, OpenAI-compatible API),
  `doubao` (火山方舟), and `fake` (reads a JSON sidecar; used by tests, local dev and e2e).
  Model ids, timeouts and thresholds are config (`DICTATION_READER_A`, `DICTATION_READER_B`,
  `DICTATION_TEXT_MODEL`, `DICTATION_CONFIDENCE_MIN`, …). Keys only in the kookat `.env`.
- Every call's model id, token usage, cost estimate and latency are stored on the attempt, so real
  cost per child is visible, not guessed.
- Photos: `dictations/<studentId>/<attemptId>/<n>.jpg` in the private bucket, signed PUT/GET like
  recordings, deleted after `DICTATION_PHOTO_RETENTION_DAYS` (90) by the existing retention job.
  The sheet should not carry the child's name (the start screen says so); nothing else about the
  child is sent to the model.

---

## 8. Data model and API (outline)

```sql
dictations (id, teacher_id, title,
            unit_ids text[],                            -- scope; null = all learned units
            word_count int,
            pace text, replay_limit int,                -- null = unlimited, 0 = off
            shuffle bool, due_at timestamptz, created_at, deleted_at)

dictation_attempts (id, dictation_id, student_id, word_ids text[],   -- final ordered list
            status text,   -- assigned | listening | listened | submitted | grading | review | done | failed
            listen_state jsonb, listened_at, submitted_at, graded_at, published_at,
            spelling_correct int, meaning_correct int, pos_correct int, total int,
            comment text, grading_meta jsonb, error text,
            unique (dictation_id, student_id))

dictation_photos (id, attempt_id, n int, storage_key, size_bytes, created_at)

dictation_items (attempt_id, n int, word_id,
            read_en, read_en_b, read_pos, read_zh, confidence real,
            spelling text,   -- correct | wrong | blank | unclear
            meaning text,    -- correct | close | wrong | blank
            pos text,        -- correct | wrong | blank
            flag text,
            decided_by text,              -- auto | teacher
            decided_by_teacher uuid, decided_at timestamptz,
            primary key (attempt_id, n))

-- append-only: nothing about a dictation is ever lost, even when a row is overwritten
dictation_events (id bigserial, attempt_id, dictation_id,
            actor_type text,              -- teacher | student | system
            actor_id uuid,                -- null for system
            kind text,                    -- assigned | list_adjusted | started | paused | resumed |
                                          -- replayed | listened | photo_added | photo_removed |
                                          -- submitted | graded | grade_failed | regraded |
                                          -- verdict_changed | published | redo_created | photos_purged
            n int,                        -- word line, when the event is about one word
            data jsonb,                   -- e.g. {field, from, to} for verdict_changed;
                                          -- {model, tokens, cost_cny, ms} for graded
            at timestamptz not null default now())
```

Provenance follows the project rule of keeping who / when / how: `dictations` has `created_by`;
`dictation_attempts` keeps every status timestamp; each item keeps who decided it and when; and the
event log keeps the full history (a teacher flipping a verdict twice leaves two events with old and
new values). Raw model output for each grading run is stored in `grading_meta` (kept with the
attempt; photos are what expires after 90 days, not the transcript).

API (added to `openapi.yaml`): teacher `POST/GET /dictations`, `GET /dictations/{id}`,
`GET/PATCH /dictation-attempts/{id}` (verdict changes, confirm, retry), `POST
/dictation-attempts/{id}/redo-wrong`; student `GET /me/dictations/{attemptId}`, `PUT
.../listen-state`, `POST .../photos:upload-url`, `POST .../photos`, `POST .../submit`;
`/me/home` gains the dictation cards.

---

## 9. Verification standard

Two separate things are verified: **the feature works** (deterministic, automated, must be 100%
green) and **the grader is good enough** (statistical, measured on your benchmark).

### 9.1 Feature acceptance (automated)

**Unit tests (Go):**
- `normalize` + spelling verdict: every row of 2.4 and 3.1, plus NFKC/full-width letters,
  curly apostrophes, double spaces, trailing period, case on/off, variants on/off.
- 词性 matcher: every form in 3.3, multi-class words, unknown forms routed to the model.
- Per-student selection (2.2): a fixture of word states + attempts → exact expected list for
  each priority rule, ties, the "not learned" exclusion, words of another textbook excluded, the
  7-day cooldown, scope limits,
  graduated only as last resort, fewer candidates than N, no candidates, cap 50.
- Box merge across photos: same number on two photos, missing numbers, extra numbers,
  boxes read out of order (grid read row by row vs column by column) → expected items and flags.
- Flag rules (7 E): each condition alone produces exactly one flag.
- Score and grade (3.4): every band edge (100%, 90%, 75%, 60%), blanks count as not correct,
  中文 / 词性 never change score or grade, no grade while lines are pending.
- Student result view: 中文 / 词性 items that are not 对 render as circled, never as ✗ / wrong.
- Marks overlay: given items + positions → exactly one ✓ / ✗ / "?" per line, circles only on 中文 /
  词性 that are not 对, the right spelling next to each ✗, nothing drawn for a line without a reliable
  position; corner-marker geometry: a synthetic photo (rotated, perspective-skewed) → computed boxes
  within tolerance.
- Mastery (6): wrong → needs_relearn; right → last_correct_at only, stage/date unchanged;
  learning → mastered; unlearned word → no row; teacher flip → recomputed; unclear → no change.

**Integration tests (Go, real Postgres, `fake` grader):**
- Teacher isolation: another teacher's dictation / attempt / photo → 404.
- Student isolation: a student cannot read another student's attempt or upload into it; photo key
  must match the issued prefix; oversize upload deleted (as recordings).
- Full lifecycle: create (recommended lists, one teacher-adjusted list) → per-student lists stored → listen state saved/resumed →
  photos registered → submit → job graded → auto-published or held for review → teacher flips and
  confirms → scores and word states correct → 错词再听写 creates the right list.
- Grader failure: provider error → 2 retries → `failed` with reason; retry works; manual marking
  works without any grader.
- Idempotency: double submit, double photo registration, job picked by two workers → one result.
- Retention: photos older than 90 days deleted, file first then row.

**End-to-end (Playwright, `fake` grader, test clock):**
- Teacher creates a dictation for a throwaway student → student logs in, sees the card, plays all
  words (time sped up), checks pause / 再听一遍 / 下一个 / resume after reload, uploads fixture
  photos, sees 批改中 then the result → teacher sees 待确认, flips one verdict, confirms → student
  result updates. Desktop and tablet projects, same as `full-unit.spec.ts`.
- Online run against kookat with `scripts/e2e-online.sh` (storage + CSP + signed upload in a real
  browser), per [online e2e after infra changes].

**Manual gate (product owner, layouts round):** listening page and photo page on a real tablet:
is the pace right, is the screen calm enough, is the photo step easy for a 8-year-old.

### 9.2 Grader quality (your benchmark)

**Dataset format** (one folder per sheet, the runner reads it as is):

```
bench/<sheet-id>/
  photo-1.jpg  photo-2.jpg …        # as the child would upload them
  key.json      # the dictated list in order: [{n, wordId, text, zh, pos}]
  truth.json    # what is ACTUALLY on the paper, per line, letter by letter:
                #   [{n, en: "sheap", pos: "n", zh: "绵羊", crossedOut: false, illegible: false}]
                # plus the teacher's verdicts: {spelling, meaning, pos}
  meta.json     # grade, device, lighting, notes (optional)
```

`truth.en` is a transcription, not a judgment, so the runner can tell "the reader misread"
apart from "the rules judged wrong".

**Recommended composition:** ≥ 30 sheets, ≥ 1,000 lines; at least 3 grades; ≥ 15% genuinely
misspelled lines (add deliberate ones if real data is too clean); some crossed-out corrections,
blank lines, two-page sheets, tilted / shadowed / low-light photos, both lined paper and blank
paper.

**Runner:** `vbadmin dictation-bench <dir> [--reader-a … --reader-b …]` runs the real pipeline
(same code as production) on every sheet and prints the metrics below, the cost and latency, and
every error with its photo crop, so a failing case can be looked at in seconds.

**Metrics and proposed pass thresholds** (spelling is per line; "auto" = decided without teacher):

| # | Metric | Definition | Threshold |
|---|---|---|---|
| Q1 | **False accept** | misspelled lines auto-marked correct ÷ all misspelled lines | **≤ 1%** (the critical one) |
| Q2 | False reject | correctly spelled lines auto-marked wrong ÷ all correct lines | ≤ 2% |
| Q3 | Auto accuracy | auto-decided spelling verdicts that match the teacher ÷ all auto-decided | ≥ 99% |
| Q4 | Flag rate | lines sent to the teacher ÷ all lines | ≤ 10% |
| Q5 | Reading accuracy | lines where reader A's `en` equals `truth.en` exactly | report only (diagnostic) |
| Q6 | Line alignment | lines matched to the right number | ≥ 99.5% |
| Q7 | 中文 agreement | meaning verdict = teacher's (对/接近 merged vs 不对) | ≥ 90% |
| Q8 | 词性 agreement | pos verdict = teacher's | ≥ 95% |
| Q9 | Latency | p90 submit → result for a 50-word, 4-photo sheet | ≤ 60 s |
| Q10 | Cost | mean model cost per 50-word attempt | ≤ ¥0.30 |
| Q11 | Mark placement | marks whose position falls inside the right box (template sheets / plain paper, reported separately) | ≥ 99% template, ≥ 95% plain paper |

For Q11, `truth.json` also records each answer's box on the photo (drawn once with a simple
labelling page that `dictation-bench` can open).

Q1 is a hard gate: the feature does not go to children with automatic publishing until it holds;
until then every attempt waits for teacher confirmation (`DICTATION_AUTO_PUBLISH=false`), which
still saves the teacher most of the work. Q2–Q4 trade against each other through the confidence
threshold, which the runner can sweep.

---

## 10. Build plan

1. **Design sign-off**: this document and the DPs below.
2. **Layouts** (mock data, no grading): student start / listening / photos / result pages, teacher
   create dialog and review page. Deployed to kookat for you to try on a tablet → feedback round.
3. **Full build**: migration, API, selection, player, upload, grading pipeline with `fake`, then
   `qwen` / `doubao` adapters, mastery hook, retention, bench runner; all of 9.1 green;
   decisions.md + SPEC updated.
4. **Your benchmark**: you collect sheets in the 9.2 format and run `vbadmin dictation-bench`; we tune
   prompts / threshold until 9.2 passes, then switch auto-publish on.

Not in this version: writing on the tablet screen, parent view, dictating sentences, speech input.

---

## 11. Decision points

| | Question | Recommendation |
|---|---|---|
| DP-1 | Word selection | **Decided:** the system picks each student's list; teacher edits are possible but rare (2.1) |
| DP-2 | Model vendors | **Decided:** chosen by the benchmark. Build `qwen` and `doubao` adapters + `fake`; `dictation-bench` compares them |
| DP-3 | Effect on mastery | **Decided:** wrong → relearn; right → no schedule change (6) |
| DP-4 | Spelling strictness | **Decided:** ignore case; accept US variants (`color`, `mom`) as well as the textbook spelling |
| DP-5 | Score | **Decided:** exact 拼写 N/M + a grade (3.4); 中文 / 词性 circled and praised, never marked wrong |
| DP-6 | Word scope | **Decided:** only the student's current textbook (2.1) |
