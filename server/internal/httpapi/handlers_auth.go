package httpapi

import (
	"context"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// A whole classroom often shares one public IP, so the per-IP limit is a multiple of
// the per-account limit; the per-account limit is LOGIN_MAX_FAILURES (decisions.md #38).
const ipFailureMultiplier = 5

type reqIPKey struct{}

// WithClientIP stores the client IP for login throttling (set by an outer http middleware).
func WithClientIP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), reqIPKey{}, realIP(r))))
	})
}

func clientIP(ctx context.Context) string {
	ip, _ := ctx.Value(reqIPKey{}).(string)
	return ip
}

func errInvalidCredentials(student bool) error {
	msg := "用户名或密码不对，请再试一次。"
	if student {
		msg = "学号或密码不对，请再检查一下哦。"
	}
	return &HTTPError{Status: 401, Code: "invalid_credentials", Message: msg}
}

// checkLocked returns a 429 error if any of the throttle keys is locked.
func (s *Server) checkLocked(ctx context.Context, keys [][2]string) error {
	now := s.now()
	for _, k := range keys {
		t, err := s.q.GetThrottle(ctx, db.GetThrottleParams{Scope: k[0], Key: k[1]})
		if err != nil {
			continue
		}
		if t.LockedUntil != nil && t.LockedUntil.After(now) {
			secs := int(math.Ceil(t.LockedUntil.Sub(now).Seconds()))
			return &HTTPError{Status: 429, Code: "too_many_attempts", RetryAfter: secs,
				Message: "试错太多次啦，请过一会儿再登录，或者请老师帮忙。"}
		}
	}
	return nil
}

func (s *Server) recordFailure(ctx context.Context, scope, key string, max int) {
	now := s.now()
	t, err := s.q.GetThrottle(ctx, db.GetThrottleParams{Scope: scope, Key: key})
	count, first := 1, now
	if err == nil {
		// a finished lockout (or a stale streak) starts a new count
		stale := now.Sub(t.LastFailedAt) > s.cfg.LoginLockout
		expired := t.LockedUntil != nil && !t.LockedUntil.After(now)
		if !stale && !expired {
			count, first = int(t.FailureCount)+1, t.FirstFailedAt
		}
	}
	var locked *time.Time
	if count >= max {
		l := now.Add(s.cfg.LoginLockout)
		locked = &l
	}
	_ = s.q.UpsertThrottle(ctx, db.UpsertThrottleParams{
		Scope: scope, Key: key, FailureCount: int32(count), FirstFailedAt: first, LastFailedAt: now, LockedUntil: locked,
	})
}

func (s *Server) loginFailed(ctx context.Context, accountScope, account string, student bool) error {
	s.recordFailure(ctx, "ip", clientIP(ctx), s.cfg.LoginMaxFailures*ipFailureMultiplier)
	s.recordFailure(ctx, accountScope, account, s.cfg.LoginMaxFailures)
	return errInvalidCredentials(student)
}

func (s *Server) startSession(ctx context.Context, userType string, userID uuid.UUID, ttl time.Duration) (string, time.Time, error) {
	token, hash, err := auth.NewSessionToken()
	if err != nil {
		return "", time.Time{}, err
	}
	exp := s.now().Add(ttl)
	if err := s.tx(ctx, func(q *db.Queries) error {
		if old, ok := ctx.Value(previousSessionKey).([]byte); ok {
			if err := q.DeleteSession(ctx, old); err != nil {
				return err
			}
		}
		return q.CreateSession(ctx, db.CreateSessionParams{IDHash: hash, UserType: userType, UserID: userID, ExpiresAt: exp})
	}); err != nil {
		return "", time.Time{}, err
	}
	if userType == "student" {
		_ = s.q.TouchStudentActive(ctx, db.TouchStudentActiveParams{ID: userID, At: s.now()})
	}
	csrf := auth.CSRFToken(s.cfg.SigningKey, hash)
	for _, c := range s.sessionCookies(token, csrf, exp) {
		addCookie(ctx, c)
	}
	return csrf, exp, nil
}

func (s *Server) TeacherLogin(ctx context.Context, req api.TeacherLoginRequestObject) (api.TeacherLoginResponseObject, error) {
	username := strings.TrimSpace(req.Body.Username)
	key := strings.ToLower(username)
	if username == "" || req.Body.Password == "" {
		return nil, errBadRequest("请输入用户名和密码。")
	}
	if err := s.checkLocked(ctx, [][2]string{{"ip", clientIP(ctx)}, {"teacher", key}}); err != nil {
		return nil, err
	}
	t, err := s.q.GetTeacherByUsername(ctx, username)
	if errors.Is(err, pgx.ErrNoRows) {
		auth.VerifyDummy(req.Body.Password)
		return nil, s.loginFailed(ctx, "teacher", key, false)
	} else if err != nil {
		return nil, err
	}
	if ok, _ := auth.VerifyPassword(req.Body.Password, t.PasswordHash); !ok {
		return nil, s.loginFailed(ctx, "teacher", key, false)
	}
	_ = s.q.ClearThrottle(ctx, db.ClearThrottleParams{Scope: "teacher", Key: key})
	csrf, exp, err := s.startSession(ctx, "teacher", t.ID, s.cfg.SessionTTLTeacher)
	if err != nil {
		return nil, err
	}
	return api.TeacherLogin200JSONResponse{Body: api.SessionInfo{CsrfToken: csrf, ExpiresAt: exp, User: s.teacherUser(t)}}, nil
}

func (s *Server) StudentLogin(ctx context.Context, req api.StudentLoginRequestObject) (api.StudentLoginResponseObject, error) {
	num := strings.TrimSpace(req.Body.StudentNumber)
	if num == "" || req.Body.Password == "" {
		return nil, errBadRequest("请输入学号和密码。")
	}
	if err := s.checkLocked(ctx, [][2]string{{"ip", clientIP(ctx)}, {"student", num}}); err != nil {
		return nil, err
	}
	st, err := s.q.GetActiveStudentByNumber(ctx, num)
	if errors.Is(err, pgx.ErrNoRows) {
		auth.VerifyDummy(req.Body.Password)
		return nil, s.loginFailed(ctx, "student", num, true)
	} else if err != nil {
		return nil, err
	}
	// student passwords are lower-case only; accept what a child types on a caps-locked keyboard
	if ok, _ := auth.VerifyPassword(strings.ToLower(strings.TrimSpace(req.Body.Password)), st.PasswordHash); !ok {
		return nil, s.loginFailed(ctx, "student", num, true)
	}
	_ = s.q.ClearThrottle(ctx, db.ClearThrottleParams{Scope: "student", Key: num})
	csrf, exp, err := s.startSession(ctx, "student", st.ID, s.cfg.SessionTTLStudent)
	if err != nil {
		return nil, err
	}
	// Establish an offline allowance without resetting it on another login.
	_, _ = s.pool.Exec(ctx, "INSERT INTO study_clock(student_id,available_from) VALUES($1,$2) ON CONFLICT DO NOTHING", st.ID, s.now().Add(-20*time.Second))
	user, err := s.studentUser(ctx, st)
	if err != nil {
		return nil, err
	}
	return api.StudentLogin200JSONResponse{Body: api.SessionInfo{CsrfToken: csrf, ExpiresAt: exp, User: user}}, nil
}

func (s *Server) Logout(ctx context.Context, _ api.LogoutRequestObject) (api.LogoutResponseObject, error) {
	p, _ := principalFrom(ctx)
	if err := s.q.DeleteSession(ctx, p.SessionHash); err != nil {
		return nil, err
	}
	// A delayed response must never expire a subsequent login cookie.
	return api.Logout204Response{}, nil
}

func (s *Server) GetCurrentUser(ctx context.Context, _ api.GetCurrentUserRequestObject) (api.GetCurrentUserResponseObject, error) {
	p, _ := principalFrom(ctx)
	info := api.SessionInfo{CsrfToken: auth.CSRFToken(s.cfg.SigningKey, p.SessionHash), ExpiresAt: p.ExpiresAt}
	if p.Type == "teacher" {
		t, err := s.q.GetTeacherByID(ctx, p.ID)
		if err != nil {
			return nil, notFoundIfNoRows(err, "账号")
		}
		info.User = s.teacherUser(t)
	} else {
		st, err := s.q.GetActiveStudentByID(ctx, p.ID)
		if err != nil {
			return nil, errUnauthorized() // deleted student: session no longer valid
		}
		if info.User, err = s.studentUser(ctx, st); err != nil {
			return nil, err
		}
	}
	return api.GetCurrentUser200JSONResponse(info), nil
}

func (s *Server) teacherUser(t db.Teacher) api.CurrentUser {
	return api.CurrentUser{AutomaticDictation: new(s.grader != nil || s.reader != nil), Id: t.ID, UserType: api.UserTypeTeacher, DisplayName: t.DisplayName, Username: &t.Username}
}

func (s *Server) studentUser(ctx context.Context, st db.Student) (api.CurrentUser, error) {
	u := api.CurrentUser{
		Id: st.ID, UserType: api.UserTypeStudent, DisplayName: st.DisplayName,
		StudentNumber: &st.StudentNumber, TextbookId: &st.TextbookID,
	}
	if st.Companion != nil {
		c := api.CurrentUserCompanion(*st.Companion)
		u.Companion = &c
	}
	return u, nil
}
