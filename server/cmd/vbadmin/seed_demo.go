package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"image/jpeg"
	"io"
	"math/rand/v2"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/blob"
	"github.com/houx15/vocab-builder/server/internal/booktest"
	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/content"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/houx15/vocab-builder/server/internal/mastery"
)

// Generate the synthetic sheet locally with scripts/demo-answer-sheet.mjs.
// Capturing credentials is explicit. Never send passwords to the normal logs.
func seedDemo(args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("seed-demo", flag.ContinueOnError)
	teacher := fs.String("teacher", "", "existing teacher username")
	photo := fs.String("photo", "", "synthetic JPEG from scripts/demo-answer-sheet.mjs")
	dest := fs.String("credentials", "", "new private JSON file, or - for secure stdout redirection (passwords generated unless VBADMIN_DEMO_PASSWORD is set)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *teacher == "" || *photo == "" || *dest == "" || fs.NArg() != 0 {
		return errors.New("expected -teacher USER -photo SHEET.jpg -credentials NEW_FILE")
	}
	password := strings.ToLower(strings.TrimSpace(os.Getenv("VBADMIN_DEMO_PASSWORD")))
	if n := utf8.RuneCountInString(password); n != 0 && (n < 4 || n > 64) {
		return errors.New("VBADMIN_DEMO_PASSWORD must have 4 to 64 characters")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	conn, err := pgx.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer conn.Close(context.Background())
	q := db.New(conn)
	t, err := q.GetTeacherByUsername(ctx, *teacher)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("specified teacher does not exist")
	}
	if err != nil {
		return err
	}

	// Stable group and student keys are insert-only. A race or deleted/renamed
	// group cannot cause us to append history to an existing student.
	group := uuid.NewSHA1(t.ID, []byte("vbadmin/seed-demo"))
	if _, err := q.GetGroupForTeacher(ctx, db.GetGroupForTeacherParams{ID: group, TeacherID: t.ID}); err == nil {
		fmt.Fprintln(os.Stderr, "Demo already seeded. Existing credentials and records left unchanged.")
		return nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	mp, err := mastery.ParamsFrom(*cfg)
	if err != nil {
		return err
	}
	data, err := demoPhoto(*photo)
	if err != nil {
		return err
	}
	files, _ := cfg.Stores()
	cat, err := content.Load(ctx, files)
	if err != nil {
		return err
	}
	lesson, animals, sample, err := demoLessons(cat)
	if err != nil {
		return err
	}
	now := time.Now().In(cfg.Location)
	demo := demoClass{teacher: t.ID, now: now, mp: mp, photos: cfg.DictationStore(), data: data}
	type profile struct {
		suffix, name, book string
		grants             []string
		id, paper          uuid.UUID
		key                string
	}
	students := []profile{
		{suffix: "a", name: "小芽 · 点读", book: "g3a", grants: []string{"g3a", "g4a", "g5a", "g6a"}},
		{suffix: "b", name: "小舟 · 复习", book: "g4a", grants: []string{"g4a"}},
		{suffix: "c", name: "小禾 · 词单", book: "g3a", grants: []string{"g3a"}},
		{suffix: "d", name: "小满 · 听写", book: "g3a", grants: []string{"g3a"}},
		{suffix: "e", name: "云朵 · 重学", book: "g5a", grants: []string{"g3a", "g5a"}},
		{suffix: "f", name: "星星 · 测试", book: "g3a", grants: []string{"g3a"}},
	}
	var keys []string
	for i := range students {
		st := &students[i]
		st.id = uuid.NewSHA1(group, []byte(st.suffix))
		st.paper = uuid.New()
		if st.suffix == "d" || st.suffix == "e" {
			st.key = fmt.Sprintf("dictations/%s/%s/%s/1.jpg", st.id, st.paper, uuid.New())
			keys = append(keys, st.key)
		}
	}
	// Same durable compensation as SubmitDictation: unclaimed objects are
	// collected even on rollback, interrupted upload or ambiguous commit.
	if err := q.ReserveDictationPhotoKeys(ctx, db.ReserveDictationPhotoKeysParams{Keys: keys, DeleteAfter: now.Add(time.Hour)}); err != nil {
		return err
	}
	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	demo.q = db.New(tx)
	if _, err := demo.q.CreateGroup(ctx, db.CreateGroupParams{ID: group, TeacherID: t.ID, Name: "芽芽演示班 · 虚构学生"}); err != nil {
		return err
	}
	if n, err := demo.q.ClaimDictationPhotoKeys(ctx, keys); err != nil {
		return err
	} else if n != int64(len(keys)) {
		return errors.New("expired demo photo reservation")
	}

	var credentials []api.Credential
	for _, st := range students {
		cred := api.Credential{StudentId: st.id, DisplayName: st.name, StudentNumber: "demo-" + group.String()[:8] + "-" + st.suffix, Password: password, Generated: password == ""}
		if cred.Generated {
			cred.Password, err = auth.NewStudentPassword()
			if err != nil {
				return err
			}
		}
		if err := demo.enroll(ctx, group, cred, st.book, st.grants); err != nil {
			return err
		}
		if st.suffix != "a" { // Leave the first arrival for the teacher to check in.
			if err := demo.checkIn(ctx, st.id, now); err != nil {
				return err
			}
		}
		credentials = append(credentials, cred)
		switch st.suffix {
		case "b":
			err = demo.study(ctx, st.id, sample, false, false)
		case "c":
			err = demo.study(ctx, st.id, animals, true, false)
		case "d", "e", "f":
			published := st.suffix == "e"
			if err = demo.study(ctx, st.id, lesson, true, published); err == nil {
				err = demo.dictation(ctx, st.id, st.paper, lesson, st.key, published)
			}
			if err == nil && st.suffix == "f" {
				err = demo.graduation(ctx, st.id, cat)
			}
		}
		if err != nil {
			return fmt.Errorf("demo student %s: %w", st.suffix, err)
		}
	}
	// Fail before committing if the operator cannot receive the credentials.
	if err := saveDemoCredentials(*dest, stdout, credentials); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit failed; verify the demo group before using the credentials: %w", err)
	}
	return nil
}

func saveDemoCredentials(path string, stdout io.Writer, rows []api.Credential) error {
	if path == "-" {
		return json.NewEncoder(stdout).Encode(rows)
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer file.Close()
	if err := json.NewEncoder(file).Encode(rows); err != nil {
		return err
	}
	return file.Sync()
}

func demoPhoto(path string) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	const limit = 2 << 20
	raw, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return nil, err
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	if err != nil || len(raw) > limit || cfg.Width > 1600 || cfg.Height > 1600 {
		return nil, errors.New("expected a synthetic JPEG up to 2 MiB and 1600×1600")
	}
	img, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 88}); err != nil {
		return nil, err
	}
	if buf.Len() > limit {
		return nil, errors.New("encoded demo photo exceeds 2 MiB")
	}
	return buf.Bytes(), nil
}

func demoLessons(cat *content.Store) (*content.Unit, *content.Unit, *content.Unit, error) {
	tb, ok := cat.Textbook("pep-test")
	if !ok {
		return nil, nil, nil, errors.New("pep-test textbook required")
	}
	for _, id := range []string{"g3a", "g4a", "g5a", "g6a"} {
		if !tb.HasBook("pep-test-" + id) {
			return nil, nil, nil, fmt.Errorf("missing PEP book %s", id)
		}
	}
	lesson, _ := cat.Unit("pep-test-g3a-u1")
	animals, _ := cat.Unit("pep-test-g3a-u3")
	sample, _ := cat.Unit("pep-test-g4a-u1")
	if lesson == nil || animals == nil || sample == nil || len(lesson.Words) < 6 || len(animals.Words) < 3 || len(sample.Words) < 2 {
		return nil, nil, nil, errors.New("incomplete PEP units")
	}
	for i, text := range []string{"name", "nice", "ear", "hand", "eye", "mouth"} {
		w := lesson.Words[i]
		if w.Text != text || w.Pos != []string{"n.", "adj.", "n.", "n.", "n.", "n."}[i] || !strings.Contains(w.Zh, []string{"名字", "美好的", "耳朵", "手", "眼睛", "嘴巴"}[i]) {
			return nil, nil, nil, fmt.Errorf("PEP content no longer matches demo answer sheet at item %d", i+1)
		}
	}
	return lesson, animals, sample, nil
}

type demoClass struct {
	q       *db.Queries
	teacher uuid.UUID
	now     time.Time
	mp      mastery.Params
	photos  blob.Store
	data    []byte
}

func (d demoClass) enroll(ctx context.Context, group uuid.UUID, c api.Credential, book string, grants []string) error {
	hash, err := auth.HashPassword(c.Password)
	if err != nil {
		return err
	}
	current := "pep-test-" + book
	st, err := d.q.CreateStudent(ctx, db.CreateStudentParams{ID: c.StudentId, TeacherID: d.teacher, TextbookID: "pep-test", CurrentBookID: &current, StudentNumber: c.StudentNumber, DisplayName: c.DisplayName, PasswordHash: hash})
	if err != nil {
		return err
	}
	if err := d.q.AddGroupMember(ctx, db.AddGroupMemberParams{GroupID: group, StudentID: st.ID}); err != nil {
		return err
	}
	for _, b := range grants {
		id := "pep-test-" + b
		if _, err := d.q.InsertBookGrant(ctx, db.InsertBookGrantParams{StudentID: st.ID, BookID: id, GrantedBy: d.teacher, GrantedAt: d.now, Source: "teacher"}); err != nil {
			return err
		}
		if err := d.q.InsertBookGrantEvent(ctx, db.InsertBookGrantEventParams{StudentID: st.ID, BookID: id, TeacherID: d.teacher, Action: "grant", Source: "teacher", CreatedAt: d.now}); err != nil {
			return err
		}
	}
	return nil
}

func (d demoClass) checkIn(ctx context.Context, id uuid.UUID, at time.Time) error {
	y, m, day := at.Date()
	date := pgtype.Date{Valid: true, Time: time.Date(y, m, day, 0, 0, 0, 0, time.UTC)}
	return d.q.CheckInStudent(ctx, db.CheckInStudentParams{StudentID: id, TeacherID: d.teacher, LocalDay: date, CheckedInAt: at})
}

// Replay the same S5 and paper-grading events used by the app. The partial
// unit starts one review gap ago; the animal unit is entirely on today's clock.
func (d demoClass) study(ctx context.Context, id uuid.UUID, u *content.Unit, completed, published bool) error {
	assigned := u.ID == "pep-test-g3a-u3"
	end := d.now
	if !completed {
		end = end.AddDate(0, 0, -d.mp.ReviewGapsDays[0])
		if err := d.checkIn(ctx, id, end); err != nil {
			return err
		}
	} else if !assigned {
		// Paper work follows the lesson. Avoid also scheduling a review today:
		// the home screen gives due reviews priority over unfinished dictation.
		end = d.now.Add(-2 * d.paperLead())
	}
	words := u.Words
	if !completed {
		words = words[:len(words)/2]
	}
	if assigned || !completed {
		if _, err := d.q.CreateStudentAssignment(ctx, db.CreateStudentAssignmentParams{ID: uuid.New(), StudentID: id, UnitID: u.ID, AssignedBy: d.teacher}); err != nil {
			return err
		}
	}
	midnight := mastery.LocalDate(end, d.mp.Location).Midnight(d.mp.Location)
	interval := min(25*time.Second, end.Sub(midnight)/time.Duration(len(words)+1))
	start := end.Add(-interval * time.Duration(len(words)))
	for i, w := range words {
		at := start.Add(time.Duration(i+1) * interval)
		events := []mastery.Attempt{{WordID: w.ID, UnitID: u.ID, Context: mastery.ContextLearn, Activity: mastery.ActivitySpell, Correct: true, At: at}}
		if (assigned && (i == 1 || i == 3 || i == 7)) || (completed && !assigned && (i == 2 || i == 5)) {
			miss := events[0]
			miss.Correct = false
			miss.At = at.Add(-interval / 2)
			events = append([]mastery.Attempt{miss}, events...)
		}
		if published && i < 6 {
			events = append(events, mastery.Attempt{WordID: w.ID, UnitID: u.ID, Context: mastery.ContextDictation, Activity: mastery.ActivityDictation, Correct: i != 5, At: d.now})
		}
		for _, event := range events {
			p := db.InsertAttemptParams{ID: uuid.New(), StudentID: id, WordID: &w.ID, UnitID: u.ID, Context: event.Context, Activity: event.Activity, Correct: event.Correct, ClientTs: event.At}
			if event.Context == mastery.ContextLearn {
				ms := int32(interval.Milliseconds())
				if len(events) > 1 && !events[0].Correct {
					ms /= 2
				}
				p.ResponseMs = &ms
			}
			if _, err := d.q.InsertAttempt(ctx, p); err != nil {
				return err
			}
		}
		state, _ := mastery.ApplyAll(nil, events, d.mp)
		stage := int32(*state.ReviewStage)
		if _, err := d.q.UpsertWordState(ctx, db.UpsertWordStateParams{StudentID: id, UnitID: u.ID, WordID: w.ID,
			HasMasteredOnce: state.HasMasteredOnce, ReviewStage: &stage, NextReviewAt: state.NextReviewAt,
			NeedsRelearn: state.NeedsRelearn, LastCorrectAt: state.LastCorrectAt, FirstMasteredAt: state.FirstMasteredAt,
			LapseCount: int32(state.LapseCount)}); err != nil {
			return err
		}
	}
	progress := db.UpsertUnitProgressParams{StudentID: id, UnitID: u.ID, Status: "in_progress", StartedAt: &start, TimeSpentMs: end.Sub(start).Milliseconds(), PositionClientTs: &end}
	if completed {
		progress.Status = "completed"
		progress.CompletedAt = &end
	} else {
		progress.Position, _ = json.Marshal(map[string]any{"stepIndex": 5, "updatedAt": end})
	}
	if _, err := d.q.UpsertUnitProgress(ctx, progress); err != nil {
		return err
	}
	return d.q.TouchStudentActive(ctx, db.TouchStudentActiveParams{ID: id, At: end})
}

func (d demoClass) paperLead() time.Duration {
	midnight := mastery.LocalDate(d.now, d.mp.Location).Midnight(d.mp.Location)
	return min(15*time.Minute, d.now.Sub(midnight)/4)
}

func (d demoClass) dictation(ctx context.Context, id, paper uuid.UUID, u *content.Unit, key string, published bool) error {
	var items []api.DictationItem
	for _, w := range u.Words[:6] {
		items = append(items, api.DictationItem{WordId: w.ID, UnitId: u.ID, Text: w.Text, Zh: w.Zh, Pos: w.Pos})
	}
	words, err := json.Marshal(items)
	if err != nil {
		return err
	}
	if err := d.q.CreateDictation(ctx, db.CreateDictationParams{ID: paper, TeacherID: d.teacher, StudentID: id, Words: words,
		CreatedAt: d.now.Add(-d.paperLead()), Title: "交朋友 · 第一次听写（演示）", Pace: "normal"}); err != nil {
		return err
	}
	if key == "" {
		return nil
	}
	if err := d.photos.Put(ctx, key, bytes.NewReader(d.data), int64(len(d.data)), "image/jpeg"); err != nil {
		return err
	}
	if err := d.q.InsertDictationPhoto(ctx, db.InsertDictationPhotoParams{DictationID: paper, Page: 1, StorageKey: key, CreatedAt: d.now}); err != nil {
		return err
	}
	if err := d.q.SubmitDictation(ctx, db.SubmitDictationParams{ID: paper, SubmittedAt: &d.now}); err != nil {
		return err
	}
	if err := d.q.TouchStudentActive(ctx, db.TouchStudentActiveParams{ID: id, At: d.now}); err != nil {
		return err
	}
	if !published {
		return nil
	}
	marks := make([]api.DictationVerdict, len(items))
	for i := range marks {
		marks[i] = api.DictationVerdict{Meaning: "correct", Pos: "correct", Spelling: "correct"}
	}
	marks[5].Spelling = "wrong"
	verdicts, err := json.Marshal(marks)
	if err != nil {
		return err
	}
	return d.q.PublishDictation(ctx, db.PublishDictationParams{ID: paper, PublishedAt: &d.now, Verdicts: verdicts, Comment: "中文和词性都写对了！第 6 题 mouth 中间别忘了字母 u。"})
}

func (d demoClass) graduation(ctx context.Context, id uuid.UUID, cat *content.Store) error {
	tb, _ := cat.Textbook("pep-test")
	var pool []booktest.Unit
	var versions []string
	for _, u := range tb.Units {
		if u.BookID != "pep-test-g3a" {
			continue
		}
		item := booktest.Unit{ID: u.ID}
		for _, w := range u.Words {
			item.Words = append(item.Words, booktest.Word{ID: w.ID, Text: w.Text})
		}
		pool = append(pool, item)
		versions = append(versions, u.ID+"@"+u.PackVersion)
	}
	due := d.now.AddDate(0, 0, 14)
	test := db.CreateBookTestParams{ID: uuid.New(), TeacherID: d.teacher, TextbookID: tb.ID, BookID: "pep-test-g3a", RequestedSize: 30, ContentVersion: strings.Join(versions, ","), DueAt: &due}
	for _, item := range booktest.Sample(pool, 30, rand.New(rand.NewPCG(3, 1))) {
		test.WordIds = append(test.WordIds, item.WordID)
		test.UnitIds = append(test.UnitIds, item.UnitID)
	}
	if len(test.WordIds) < 30 {
		return errors.New("not enough PEP words for graduation test")
	}
	if _, err := d.q.CreateBookTest(ctx, test); err != nil {
		return err
	}
	return d.q.AddBookTestTaker(ctx, db.AddBookTestTakerParams{TestID: test.ID, StudentID: id})
}
