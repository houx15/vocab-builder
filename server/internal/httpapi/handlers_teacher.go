package httpapi

import (
	"context"
	"fmt"
	"encoding/csv"
	"errors"
	"io"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/db"
)

var studentNumberRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

const maxDisplayName = 64

// ownClass returns the class if it belongs to the current teacher (404 otherwise, so
// other teachers' class ids are indistinguishable from non-existent ones).
func (s *Server) ownClass(ctx context.Context, classID uuid.UUID) (db.GetClassForTeacherRow, error) {
	c, err := s.q.GetClassForTeacher(ctx, db.GetClassForTeacherParams{ID: classID, TeacherID: mustTeacher(ctx)})
	return c, notFoundIfNoRows(err, "班级")
}

func (s *Server) ownStudent(ctx context.Context, studentID uuid.UUID) (db.Student, error) {
	st, err := s.q.GetStudentForTeacher(ctx, db.GetStudentForTeacherParams{ID: studentID, TeacherID: mustTeacher(ctx)})
	return st, notFoundIfNoRows(err, "学生")
}

func classSummary(c db.Class, count int32) api.ClassSummary {
	return api.ClassSummary{Id: c.ID, Name: c.Name, ClassCode: strings.TrimSpace(c.ClassCode), TextbookId: c.TextbookID, StudentCount: int(count), CreatedAt: c.CreatedAt}
}

func studentDTO(st db.Student) api.Student {
	return api.Student{Id: st.ID, ClassId: st.ClassID, StudentNumber: st.StudentNumber, DisplayName: st.DisplayName, CreatedAt: st.CreatedAt, LastActiveAt: st.LastActiveAt}
}

func isUniqueViolation(err error) bool {
	var pe *pgconn.PgError
	return errors.As(err, &pe) && pe.Code == "23505"
}

// ---------------------------------------------------------------- classes

func (s *Server) ListClasses(ctx context.Context, _ api.ListClassesRequestObject) (api.ListClassesResponseObject, error) {
	rows, err := s.q.ListClassesForTeacher(ctx, mustTeacher(ctx))
	if err != nil {
		return nil, err
	}
	out := api.ClassList{Items: []api.ClassSummary{}}
	for _, r := range rows {
		out.Items = append(out.Items, classSummary(db.Class{ID: r.ID, TeacherID: r.TeacherID, Name: r.Name, ClassCode: r.ClassCode, TextbookID: r.TextbookID, CreatedAt: r.CreatedAt}, r.StudentCount))
	}
	return api.ListClasses200JSONResponse(out), nil
}

func (s *Server) CreateClass(ctx context.Context, req api.CreateClassRequestObject) (api.CreateClassResponseObject, error) {
	name := strings.TrimSpace(req.Body.Name)
	if name == "" || utf8.RuneCountInString(name) > 64 {
		return nil, errBadRequest("请填写班级名称（不超过 64 个字）。")
	}
	if _, ok := s.content.Textbook(req.Body.TextbookId); !ok {
		return nil, errBadRequest("没有这个教材版本。")
	}
	for range 10 { // retry on the (unlikely) class-code collision
		code, err := auth.NewClassCode()
		if err != nil {
			return nil, err
		}
		c, err := s.q.CreateClass(ctx, db.CreateClassParams{ID: uuid.New(), TeacherID: mustTeacher(ctx), Name: name, ClassCode: code, TextbookID: req.Body.TextbookId})
		if isUniqueViolation(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		return api.CreateClass201JSONResponse(classSummary(c, 0)), nil
	}
	return nil, errors.New("could not allocate a class code")
}

func (s *Server) GetClass(ctx context.Context, req api.GetClassRequestObject) (api.GetClassResponseObject, error) {
	c, err := s.ownClass(ctx, req.ClassId)
	if err != nil {
		return nil, err
	}
	rows, err := s.q.ListStudentsInClass(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	out := api.ClassDetail{
		Class:    classSummary(db.Class{ID: c.ID, Name: c.Name, ClassCode: c.ClassCode, TextbookID: c.TextbookID, CreatedAt: c.CreatedAt}, c.StudentCount),
		Students: []api.Student{},
	}
	for _, r := range rows {
		out.Students = append(out.Students, studentDTO(r))
	}
	return api.GetClass200JSONResponse(out), nil
}

// ---------------------------------------------------------------- students

func errNumberTaken(num, className string) error {
	msg := "学号 " + num + " 已经被使用了。"
	if className != "" {
		msg = "学号 " + num + " 已经在“" + className + "”中使用了。"
	}
	return errConflict("student_number_taken", msg)
}

func (s *Server) CreateStudent(ctx context.Context, req api.CreateStudentRequestObject) (api.CreateStudentResponseObject, error) {
	c, err := s.ownClass(ctx, req.ClassId)
	if err != nil {
		return nil, err
	}
	num := strings.TrimSpace(req.Body.StudentNumber)
	name := strings.TrimSpace(req.Body.DisplayName)
	if !studentNumberRe.MatchString(num) {
		return nil, errBadRequest("学号只能包含字母、数字、- 和 _（最多 32 位）。")
	}
	if name == "" || utf8.RuneCountInString(name) > maxDisplayName {
		return nil, errBadRequest("请填写学生姓名（不超过 64 个字）。")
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
		return nil, errNumberTaken(num, taken[0].ClassName)
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return nil, err
	}
	var out api.StudentCreated
	err = s.tx(ctx, func(q *db.Queries) error {
		st, err := q.CreateStudent(ctx, db.CreateStudentParams{ID: uuid.New(), ClassID: c.ID, StudentNumber: num, DisplayName: name, PasswordHash: hash})
		if isUniqueViolation(err) {
			return errNumberTaken(num, "")
		}
		if err != nil {
			return err
		}
		cred := api.Credential{StudentId: st.ID, StudentNumber: num, DisplayName: name, Password: password, Generated: generated}
		batch, err := s.saveCredentialBatch(ctx, q, c.ID, []api.Credential{cred})
		if err != nil {
			return err
		}
		out = api.StudentCreated{Student: studentDTO(st), Credential: cred, CredentialBatchId: batch}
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
		batch, err := s.saveCredentialBatch(ctx, q, st.ClassID, []api.Credential{cred})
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
	name := strings.TrimSpace(req.Body.DisplayName)
	if name == "" || utf8.RuneCountInString(name) > maxDisplayName {
		return nil, errBadRequest("请填写学生姓名（不超过 64 个字）。")
	}
	updated, err := s.q.UpdateStudentName(ctx, db.UpdateStudentNameParams{ID: st.ID, DisplayName: name})
	if err != nil {
		return nil, notFoundIfNoRows(err, "学生")
	}
	return api.UpdateStudent200JSONResponse(studentDTO(updated)), nil
}

func (s *Server) DeleteStudent(ctx context.Context, req api.DeleteStudentRequestObject) (api.DeleteStudentResponseObject, error) {
	st, err := s.ownStudent(ctx, req.StudentId)
	if err != nil {
		return nil, err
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
	c, err := s.ownClass(ctx, req.ClassId)
	if err != nil {
		return nil, err
	}
	var b db.CredentialBatch
	if req.Params.BatchId != nil {
		b, err = s.q.GetCredentialBatch(ctx, db.GetCredentialBatchParams{ID: *req.Params.BatchId, ClassID: c.ID})
	} else {
		b, err = s.q.GetLatestCredentialBatch(ctx, c.ID)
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
	return api.GetStudentCredentials200JSONResponse(api.CredentialSheet{
		BatchId: b.ID, ClassId: c.ID, ClassName: c.Name, CreatedAt: b.CreatedAt, ExpiresAt: b.ExpiresAt, Items: items,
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
			pr.row.Status = api.SkippedHeader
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
	c, err := s.ownClass(ctx, req.ClassId)
	if err != nil {
		return nil, err
	}
	if len(req.Body.Csv) > s.cfg.CSVImportMaxBytes {
		return nil, errBadRequest("文件太大了。")
	}
	rows, err := parseImportCSV(req.Body.Csv, s.cfg.CSVImportMaxRows)
	if err != nil {
		return nil, err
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
	takenIn := map[string]string{}
	for _, t := range taken {
		takenIn[t.StudentNumber] = t.ClassName
	}
	res := api.StudentImportResult{Rows: []api.ImportRow{}}
	for i := range rows {
		r := &rows[i]
		if r.row.Status == api.SkippedHeader {
			res.Rows = append(res.Rows, r.row)
			continue
		}
		if cls, ok := takenIn[r.number]; ok {
			r.row.Errors = append(r.row.Errors, importErr(api.StudentNumberTaken, api.ImportRowErrorFieldStudentNumber, "学号已经在“"+cls+"”中使用了。"))
		}
		res.Summary.TotalRows++
		if len(r.row.Errors) == 0 {
			r.row.Status = api.Valid
			res.Summary.ValidRows++
		} else {
			r.row.Status = api.Invalid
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
	err = s.tx(ctx, func(q *db.Queries) error {
		for _, r := range rows {
			if r.row.Status != api.Valid {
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
			st, err := q.CreateStudent(ctx, db.CreateStudentParams{ID: uuid.New(), ClassID: c.ID, StudentNumber: r.number, DisplayName: r.name, PasswordHash: hash})
			if isUniqueViolation(err) {
				return errNumberTaken(r.number, "")
			}
			if err != nil {
				return err
			}
			created = append(created, studentDTO(st))
			creds = append(creds, api.Credential{StudentId: st.ID, StudentNumber: r.number, DisplayName: r.name, Password: pw, Generated: generated})
		}
		batch, err := s.saveCredentialBatch(ctx, q, c.ID, creds)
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

// ---------------------------------------------------------------- assignments (SPEC 8.3)

func (s *Server) ListAssignments(ctx context.Context, req api.ListAssignmentsRequestObject) (api.ListAssignmentsResponseObject, error) {
	c, err := s.ownClass(ctx, req.ClassId)
	if err != nil {
		return nil, err
	}
	as, err := s.q.ListAssignmentsForClass(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	out := api.AssignmentList{Items: []api.Assignment{}}
	for _, a := range as {
		dto, err := s.assignmentDTO(ctx, a, int(c.StudentCount))
		if err != nil {
			return nil, err
		}
		out.Items = append(out.Items, dto)
	}
	return api.ListAssignments200JSONResponse(out), nil
}

func (s *Server) assignmentDTO(ctx context.Context, a db.Assignment, studentCount int) (api.Assignment, error) {
	dto := api.Assignment{Id: a.ID, ClassId: a.ClassID, UnitId: a.UnitID, DueAt: a.DueAt, CreatedAt: a.CreatedAt}
	if u, ok := s.content.Unit(a.UnitID); ok {
		dto.UnitTitle = &u.Title
	}
	prog, err := s.q.ListUnitProgressForClassUnit(ctx, db.ListUnitProgressForClassUnitParams{ClassID: a.ClassID, UnitID: a.UnitID})
	if err != nil {
		return dto, err
	}
	dto.Counts.Total = studentCount
	for _, p := range prog {
		switch p.Status {
		case "completed":
			dto.Counts.Completed++
		case "in_progress":
			dto.Counts.InProgress++
		}
	}
	dto.Counts.NotStarted = studentCount - dto.Counts.Completed - dto.Counts.InProgress
	return dto, nil
}

func (s *Server) CreateAssignment(ctx context.Context, req api.CreateAssignmentRequestObject) (api.CreateAssignmentResponseObject, error) {
	c, err := s.ownClass(ctx, req.ClassId)
	if err != nil {
		return nil, err
	}
	u, ok := s.content.Unit(req.Body.UnitId)
	if !ok || u.TextbookID != c.TextbookID {
		return nil, errBadRequest("这个单元不属于本班的教材。")
	}
	existing, err := s.q.ListAssignmentsForClass(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	for _, e := range existing {
		if e.UnitID == u.ID {
			return nil, errConflict("already_assigned", "这个单元已经布置给本班了。")
		}
	}
	a, err := s.q.CreateAssignment(ctx, db.CreateAssignmentParams{ID: uuid.New(), ClassID: c.ID, UnitID: u.ID, DueAt: req.Body.DueAt})
	if err != nil {
		return nil, err
	}
	dto, err := s.assignmentDTO(ctx, a, int(c.StudentCount))
	if err != nil {
		return nil, err
	}
	return api.CreateAssignment201JSONResponse(dto), nil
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
