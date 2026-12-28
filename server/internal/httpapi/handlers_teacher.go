package httpapi

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Teacher side (SPEC 8, decisions.md #66): there are no classes. Every student belongs to one
// teacher (students.teacher_id); every lookup is scoped to the calling teacher and returns 404
// for anything else, so other teachers' ids are indistinguishable from non-existent ones.

var studentNumberRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

const maxDisplayName = 64

func (s *Server) ownStudent(ctx context.Context, studentID uuid.UUID) (db.Student, error) {
	st, err := s.q.GetStudentForTeacher(ctx, db.GetStudentForTeacherParams{ID: studentID, TeacherID: mustTeacher(ctx)})
	return st, notFoundIfNoRows(err, "学生")
}

// ownStudents returns the given students; 404 if any of them is not the teacher's (or deleted).
func (s *Server) ownStudents(ctx context.Context, ids []uuid.UUID) ([]db.Student, error) {
	uniq := uniqueIDs(ids)
	sts, err := s.q.ListStudentsForTeacherByIDs(ctx, db.ListStudentsForTeacherByIDsParams{TeacherID: mustTeacher(ctx), Ids: uniq})
	if err != nil {
		return nil, err
	}
	if len(sts) != len(uniq) {
		return nil, errNotFound("学生")
	}
	return sts, nil
}

// checkOwnGroups returns 404 unless every id is one of the teacher's groups.
func (s *Server) checkOwnGroups(ctx context.Context, q *db.Queries, ids []uuid.UUID) error {
	if len(ids) == 0 {
		return nil
	}
	groups, err := q.ListGroupsForTeacher(ctx, mustTeacher(ctx))
	if err != nil {
		return err
	}
	own := map[uuid.UUID]bool{}
	for _, g := range groups {
		own[g.ID] = true
	}
	for _, id := range ids {
		if !own[id] {
			return errNotFound("分组")
		}
	}
	return nil
}

func uniqueIDs(ids []uuid.UUID) []uuid.UUID {
	seen := map[uuid.UUID]bool{}
	out := make([]uuid.UUID, 0, len(ids))
	for _, id := range ids {
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

func derefIDs(p *[]uuid.UUID) []uuid.UUID {
	if p == nil {
		return nil
	}
	return uniqueIDs(*p)
}

// validBook checks that bookID is a book of the textbook (400 otherwise).
func (s *Server) validBook(textbookID, bookID string) error {
	tb, ok := s.content.Textbook(textbookID)
	if !ok || !tb.HasBook(bookID) {
		return errBadRequest("没有这一册（不属于学生使用的教材）。")
	}
	return nil
}

// groupsOf maps student id -> the teacher's groups the student is in.
func (s *Server) groupsOf(ctx context.Context) (map[uuid.UUID][]uuid.UUID, error) {
	rows, err := s.q.ListGroupMembershipsForTeacher(ctx, mustTeacher(ctx))
	if err != nil {
		return nil, err
	}
	out := map[uuid.UUID][]uuid.UUID{}
	for _, r := range rows {
		out[r.StudentID] = append(out[r.StudentID], r.GroupID)
	}
	return out, nil
}

func (s *Server) studentDTO(st db.Student, groups []uuid.UUID, grants []db.BookGrant) api.Student {
	if groups == nil {
		groups = []uuid.UUID{}
	}
	var visible []db.BookGrant
	g := grantSet{}
	for _, r := range grants {
		if s.content.VisibleBook(r.BookID) {
			visible = append(visible, r)
			g[r.BookID] = r
		}
	}
	grants = visible
	if st.CurrentBookID != nil && !g.has(*st.CurrentBookID) {
		st.CurrentBookID = nil
		if v := s.effectiveBook(st, g); v != "" {
			st.CurrentBookID = &v
		}
	}
	return api.Student{
		Id: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, TextbookId: st.TextbookID,
		CurrentBookId: st.CurrentBookID, GroupIds: groups, CreatedAt: st.CreatedAt, LastActiveAt: st.LastActiveAt,
		Books: grantDTOs(grants),
	}
}

// studentDTOWithGroups loads the student's groups and books (single-student responses).
func (s *Server) studentDTOWithGroups(ctx context.Context, st db.Student) (api.Student, error) {
	g, err := s.groupsOf(ctx)
	if err != nil {
		return api.Student{}, err
	}
	grants, err := s.q.ListBookGrantsForStudent(ctx, st.ID)
	if err != nil {
		return api.Student{}, err
	}
	return s.studentDTO(st, g[st.ID], grants), nil
}

func isUniqueViolation(err error) bool {
	var pe *pgconn.PgError
	return errors.As(err, &pe) && pe.Code == "23505"
}

// ---------------------------------------------------------------- students

func (s *Server) ListStudents(ctx context.Context, req api.ListStudentsRequestObject) (api.ListStudentsResponseObject, error) {
	if req.Params.GroupId != nil {
		if _, err := s.ownGroup(ctx, *req.Params.GroupId); err != nil {
			return nil, err
		}
	}
	rows, err := s.q.ListStudentsForTeacher(ctx, db.ListStudentsForTeacherParams{TeacherID: mustTeacher(ctx), GroupID: req.Params.GroupId})
	if err != nil {
		return nil, err
	}
	groups, err := s.groupsOf(ctx)
	if err != nil {
		return nil, err
	}
	grants, err := s.grantsByStudent(ctx, mustTeacher(ctx))
	if err != nil {
		return nil, err
	}
	// Aggregate awards and missing assignments separately so class memberships
	// cannot multiply leaf counts. Match the eligibility of AddTaskRecipients.
	now := s.now()
	summaries, err := s.pool.Query(ctx, `WITH missing AS (
  SELECT m.student_id,array_agg(t.id ORDER BY t.due_at,t.id) AS ids,
         array_agg(t.id) FILTER (WHERE t.weak_word_count IS NOT NULL) AS personal
  FROM learning_tasks t JOIN student_group_members m ON m.group_id=t.group_id
  WHERE t.teacher_id=$1 AND t.cancelled_at IS NULL AND NOT t.legacy AND t.due_at>$2
  -- A personal paper is deliberately omitted for an existing member with
  -- no candidate words. Only later members missed the original selection.
  AND (t.weak_word_count IS NULL OR m.created_at>t.assigned_at)
  AND NOT EXISTS (SELECT 1 FROM task_recipients r WHERE r.task_id=t.id AND r.student_id=m.student_id)
  GROUP BY m.student_id
 )
 SELECT s.id,count(a.student_id),coalesce(m.ids,'{}'::uuid[]),m.personal
 FROM students s LEFT JOIN leaf_awards a ON a.student_id=s.id
 LEFT JOIN missing m ON m.student_id=s.id
 WHERE s.teacher_id=$1 AND s.deleted_at IS NULL GROUP BY s.id,m.ids,m.personal`, mustTeacher(ctx), now)
	if err != nil {
		return nil, err
	}
	defer summaries.Close()
	type summary struct {
		leaves            int
		missing, personal []uuid.UUID
	}
	byStudent := map[uuid.UUID]*summary{}
	for summaries.Next() {
		var id uuid.UUID
		var result summary
		if err := summaries.Scan(&id, &result.leaves, &result.missing, &result.personal); err != nil {
			return nil, err
		}
		byStudent[id] = &result
	}
	if err := summaries.Err(); err != nil {
		return nil, err
	}
	// Only later members with a missing personal task need a word lookup.
	// Reuse the exact publication rule once per pupil, regardless of task count.
	var late []uuid.UUID
	for _, st := range rows {
		if summary := byStudent[st.ID]; summary != nil && len(summary.personal) > 0 {
			late = append(late, st.ID)
		}
	}
	candidates, err := personalCandidates(ctx, s.q, late, now)
	if err != nil {
		return nil, err
	}
	out := api.StudentList{Items: []api.Student{}}
	for _, r := range rows {
		student := s.studentDTO(r, groups[r.ID], grants[r.ID])
		if result := byStudent[r.ID]; result != nil {
			if len(result.personal) > 0 {
				books := map[string]bool{}
				for _, g := range grants[r.ID] {
					books[g.BookID] = true
				}
				if len(s.weakest(candidates[r.ID], r, books, 1, now)) == 0 {
					result.missing = slices.DeleteFunc(result.missing, func(id uuid.UUID) bool { return slices.Contains(result.personal, id) })
				}
			}
			student.Leaves = &result.leaves
			student.MissingTaskIds = &result.missing
		}
		out.Items = append(out.Items, student)
	}
	return api.ListStudents200JSONResponse(out), nil
}

// takenMessage does not reveal another teacher's student; for the teacher's own student it names them.
func takenMessage(t db.FindTakenStudentNumbersRow, teacher uuid.UUID) string {
	if t.TeacherID == teacher {
		return "学号 " + t.StudentNumber + " 已经是你的学生“" + t.DisplayName + "”的学号了。"
	}
	return "学号 " + t.StudentNumber + " 已经被使用了。"
}

func errNumberTaken(msg string) error { return errConflict("student_number_taken", msg) }

// newStudentSetup validates the books + groups given when creating / importing students.
// books = the books to grant (the current book included); with neither given, the
// textbook's first book (a student always has at least one book, decisions.md #75).
// book = the current book (nil when not given: the first granted book is used).
func (s *Server) newStudentSetup(ctx context.Context, bookIDs *[]string, bookID *string, groupIDs []uuid.UUID) (textbookID string, books []string, book *string, err error) {
	textbookID = s.content.DefaultTextbookID()
	if textbookID == "" {
		return "", nil, nil, errors.New("no textbook loaded")
	}
	var ids []string
	if bookID != nil && *bookID != "" {
		ids = append(ids, *bookID)
		book = bookID
	}
	if bookIDs != nil {
		ids = append(ids, *bookIDs...)
	}
	if books, err = s.validBooks(textbookID, ids); err != nil {
		return "", nil, nil, err
	}
	if len(books) == 0 {
		tb, _ := s.content.Textbook(textbookID)
		books = []string{tb.FirstBookID()}
	}
	if book == nil {
		book = &books[0] // stored, so granting another book later never moves the child's home
	}
	return textbookID, books, book, s.checkOwnGroups(ctx, s.q, groupIDs)
}

func (s *Server) CreateStudent(ctx context.Context, req api.CreateStudentRequestObject) (api.CreateStudentResponseObject, error) {
	teacher := mustTeacher(ctx)
	num := strings.TrimSpace(req.Body.StudentNumber)
	name := strings.TrimSpace(req.Body.DisplayName)
	if !studentNumberRe.MatchString(num) {
		return nil, errBadRequest("学号只能包含字母、数字、- 和 _（最多 32 位）。")
	}
	if name == "" || utf8.RuneCountInString(name) > maxDisplayName {
		return nil, errBadRequest("请填写学生姓名（不超过 64 个字）。")
	}
	groupIDs := derefIDs(req.Body.GroupIds)
	textbookID, books, book, err := s.newStudentSetup(ctx, req.Body.BookIds, req.Body.CurrentBookId, groupIDs)
	if err != nil {
		return nil, err
	}
	password, generated, err := chooseStudentPassword(req.Body.Password)
	if err != nil {
		return nil, err
	}
	taken, err := s.q.FindTakenStudentNumbers(ctx, []string{num})
	if err != nil {
		return nil, err
	}
	if len(taken) > 0 {
		return nil, errNumberTaken(takenMessage(taken[0], teacher))
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return nil, err
	}
	var out api.StudentCreated
	err = s.membershipTx(ctx, func(q *db.Queries) error {
		st, err := q.CreateStudent(ctx, db.CreateStudentParams{ID: uuid.New(), TeacherID: teacher, TextbookID: textbookID, CurrentBookID: book, StudentNumber: num, DisplayName: name, PasswordHash: hash})
		if isUniqueViolation(err) {
			return errNumberTaken("学号 " + num + " 已经被使用了。")
		}
		if err != nil {
			return err
		}
		for _, g := range groupIDs {
			if err := q.AddGroupMember(ctx, db.AddGroupMemberParams{GroupID: g, StudentID: st.ID}); err != nil {
				return err
			}
		}
		if _, err := s.grantBooks(ctx, q, st.ID, teacher, books, "teacher", nil); err != nil {
			return err
		}
		grants, err := q.ListBookGrantsForStudent(ctx, st.ID)
		if err != nil {
			return err
		}
		cred := api.Credential{StudentId: st.ID, StudentNumber: num, DisplayName: name, Password: password, Generated: generated}
		batch, err := s.saveCredentialBatch(ctx, q, teacher, []api.Credential{cred})
		if err != nil {
			return err
		}
		out = api.StudentCreated{Student: s.studentDTO(st, groupIDs, grants), Credential: cred, CredentialBatchId: batch}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return api.CreateStudent201JSONResponse(out), nil
}

func chooseStudentPassword(given *string) (password string, generated bool, err error) {
	if given != nil && strings.TrimSpace(*given) != "" {
		p := strings.ToLower(strings.TrimSpace(*given))
		if l := utf8.RuneCountInString(p); l < 4 || l > 64 {
			return "", false, errBadRequest("密码需要 4 到 64 位。")
		}
		return p, false, nil
	}
	p, err := auth.NewStudentPassword()
	return p, true, err
}

func (s *Server) ResetStudentPassword(ctx context.Context, req api.ResetStudentPasswordRequestObject) (api.ResetStudentPasswordResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	var given *string
	if req.Body != nil {
		given = req.Body.Password
	}
	password, generated, err := chooseStudentPassword(given)
	if err != nil {
		return nil, err
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return nil, err
	}
	var out api.PasswordResetResult
	err = s.tx(ctx, func(q *db.Queries) error {
		if err := q.UpdateStudentPassword(ctx, db.UpdateStudentPasswordParams{ID: st.ID, PasswordHash: hash}); err != nil {
			return err
		}
		// a reset revokes existing sessions (e.g. a lost tablet)
		if err := q.DeleteSessionsForUser(ctx, db.DeleteSessionsForUserParams{UserType: "student", UserID: st.ID}); err != nil {
			return err
		}
		cred := api.Credential{StudentId: st.ID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, Password: password, Generated: generated}
		batch, err := s.saveCredentialBatch(ctx, q, st.TeacherID, []api.Credential{cred})
		out = api.PasswordResetResult{Credential: cred, CredentialBatchId: batch}
		return err
	})
	if err != nil {
		return nil, err
	}
	_ = s.q.ClearThrottle(ctx, db.ClearThrottleParams{Scope: "student", Key: st.StudentNumber})
	return api.ResetStudentPassword200JSONResponse(out), nil
}

func (s *Server) UpdateStudent(ctx context.Context, req api.UpdateStudentRequestObject) (api.UpdateStudentResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	b := req.Body
	if b.DisplayName == nil && b.CurrentBookId == nil && b.GroupIds == nil {
		return nil, errBadRequest("没有要修改的内容。")
	}
	name, book := st.DisplayName, st.CurrentBookID
	if b.DisplayName != nil {
		name = strings.TrimSpace(*b.DisplayName)
		if name == "" || utf8.RuneCountInString(name) > maxDisplayName {
			return nil, errBadRequest("请填写学生姓名（不超过 64 个字）。")
		}
	}
	if b.CurrentBookId != nil {
		if *b.CurrentBookId == "" {
			book = nil
		} else {
			if err := s.validBook(st.TextbookID, *b.CurrentBookId); err != nil {
				return nil, err
			}
			book = b.CurrentBookId
		}
	}
	groupIDs := derefIDs(b.GroupIds)
	teacher := mustTeacher(ctx)
	var updated db.Student
	err = s.membershipTx(ctx, func(q *db.Queries) error {
		if b.CurrentBookId != nil {
			if book != nil {
				// choosing a book the student doesn't have grants it (decisions.md #75)
				if _, err := s.grantBooks(ctx, q, st.ID, teacher, []string{*book}, "teacher", nil); err != nil {
					return err
				}
			}
			if err := s.setCurrentBook(ctx, q, st, book, "teacher", &teacher); err != nil {
				return err
			}
		}
		if b.GroupIds != nil {
			if err := s.checkOwnGroups(ctx, q, groupIDs); err != nil {
				return err
			}
			// Retain join dates for unchanged memberships, including when editing a name.
			if err := q.RemoveObsoleteMemberships(ctx, db.RemoveObsoleteMembershipsParams{StudentID: st.ID, KeepIds: groupIDs}); err != nil {
				return err
			}
			for _, g := range groupIDs {
				if err := q.AddGroupMember(ctx, db.AddGroupMemberParams{GroupID: g, StudentID: st.ID}); err != nil {
					return err
				}
			}
		}
		var err error
		updated, err = q.UpdateStudentProfile(ctx, db.UpdateStudentProfileParams{ID: st.ID, DisplayName: name, CurrentBookID: book})
		return notFoundIfNoRows(err, "学生")
	})
	if err != nil {
		return nil, err
	}
	dto, err := s.studentDTOWithGroups(ctx, updated)
	if err != nil {
		return nil, err
	}
	return api.UpdateStudent200JSONResponse(dto), nil
}

func (s *Server) SetStudentsBook(ctx context.Context, req api.SetStudentsBookRequestObject) (api.SetStudentsBookResponseObject, error) {
	sts, err := s.ownStudents(ctx, req.Body.StudentIds)
	if err != nil {
		return nil, err
	}
	for _, st := range sts {
		if err := s.validBook(st.TextbookID, req.Body.BookId); err != nil {
			return nil, err
		}
	}
	teacher := mustTeacher(ctx)
	book := req.Body.BookId
	var out api.StudentSetBookResult
	err = s.tx(ctx, func(q *db.Queries) error {
		for _, st := range sts {
			n, err := s.grantBooks(ctx, q, st.ID, teacher, []string{book}, "teacher", nil)
			if err != nil {
				return err
			}
			out.Granted += n
			if err := s.setCurrentBook(ctx, q, st, &book, "teacher", &teacher); err != nil {
				return err
			}
			out.Updated++
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return api.SetStudentsBook200JSONResponse(out), nil
}

func (s *Server) DeleteStudent(ctx context.Context, req api.DeleteStudentRequestObject) (api.DeleteStudentResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
	}
	if req.Params.Erase != nil && *req.Params.Erase {
		if err := s.eraseStudent(ctx, st.ID); err != nil {
			return nil, err
		}
		return api.DeleteStudent204Response{}, nil
	}
	err = s.tx(ctx, func(q *db.Queries) error {
		if _, err := q.SoftDeleteStudent(ctx, st.ID); err != nil {
			return err
		}
		return q.DeleteSessionsForUser(ctx, db.DeleteSessionsForUserParams{UserType: "student", UserID: st.ID})
	})
	if err != nil {
		return nil, err
	}
	return api.DeleteStudent204Response{}, nil
}

func (s *Server) GetStudentCredentials(ctx context.Context, req api.GetStudentCredentialsRequestObject) (api.GetStudentCredentialsResponseObject, error) {
	teacher := mustTeacher(ctx)
	var b db.CredentialBatch
	var err error
	if req.Params.BatchId != nil {
		b, err = s.q.GetCredentialBatch(ctx, db.GetCredentialBatchParams{ID: *req.Params.BatchId, TeacherID: teacher})
	} else {
		b, err = s.q.GetLatestCredentialBatch(ctx, teacher)
	}
	if err != nil {
		return nil, notFoundIfNoRows(err, "账号信息表")
	}
	if !b.ExpiresAt.After(s.now()) {
		return nil, &HTTPError{Status: 410, Code: "credentials_expired", Message: "账号信息表已过期。如需新的密码，请重置学生密码。"}
	}
	items, err := s.openCredentialBatch(b)
	if err != nil {
		return nil, err
	}
	items, err = activeCredentials(ctx, s.q, teacher, items)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		return nil, errNotFound("账号信息表")
	}
	t, err := s.q.GetTeacherByID(ctx, teacher)
	if err != nil {
		return nil, err
	}
	return api.GetStudentCredentials200JSONResponse(api.CredentialSheet{
		BatchId: b.ID, TeacherName: t.DisplayName, CreatedAt: b.CreatedAt, ExpiresAt: b.ExpiresAt, Items: items,
	}), nil
}

// ---------------------------------------------------------------- CSV import (SPEC 8.2)

type parsedRow struct {
	row      api.ImportRow
	number   string
	name     string
	password string // "" = generate
}

func importErr(code api.ImportRowErrorCode, field api.ImportRowErrorField, msg string) api.ImportRowError {
	f := field
	return api.ImportRowError{Code: code, Field: &f, Message: msg}
}

// parseImportCSV validates every row (pure; DB check for taken numbers happens after).
func parseImportCSV(text string, maxRows int) ([]parsedRow, error) {
	text = strings.TrimPrefix(text, "\uFEFF") // Excel BOM
	text = strings.ReplaceAll(text, "，", ",") // full-width commas from Chinese input methods
	r := csv.NewReader(strings.NewReader(text))
	r.FieldsPerRecord = -1
	r.TrimLeadingSpace = true
	var rows []parsedRow
	seen := map[string]int{}
	n, dataRows := 0, 0
	for {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errBadRequest("CSV 格式不正确：" + err.Error())
		}
		// row numbers are physical line numbers, so they match the spreadsheet and the
		// client's "remove bad rows" (blank lines are skipped by the reader but still counted)
		line, _ := r.FieldPos(0)
		n++
		pr := parsedRow{row: api.ImportRow{RowNumber: line, Errors: []api.ImportRowError{}}}
		for i := range rec {
			rec[i] = strings.TrimSpace(rec[i])
		}
		if len(rec) == 1 && rec[0] == "" {
			continue // blank line
		}
		if n == 1 && len(rec) > 0 && (strings.EqualFold(rec[0], "student_number") || rec[0] == "学号") {
			pr.row.Status = api.ImportRowStatusSkippedHeader
			rows = append(rows, pr)
			continue
		}
		dataRows++
		if dataRows > maxRows {
			return nil, errBadRequest(fmt.Sprintf("一次最多导入 %d 名学生，请分几次导入。", maxRows))
		}
		if len(rec) < 2 || len(rec) > 3 {
			pr.row.Errors = append(pr.row.Errors, api.ImportRowError{Code: api.WrongColumnCount, Message: "每行应该是：学号, 姓名, 密码（密码可以不填）。"})
		} else {
			pr.number, pr.name = rec[0], rec[1]
			if len(rec) == 3 {
				pr.password = strings.ToLower(rec[2])
			}
			pr.row.StudentNumber, pr.row.DisplayName = &pr.number, &pr.name
			provided := pr.password != ""
			pr.row.PasswordProvided = &provided
			switch {
			case pr.number == "":
				pr.row.Errors = append(pr.row.Errors, importErr(api.MissingStudentNumber, api.ImportRowErrorFieldStudentNumber, "缺少学号。"))
			case !studentNumberRe.MatchString(pr.number):
				pr.row.Errors = append(pr.row.Errors, importErr(api.InvalidStudentNumber, api.ImportRowErrorFieldStudentNumber, "学号只能包含字母、数字、- 和 _（最多 32 位）。"))
			default:
				if first, dup := seen[pr.number]; dup {
					pr.row.Errors = append(pr.row.Errors, importErr(api.DuplicateInFile, api.ImportRowErrorFieldStudentNumber, "和第 "+itoa(first)+" 行的学号重复。"))
				} else {
					seen[pr.number] = line
				}
			}
			if pr.name == "" {
				pr.row.Errors = append(pr.row.Errors, importErr(api.MissingDisplayName, api.ImportRowErrorFieldDisplayName, "缺少姓名。"))
			} else if utf8.RuneCountInString(pr.name) > maxDisplayName {
				pr.row.Errors = append(pr.row.Errors, importErr(api.DisplayNameTooLong, api.ImportRowErrorFieldDisplayName, "姓名太长（最多 64 个字）。"))
			}
			if pr.password != "" && (utf8.RuneCountInString(pr.password) < 4 || utf8.RuneCountInString(pr.password) > 64) {
				pr.row.Errors = append(pr.row.Errors, importErr(api.InvalidPassword, api.ImportRowErrorFieldPassword, "密码需要 4 到 64 位，或者留空自动生成。"))
			}
		}
		rows = append(rows, pr)
	}
	return rows, nil
}

func (s *Server) ImportStudents(ctx context.Context, req api.ImportStudentsRequestObject) (api.ImportStudentsResponseObject, error) {
	teacher := mustTeacher(ctx)
	if len(req.Body.Csv) > s.cfg.CSVImportMaxBytes {
		return nil, errBadRequest("文件太大了。")
	}
	groupIDs := derefIDs(req.Body.GroupIds)
	textbookID, books, book, err := s.newStudentSetup(ctx, req.Body.BookIds, req.Body.CurrentBookId, groupIDs)
	if err != nil {
		return nil, err
	}
	rows, err := parseImportCSV(req.Body.Csv, s.cfg.CSVImportMaxRows)
	if err != nil {
		return nil, err
	}
	if len(groupIDs) > 0 {
		groups, err := s.classBooks(ctx, s.pool)
		if err != nil {
			return nil, err
		}
		for _, g := range groupIDs {
			people := groups[g]
			for _, r := range rows {
				if r.name != "" {
					people = append(people, readerBooks{Name: r.name, Textbook: textbookID, Books: books})
				}
			}
			common := bookSet(people)
			if len(common.BookIds) == 0 {
				return nil, s.classGap(common.Missing)
			}
		}
	}
	var numbers []string
	for _, r := range rows {
		if r.number != "" {
			numbers = append(numbers, r.number)
		}
	}
	taken, err := s.q.FindTakenStudentNumbers(ctx, numbers)
	if err != nil {
		return nil, err
	}
	takenBy := map[string]db.FindTakenStudentNumbersRow{}
	for _, t := range taken {
		takenBy[t.StudentNumber] = t
	}
	res := api.StudentImportResult{Rows: []api.ImportRow{}}
	for i := range rows {
		r := &rows[i]
		if r.row.Status == api.ImportRowStatusSkippedHeader {
			res.Rows = append(res.Rows, r.row)
			continue
		}
		if t, ok := takenBy[r.number]; ok {
			r.row.Errors = append(r.row.Errors, importErr(api.StudentNumberTaken, api.ImportRowErrorFieldStudentNumber, takenMessage(t, teacher)))
		}
		res.Summary.TotalRows++
		if len(r.row.Errors) == 0 {
			r.row.Status = api.ImportRowStatusValid
			res.Summary.ValidRows++
		} else {
			r.row.Status = api.ImportRowStatusInvalid
			res.Summary.InvalidRows++
		}
		res.Rows = append(res.Rows, r.row)
	}
	if !req.Body.Confirm {
		return api.ImportStudents200JSONResponse(res), nil
	}
	if res.Summary.InvalidRows > 0 || res.Summary.ValidRows == 0 {
		return nil, &HTTPError{Status: 422, Code: "import_invalid", Message: "还有错误的行，请改正后再导入。"}
	}
	created := []api.Student{}
	creds := []api.Credential{}
	err = s.membershipTx(ctx, func(q *db.Queries) error {
		for _, r := range rows {
			if r.row.Status != api.ImportRowStatusValid {
				continue
			}
			pw := r.password
			generated := false
			if pw == "" {
				if pw, err = auth.NewStudentPassword(); err != nil {
					return err
				}
				generated = true
			}
			hash, err := auth.HashPassword(pw)
			if err != nil {
				return err
			}
			st, err := q.CreateStudent(ctx, db.CreateStudentParams{ID: uuid.New(), TeacherID: teacher, TextbookID: textbookID, CurrentBookID: book, StudentNumber: r.number, DisplayName: r.name, PasswordHash: hash})
			if isUniqueViolation(err) {
				return errNumberTaken("学号 " + r.number + " 已经被使用了。")
			}
			if err != nil {
				return err
			}
			for _, g := range groupIDs {
				if err := q.AddGroupMember(ctx, db.AddGroupMemberParams{GroupID: g, StudentID: st.ID}); err != nil {
					return err
				}
			}
			if _, err := s.grantBooks(ctx, q, st.ID, teacher, books, "teacher", nil); err != nil {
				return err
			}
			grants, err := q.ListBookGrantsForStudent(ctx, st.ID)
			if err != nil {
				return err
			}
			created = append(created, s.studentDTO(st, groupIDs, grants))
			creds = append(creds, api.Credential{StudentId: st.ID, StudentNumber: r.number, DisplayName: r.name, Password: pw, Generated: generated})
		}
		batch, err := s.saveCredentialBatch(ctx, q, teacher, creds)
		res.CredentialBatchId = &batch
		return err
	})
	if err != nil {
		return nil, err
	}
	res.Committed = true
	res.Created = &created
	res.Credentials = &creds
	return api.ImportStudents200JSONResponse(res), nil
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}

// eraseStudent permanently deletes a student and all of their learning data (a parent's
// deletion request, decisions.md #67). Recording files are deleted after the rows are gone;
// a file that fails to delete is logged (the 90-day lifecycle rule removes it anyway).
func (s *Server) eraseStudent(ctx context.Context, id uuid.UUID) error {
	keys, err := s.q.ListRecordingKeysForStudent(ctx, id)
	if err != nil {
		return err
	}
	err = s.tx(ctx, func(q *db.Queries) error {
		for _, f := range []func(context.Context, uuid.UUID) error{
			q.EraseStudyIntervals, q.EraseStudentAttempts, q.EraseStudentWordStates, q.EraseStudentProgress, q.EraseStudentDailyReviews,
			q.EraseStudentRecordings, q.EraseStudentBookTestTakers, q.EraseStudentBookGrants, q.EraseStudentBookGrantEvents,
			q.EraseStudentCurrentBookEvents, q.EraseStudentAssignments, q.EraseStudentGroupMemberships, q.EraseStudentSessions,
		} {
			if err := f(ctx, id); err != nil {
				return err
			}
		}
		_, err := q.HardDeleteStudent(ctx, id)
		return err
	})
	if err != nil {
		return err
	}
	// Cascading deletes atomically queued the photo keys. Retry failures on
	// the next retention run even if the browser already closed.
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	if _, err := s.drainPhotoDeletes(cleanup, "dictations/"+id.String()+"/"); err != nil {
		s.log.Error("erase student: dictation photo cleanup deferred", "err", err)
	}
	for _, k := range keys {
		if err := s.recordings.Delete(ctx, k); err != nil {
			s.log.Error("erase student: recording file not deleted", "key", k, "err", err)
		}
	}
	return nil
}
