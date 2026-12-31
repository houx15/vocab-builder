package config

import (
	"slices"
	"testing"
	"time"
)

func env(m map[string]string) func(string) (string, bool) {
	return func(k string) (string, bool) { v, ok := m[k]; return v, ok }
}

var required = map[string]string{
	"DATABASE_URL": "postgres://localhost/vocab",
	"SIGNING_KEY":  "0123456789abcdef0123456789abcdef",
}

func TestDefaults(t *testing.T) {
	c, err := LoadFrom(env(required))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(c.ReviewGapsDays, []int{1, 2, 4, 7, 16, 30}) {
		t.Errorf("gaps = %v", c.ReviewGapsDays)
	}
	if c.LapsePolicy != LapseReset || c.DormantGraceDays != 1 || c.GroupSize != 5 || c.BlankRounds != 2 {
		t.Errorf("unexpected defaults: %+v", c)
	}
	if c.DailyReviewLimit() != 75 {
		t.Errorf("daily limit = %d, want 75", c.DailyReviewLimit())
	}
	if c.SessionTTLStudent != 30*24*time.Hour || c.SessionTTLTeacher != 7*24*time.Hour {
		t.Errorf("session TTLs = %v %v", c.SessionTTLStudent, c.SessionTTLTeacher)
	}
	if c.LoginLockout != 15*time.Minute || c.LoginMaxFailures != 10 || c.AttemptsBatchMax != 200 {
		t.Errorf("login/batch defaults wrong: %+v", c)
	}
	if !slices.Equal(c.RelearnStages, []string{"S2", "S3", "S5"}) || c.Location.String() != "America/New_York" {
		t.Errorf("relearn/tz = %v %v", c.RelearnStages, c.Location)
	}
}

func TestOverrides(t *testing.T) {
	m := map[string]string{
		"REVIEW_GAPS_DAYS":    "[1, 3, 9]",
		"RELEARN_STAGES":      `["S2","S5"]`,
		"LAPSE_POLICY":        "step_back",
		"SESSION_TTL_STUDENT": "14d",
		"SESSION_TTL_TEACHER": "48h",
	}
	for k, v := range required {
		m[k] = v
	}
	c, err := LoadFrom(env(m))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(c.ReviewGapsDays, []int{1, 3, 9}) || !slices.Equal(c.RelearnStages, []string{"S2", "S5"}) {
		t.Errorf("lists = %v %v", c.ReviewGapsDays, c.RelearnStages)
	}
	if c.LapsePolicy != LapseStepBack || c.SessionTTLStudent != 14*24*time.Hour || c.SessionTTLTeacher != 48*time.Hour {
		t.Errorf("overrides = %+v", c)
	}
}

func TestInvalid(t *testing.T) {
	if _, err := LoadFrom(env(map[string]string{"LAPSE_POLICY": "nope", "GROUP_SIZE": "x"})); err == nil {
		t.Fatal("expected error")
	}
}

func TestRecordingStorageLimit(t *testing.T) {
	for _, size := range []string{"", "2048", "0", "-3", "invalid"} {
		c, err := LoadFrom(func(k string) (string, bool) {
			if k == "RECORDING_MAX_BYTES" && size != "" {
				return size, true
			}
			return env(required)(k)
		})
		switch size {
		case "":
			if err != nil || c.RecordingMaxBytes != 4_000_000_000 {
				t.Fatal("default", err)
			}
		case "2048":
			if err != nil || c.RecordingMaxBytes != 2048 {
				t.Fatal("override", err)
			}
		default:
			if err == nil {
				t.Fatal("invalid capacity accepted", size)
			}
		}
	}
}
