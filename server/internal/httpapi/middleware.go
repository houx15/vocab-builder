package httpapi

import (
	"context"
	"net/http"
	"time"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/db"
)

const (
	sessionCookie = "vb_session"
	csrfCookie    = "vb_csrf"
	csrfHeader    = "X-CSRF-Token"
)

// Principal is the authenticated user of a request.
type Principal struct {
	Type        string // "teacher" | "student"
	ID          uuid.UUID
	SessionHash []byte
	ExpiresAt   time.Time
}

type ctxKey int

const (
	principalKey ctxKey = iota
	cookiesKey
	previousSessionKey
)

func principalFrom(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(principalKey).(Principal)
	return p, ok
}

// mustStudent / mustTeacher are used by handlers; the middleware has already
// enforced the role, so failing here indicates a routing bug.
func mustStudent(ctx context.Context) uuid.UUID {
	p, _ := principalFrom(ctx)
	return p.ID
}

func mustTeacher(ctx context.Context) uuid.UUID {
	p, _ := principalFrom(ctx)
	return p.ID
}

// addCookie lets a handler set cookies (strict responses only carry one Set-Cookie header).
func addCookie(ctx context.Context, c *http.Cookie) {
	if jar, ok := ctx.Value(cookiesKey).(*[]*http.Cookie); ok {
		*jar = append(*jar, c)
	}
}

type role int

const (
	rolePublic role = iota
	roleAny
	roleStudent
	roleTeacher
)

// operationRoles is the single place where access per operation is declared
// (SPEC 10.9: permission checks are centralised in server middleware + SQL scoping).
var operationRoles = map[string]role{
	"RecordActivity":     roleStudent,
	"PersonalDictation":  roleTeacher,
	"CommonBooks":        roleTeacher,
	"RecordStudyTime":    roleStudent,
	"StudentOverview":    roleTeacher,
	"ClassOverview":      roleTeacher,
	"GetStudyLog":        roleStudent,
	"GetWordBank":        roleStudent,
	"GetWordHistory":     roleStudent,
	"GetWeeklyRanking":   roleStudent,
	"GetPupilHome":       roleStudent,
	"GetTaskRanking":     roleStudent,
	"SetSprout":          roleStudent,
	"GetGarden":          roleStudent,
	"RecordReading":      roleStudent,
	"StartUnitDictation": roleStudent,
	"CheckUnitDictation": roleStudent,
	"MyTasks":            roleStudent,
	"ChangeBookAccess":   roleTeacher,
	"GetBookAccess":      roleTeacher,
	"PupilReport":        roleTeacher,
	"TaskReport":         roleTeacher,
	"AddTaskRecipients":  roleTeacher,
	"ChangeTask":         roleTeacher,
	"GetTask":            roleTeacher,
	"CreateTask":         roleTeacher,
	"ListTasks":          roleTeacher,
	"TeacherLogin":       rolePublic,
	"StudentLogin":       rolePublic,

	"Logout":          roleAny,
	"GetCurrentUser":  roleAny,
	"ListUnits":       roleAny,
	"GetUnitManifest": roleAny,

	"GetStudentHome":           roleStudent,
	"GetTodayReview":           roleStudent,
	"GetRelearnList":           roleStudent,
	"UploadAttemptsBatch":      roleStudent,
	"SaveUnitProgress":         roleStudent,
	"ListMyWordStates":         roleStudent,
	"CreateRecordingUploadUrl": roleStudent,
	"SetCompanion":             roleStudent,
	"CreateRecording":          roleStudent,
	"SetMyCurrentBook":         roleStudent,
	"ListMyBookWordStates":     roleStudent,
	"GetMyBookTest":            roleStudent,
	"AnswerMyBookTest":         roleStudent,
	"CompleteMyBookTest":       roleStudent,

	"UpdateDailyDefaults": roleTeacher,
	"GetDaily":            roleTeacher,
	"SetCheckin":          roleTeacher,
	"SuggestDictation":    roleTeacher,
	"GetDictation":        roleTeacher,
	"ListDictations":      roleTeacher,
	"PublishDictation":    roleTeacher,
	"RedoDictation":       roleTeacher,
	"CreateDictation":     roleTeacher,
	"ListMyDictations":    roleStudent,
	"SubmitDictation":     roleStudent,
	"GetMyDictation":      roleStudent,
	"AppealDictation":     roleStudent,

	"GrantBooks":               roleTeacher,
	"GetStudentBookWordStates": roleTeacher,
	"GetBookProgress":          roleTeacher,
	"ListBookTests":            roleTeacher,
	"CreateBookTest":           roleTeacher,
	"GetBookTest":              roleTeacher,

	"ListStudents":            roleTeacher,
	"CreateStudent":           roleTeacher,
	"ImportStudents":          roleTeacher,
	"GetStudentCredentials":   roleTeacher,
	"SetStudentsBook":         roleTeacher,
	"ResetStudentPassword":    roleTeacher,
	"UpdateStudent":           roleTeacher,
	"DeleteStudent":           roleTeacher,
	"DeleteStudentAssignment": roleTeacher,
	"ListGroups":              roleTeacher,
	"CreateGroup":             roleTeacher,
	"UpdateGroup":             roleTeacher,
	"DeleteGroup":             roleTeacher,
	"UpdateGroupMembers":      roleTeacher,
	"ListAssignments":         roleTeacher,
	"CreateAssignment":        roleTeacher,
	"TaskWordGrid":            roleTeacher,
	"MarkingQueue":            roleTeacher,
	"GetUnitDashboard":        roleTeacher,
	"GetStudentProgress":      roleTeacher,
	"ListStudentRecordings":   roleTeacher,
}

// authenticate resolves the session cookie to a Principal (nil if absent / invalid / expired).
func (s *Server) authenticate(ctx context.Context, r *http.Request) (*Principal, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return nil, nil
	}
	hash := auth.HashToken(c.Value)
	sess, err := s.q.GetSession(ctx, db.GetSessionParams{IDHash: hash, Now: s.now()})
	if err != nil {
		return nil, nil // not found / expired
	}
	// keep last_seen_at roughly current without writing on every request
	if s.now().Sub(sess.LastSeenAt) > time.Minute {
		_ = s.q.TouchSession(ctx, hash)
		if sess.UserType == "student" {
			_ = s.q.TouchStudentActive(ctx, db.TouchStudentActiveParams{ID: sess.UserID, At: s.now()})
		}
	}
	return &Principal{Type: sess.UserType, ID: sess.UserID, SessionHash: hash, ExpiresAt: sess.ExpiresAt}, nil
}

// StrictMiddleware enforces authentication, role and CSRF per operation, and
// flushes handler-set cookies onto the response.
func (s *Server) StrictMiddleware(f api.StrictHandlerFunc, operationID string) api.StrictHandlerFunc {
	return func(ctx context.Context, w http.ResponseWriter, r *http.Request, req any) (any, error) {
		need, known := operationRoles[operationID]
		if !known {
			return nil, errForbidden() // fail closed for operations missing from the table
		}
		if need == rolePublic {
			if c, err := r.Cookie(sessionCookie); err == nil {
				ctx = context.WithValue(ctx, previousSessionKey, auth.HashToken(c.Value))
			}
		} else {
			p, err := s.authenticate(ctx, r)
			if err != nil {
				return nil, err
			}
			if p == nil {
				return nil, errUnauthorized()
			}
			// Name the authenticated account on every authenticated response so the client gate
			// can drop answers and switch/logout immediately if another tab changed accounts.
			w.Header().Set("X-Auth-User", p.Type+":"+p.ID.String())
			if owner := r.Header.Get("X-Pupil-ID"); owner != "" && (p.Type != "student" || p.ID.String() != owner) {
				return nil, errConflict("account_changed", "账号已切换。")
			}
			if (need == roleStudent && p.Type != "student") || (need == roleTeacher && p.Type != "teacher") {
				return nil, errForbidden()
			}
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				if !auth.CheckCSRF(s.cfg.SigningKey, p.SessionHash, r.Header.Get(csrfHeader)) {
					return nil, &HTTPError{Status: 403, Code: "csrf_failed", Message: "页面已过期，请刷新后再试。"}
				}
			}
			ctx = context.WithValue(ctx, principalKey, *p)
		}
		jar := []*http.Cookie{}
		ctx = context.WithValue(ctx, cookiesKey, &jar)
		resp, err := f(ctx, w, r, req)
		for _, c := range jar {
			http.SetCookie(w, c)
		}
		return resp, err
	}
}

// The lifetime is sent as Max-Age (relative), not an absolute Expires date: expires comes from the
// app clock, which tests and the clock-shifted e2e move away from the browser's real clock.
func (s *Server) sessionCookies(token, csrf string, expires time.Time) []*http.Cookie {
	maxAge := max(1, int(expires.Sub(s.now()).Seconds()))
	return []*http.Cookie{
		{Name: sessionCookie, Value: token, Path: "/", MaxAge: maxAge, HttpOnly: true, Secure: s.cfg.CookieSecure, SameSite: http.SameSiteLaxMode},
		// readable by JS for the double-submit header (SPEC 10.9)
		{Name: csrfCookie, Value: csrf, Path: "/", MaxAge: maxAge, HttpOnly: false, Secure: s.cfg.CookieSecure, SameSite: http.SameSiteLaxMode},
	}
}
