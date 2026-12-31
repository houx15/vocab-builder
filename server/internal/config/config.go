// Package config loads all server-side parameters (SPEC section 14 plus
// infrastructure settings) from environment variables, applying the spec
// defaults. Nothing in the server may hard-code these values.
package config

import (
	"errors"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

// LapsePolicy controls what happens to the review stage after a failed review
// has been relearned (SPEC 7.2).
type LapsePolicy string

const (
	LapseReset    LapsePolicy = "reset"
	LapseStepBack LapsePolicy = "step_back"
)

// ValidStages are the learning stages that may appear in RELEARN_STAGES.
var ValidStages = []string{"S1", "S2", "S3", "S4", "S5", "S6"}

// Config holds every runtime parameter of the API server.
type Config struct {
	// ---- infrastructure
	DatabaseURL   string // DATABASE_URL (required)
	ListenAddr    string // LISTEN_ADDR
	ContentDir    string // CONTENT_DIR: content packs and assets (local backend)
	StorageDir    string // STORAGE_DIR: private storage for recordings (local backend)
	// STORAGE_BACKEND: "local" (CONTENT_DIR / STORAGE_DIR on disk; development and e2e) or
	// "oss" (Aliyun OSS buckets, decisions.md #67).
	StorageBackend      string
	OSSRegion           string // OSS_REGION, e.g. us-west-1
	OSSEndpoint         string // OSS_ENDPOINT (optional; derived from the region)
	OSSAccessKeyID      string // OSS_ACCESS_KEY_ID
	OSSAccessKeySecret  string // OSS_ACCESS_KEY_SECRET
	OSSContentBucket    string // OSS_CONTENT_BUCKET
	OSSRecordingsBucket string // OSS_RECORDINGS_BUCKET
	// OSS_BUCKET: one bucket for both, content under content/ and recordings under recordings/
	// (used when OSS_CONTENT_BUCKET / OSS_RECORDINGS_BUCKET are not set).
	OSSBucket string
	// OSS_CDN_DOMAIN + OSS_CDN_AUTH_KEY: content downloads go through this CDN domain with
	// URL authentication type A (the CDN's origin is the private bucket). Without the auth key
	// the CDN is not used. OSS_CDN_AUTH_TTL must match the CDN console's auth validity.
	OSSCDNDomain  string
	OSSCDNAuthKey string
	OSSCDNAuthTTL time.Duration
	ContentURLTTL       time.Duration // CONTENT_URL_TTL: signed content URLs (OSS backend)
	RecordingMaxBytes   int64         // RECORDING_MAX_BYTES: total storage including pending uploads
	RecordingRetention  time.Duration // RECORDING_RETENTION_DAYS: recordings are deleted after this
	WebDir        string // WEB_DIR: built web app (web/dist) to serve at /; empty = API only
	SigningKey    []byte // SIGNING_KEY (required, >= 32 bytes): signed URLs, credential batch encryption
	CookieSecure  bool   // COOKIE_SECURE: set Secure on cookies (disable only for local http dev)
	LogLevel      string // LOG_LEVEL: debug | info | warn | error
	AutoMigrate   bool   // AUTO_MIGRATE: apply embedded goose migrations on start-up
	SignedURLTTL  time.Duration
	ShutdownGrace time.Duration

	// ---- learning flow (sent to the front end in /me/home learningConfig)
	GroupSize                int     // GROUP_SIZE
	BlankRounds              int     // BLANK_ROUNDS
	PersonalBlankThreshold   float64 // PERSONAL_BLANK_THRESHOLD
	PersonalBlankMinAttempts int     // PERSONAL_BLANK_MIN_ATTEMPTS
	PersonalStatsWindowDays  int     // PERSONAL_STATS_WINDOW_DAYS: look-back window for error stats
	AssembleExtraBlocks      int     // ASSEMBLE_EXTRA_BLOCKS
	AttemptsFlushCount       int     // ATTEMPTS_FLUSH_COUNT

	// ---- review & mastery (SPEC 6, 7)
	ReviewGapsDays              []int       // REVIEW_GAPS_DAYS
	LapsePolicy                 LapsePolicy // LAPSE_POLICY
	DormantGraceDays            int         // DORMANT_GRACE_DAYS
	DailyReviewMinutes          int         // DAILY_REVIEW_MINUTES
	AvgSecondsPerReviewQuestion int         // AVG_SECONDS_PER_REVIEW_QUESTION
	RelearnStages               []string    // RELEARN_STAGES
	AppTimezone                 string      // APP_TIMEZONE
	Location                    *time.Location

	// ---- security (SPEC 10.9)
	SessionTTLStudent        time.Duration // SESSION_TTL_STUDENT
	SessionTTLTeacher        time.Duration // SESSION_TTL_TEACHER
	LoginMaxFailures         int           // LOGIN_MAX_FAILURES
	LoginLockout             time.Duration // LOGIN_LOCKOUT_MINUTES
	AttemptsBatchMax         int           // ATTEMPTS_BATCH_MAX
	CredentialBatchTTL       time.Duration // CREDENTIAL_BATCH_TTL_MINUTES
	CSVImportMaxRows         int           // CSV_IMPORT_MAX_ROWS
	CSVImportMaxBytes        int           // CSV_IMPORT_MAX_BYTES
	TeacherPasswordMinLength int           // TEACHER_PASSWORD_MIN_LENGTH
}

// DailyReviewLimit is the max number of review questions per day (SPEC 7.3).
func (c *Config) DailyReviewLimit() int {
	if c.AvgSecondsPerReviewQuestion <= 0 {
		return 0
	}
	return c.DailyReviewMinutes * 60 / c.AvgSecondsPerReviewQuestion
}

// Load reads configuration from the process environment.
func Load() (*Config, error) { return LoadFrom(os.LookupEnv) }

// LoadFrom reads configuration using the given lookup function (for tests).
func LoadFrom(lookup func(string) (string, bool)) (*Config, error) {
	p := parser{lookup: lookup}
	c := &Config{
		DatabaseURL:   p.str("DATABASE_URL", ""),
		ListenAddr:    p.str("LISTEN_ADDR", ":8080"),
		ContentDir:    p.str("CONTENT_DIR", "./content"),
		StorageDir:    p.str("STORAGE_DIR", "./storage"),

		StorageBackend:      p.str("STORAGE_BACKEND", ""),
		OSSRegion:           p.str("OSS_REGION", ""),
		OSSEndpoint:         p.str("OSS_ENDPOINT", ""),
		OSSAccessKeyID:      p.str("OSS_ACCESS_KEY_ID", ""),
		OSSAccessKeySecret:  p.str("OSS_ACCESS_KEY_SECRET", ""),
		OSSContentBucket:    p.str("OSS_CONTENT_BUCKET", ""),
		OSSRecordingsBucket: p.str("OSS_RECORDINGS_BUCKET", ""),
		OSSBucket:           p.str("OSS_BUCKET", ""),
		OSSCDNDomain:        p.str("OSS_CDN_DOMAIN", ""),
		OSSCDNAuthKey:       p.str("OSS_CDN_AUTH_KEY", ""),
		OSSCDNAuthTTL:       p.duration("OSS_CDN_AUTH_TTL", 30*time.Minute),
		ContentURLTTL:       p.duration("CONTENT_URL_TTL", time.Hour),
		RecordingMaxBytes:   int64(p.integer("RECORDING_MAX_BYTES", 4_000_000_000)),
		RecordingRetention:  p.days("RECORDING_RETENTION_DAYS", 90),
		WebDir:        p.str("WEB_DIR", ""),
		SigningKey:    []byte(p.str("SIGNING_KEY", "")),
		CookieSecure:  p.boolean("COOKIE_SECURE", true),
		LogLevel:      p.str("LOG_LEVEL", "info"),
		AutoMigrate:   p.boolean("AUTO_MIGRATE", false),
		SignedURLTTL:  p.duration("SIGNED_URL_TTL", 15*time.Minute),
		ShutdownGrace: p.duration("SHUTDOWN_GRACE", 15*time.Second),

		GroupSize:                p.integer("GROUP_SIZE", 5),
		BlankRounds:              p.integer("BLANK_ROUNDS", 2),
		PersonalBlankThreshold:   p.float("PERSONAL_BLANK_THRESHOLD", 0.3),
		PersonalBlankMinAttempts: p.integer("PERSONAL_BLANK_MIN_ATTEMPTS", 5),
		PersonalStatsWindowDays:  p.integer("PERSONAL_STATS_WINDOW_DAYS", 30),
		AssembleExtraBlocks:      p.integer("ASSEMBLE_EXTRA_BLOCKS", 1),
		AttemptsFlushCount:       p.integer("ATTEMPTS_FLUSH_COUNT", 20),

		ReviewGapsDays:              p.intList("REVIEW_GAPS_DAYS", []int{1, 2, 4, 7, 16, 30}),
		LapsePolicy:                 LapsePolicy(p.str("LAPSE_POLICY", string(LapseReset))),
		DormantGraceDays:            p.integer("DORMANT_GRACE_DAYS", 1),
		DailyReviewMinutes:          p.integer("DAILY_REVIEW_MINUTES", 5),
		AvgSecondsPerReviewQuestion: p.integer("AVG_SECONDS_PER_REVIEW_QUESTION", 4),
		RelearnStages:               p.strList("RELEARN_STAGES", []string{"S2", "S3", "S5"}),
		AppTimezone:                 p.str("APP_TIMEZONE", "America/New_York"),

		SessionTTLStudent:        p.days("SESSION_TTL_STUDENT", 30),
		SessionTTLTeacher:        p.days("SESSION_TTL_TEACHER", 7),
		LoginMaxFailures:         p.integer("LOGIN_MAX_FAILURES", 10),
		LoginLockout:             time.Duration(p.integer("LOGIN_LOCKOUT_MINUTES", 15)) * time.Minute,
		AttemptsBatchMax:         p.integer("ATTEMPTS_BATCH_MAX", 200),
		CredentialBatchTTL:       time.Duration(p.integer("CREDENTIAL_BATCH_TTL_MINUTES", 60)) * time.Minute,
		CSVImportMaxRows:         p.integer("CSV_IMPORT_MAX_ROWS", 500),
		CSVImportMaxBytes:        p.integer("CSV_IMPORT_MAX_BYTES", 256*1024),
		TeacherPasswordMinLength: p.integer("TEACHER_PASSWORD_MIN_LENGTH", 10),
	}
	if err := errors.Join(p.errs...); err != nil {
		return nil, err
	}
	if err := c.validate(); err != nil {
		return nil, err
	}
	return c, nil
}

func (c *Config) validate() error {
	var errs []error
	bad := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	if c.DatabaseURL == "" {
		bad("DATABASE_URL is required")
	}
	if len(c.SigningKey) < 32 {
		bad("SIGNING_KEY is required and must be at least 32 bytes")
	}
	if c.RecordingMaxBytes <= 0 {
		bad("RECORDING_MAX_BYTES must be positive")
	}
	c.normalizeOSS()
	switch c.StorageBackend {
	case "local":
	case "oss":
		for name, v := range map[string]string{"OSS_REGION (or OSS_ENDPOINT)": c.OSSRegion, "OSS_ACCESS_KEY_ID": c.OSSAccessKeyID, "OSS_ACCESS_KEY_SECRET": c.OSSAccessKeySecret, "OSS_BUCKET (or OSS_CONTENT_BUCKET)": c.OSSContentBucket, "OSS_BUCKET (or OSS_RECORDINGS_BUCKET)": c.OSSRecordingsBucket} {
			if v == "" {
				bad("%s is required when STORAGE_BACKEND=oss", name)
			}
		}
	default:
		bad("STORAGE_BACKEND must be local or oss, got %q", c.StorageBackend)
	}
	loc, err := time.LoadLocation(c.AppTimezone)
	if err != nil {
		bad("APP_TIMEZONE %q: %v", c.AppTimezone, err)
	}
	c.Location = loc

	if len(c.ReviewGapsDays) == 0 {
		bad("REVIEW_GAPS_DAYS must not be empty")
	}
	for _, g := range c.ReviewGapsDays {
		if g <= 0 {
			bad("REVIEW_GAPS_DAYS values must be positive, got %d", g)
		}
	}
	if c.LapsePolicy != LapseReset && c.LapsePolicy != LapseStepBack {
		bad("LAPSE_POLICY must be %q or %q, got %q", LapseReset, LapseStepBack, c.LapsePolicy)
	}
	if len(c.RelearnStages) == 0 {
		bad("RELEARN_STAGES must not be empty")
	}
	for _, s := range c.RelearnStages {
		if !slices.Contains(ValidStages, s) {
			bad("RELEARN_STAGES: unknown stage %q", s)
		}
	}
	if c.PersonalBlankThreshold < 0 || c.PersonalBlankThreshold > 1 {
		bad("PERSONAL_BLANK_THRESHOLD must be within [0,1]")
	}
	for name, v := range map[string]int{
		"GROUP_SIZE":                      c.GroupSize,
		"BLANK_ROUNDS":                    c.BlankRounds,
		"PERSONAL_BLANK_MIN_ATTEMPTS":     c.PersonalBlankMinAttempts,
		"PERSONAL_STATS_WINDOW_DAYS":      c.PersonalStatsWindowDays,
		"ATTEMPTS_FLUSH_COUNT":            c.AttemptsFlushCount,
		"DAILY_REVIEW_MINUTES":            c.DailyReviewMinutes,
		"AVG_SECONDS_PER_REVIEW_QUESTION": c.AvgSecondsPerReviewQuestion,
		"LOGIN_MAX_FAILURES":              c.LoginMaxFailures,
		"ATTEMPTS_BATCH_MAX":              c.AttemptsBatchMax,
		"CSV_IMPORT_MAX_ROWS":             c.CSVImportMaxRows,
		"CSV_IMPORT_MAX_BYTES":            c.CSVImportMaxBytes,
		"TEACHER_PASSWORD_MIN_LENGTH":     c.TeacherPasswordMinLength,
	} {
		if v <= 0 {
			bad("%s must be positive, got %d", name, v)
		}
	}
	if c.AssembleExtraBlocks < 0 || c.DormantGraceDays < 0 {
		bad("ASSEMBLE_EXTRA_BLOCKS and DORMANT_GRACE_DAYS must not be negative")
	}
	if c.AttemptsFlushCount > c.AttemptsBatchMax {
		bad("ATTEMPTS_FLUSH_COUNT (%d) must not exceed ATTEMPTS_BATCH_MAX (%d)", c.AttemptsFlushCount, c.AttemptsBatchMax)
	}
	for name, d := range map[string]time.Duration{
		"SESSION_TTL_STUDENT":          c.SessionTTLStudent,
		"SESSION_TTL_TEACHER":          c.SessionTTLTeacher,
		"LOGIN_LOCKOUT_MINUTES":        c.LoginLockout,
		"CREDENTIAL_BATCH_TTL_MINUTES": c.CredentialBatchTTL,
		"SIGNED_URL_TTL":               c.SignedURLTTL,
	} {
		if d <= 0 {
			bad("%s must be positive", name)
		}
	}
	switch c.LogLevel {
	case "debug", "info", "warn", "error":
	default:
		bad("LOG_LEVEL must be debug|info|warn|error, got %q", c.LogLevel)
	}
	return errors.Join(errs...)
}

// parser collects errors so all bad variables are reported at once.
type parser struct {
	lookup func(string) (string, bool)
	errs   []error
}

func (p *parser) raw(key string) (string, bool) {
	v, ok := p.lookup(key)
	v = strings.TrimSpace(v)
	return v, ok && v != ""
}

func (p *parser) fail(key, v string, err error) {
	p.errs = append(p.errs, fmt.Errorf("%s=%q: %w", key, v, err))
}

func (p *parser) str(key, def string) string {
	if v, ok := p.raw(key); ok {
		return v
	}
	return def
}

func (p *parser) integer(key string, def int) int {
	v, ok := p.raw(key)
	if !ok {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		p.fail(key, v, err)
		return def
	}
	return n
}

func (p *parser) float(key string, def float64) float64 {
	v, ok := p.raw(key)
	if !ok {
		return def
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil {
		p.fail(key, v, err)
		return def
	}
	return f
}

func (p *parser) boolean(key string, def bool) bool {
	v, ok := p.raw(key)
	if !ok {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		p.fail(key, v, err)
		return def
	}
	return b
}

// duration parses a Go duration such as "15m".
func (p *parser) duration(key string, def time.Duration) time.Duration {
	return p.durationWith(key, def, time.ParseDuration)
}

func (p *parser) durationWith(key string, def time.Duration, parse func(string) (time.Duration, error)) time.Duration {
	v, ok := p.raw(key)
	if !ok {
		return def
	}
	d, err := parse(v)
	if err != nil {
		p.fail(key, v, err)
		return def
	}
	return d
}

// days parses a duration whose bare-number form means days (e.g. "30"),
// also accepting "30d" or a Go duration such as "720h".
func (p *parser) days(key string, defDays int) time.Duration {
	return p.durationWith(key, time.Duration(defDays)*24*time.Hour, parseDays)
}

// splitList accepts "1,2,4", "[1, 2, 4]" or `["S2","S3"]`.
func splitList(v string) []string {
	v = strings.TrimSpace(v)
	v = strings.TrimPrefix(v, "[")
	v = strings.TrimSuffix(v, "]")
	var out []string
	for _, part := range strings.Split(v, ",") {
		part = strings.Trim(strings.TrimSpace(part), `"'`)
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}

func (p *parser) intList(key string, def []int) []int {
	v, ok := p.raw(key)
	if !ok {
		return slices.Clone(def)
	}
	var out []int
	for _, s := range splitList(v) {
		n, err := strconv.Atoi(s)
		if err != nil {
			p.fail(key, v, err)
			return slices.Clone(def)
		}
		out = append(out, n)
	}
	return out
}

func (p *parser) strList(key string, def []string) []string {
	v, ok := p.raw(key)
	if !ok {
		return slices.Clone(def)
	}
	return splitList(v)
}

// parseDays accepts a bare integer (days), "<n>d", or a Go duration.
func parseDays(v string) (time.Duration, error) {
	if n, err := strconv.Atoi(v); err == nil {
		return time.Duration(n) * 24 * time.Hour, nil
	}
	if strings.HasSuffix(v, "d") {
		n, err := strconv.Atoi(strings.TrimSuffix(v, "d"))
		if err != nil {
			return 0, err
		}
		return time.Duration(n) * 24 * time.Hour, nil
	}
	return time.ParseDuration(v)
}
