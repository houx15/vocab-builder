package mastery

import (
	"fmt"
	"slices"
	"time"

	"github.com/houx15/vocab-builder/server/internal/config"
)

// ParamsFrom builds scheduling parameters from the server configuration.
// (config must never import mastery.)
func ParamsFrom(cfg config.Config) (Params, error) {
	if len(cfg.ReviewGapsDays) == 0 {
		return Params{}, fmt.Errorf("mastery: REVIEW_GAPS_DAYS must not be empty")
	}
	for _, g := range cfg.ReviewGapsDays {
		if g <= 0 {
			return Params{}, fmt.Errorf("mastery: REVIEW_GAPS_DAYS values must be positive, got %d", g)
		}
	}
	policy := string(cfg.LapsePolicy)
	if policy != LapseReset && policy != LapseStepBack {
		return Params{}, fmt.Errorf("mastery: LAPSE_POLICY must be %q or %q, got %q", LapseReset, LapseStepBack, policy)
	}
	if cfg.DormantGraceDays < 0 {
		return Params{}, fmt.Errorf("mastery: DORMANT_GRACE_DAYS must not be negative")
	}
	loc, err := time.LoadLocation(cfg.AppTimezone)
	if err != nil {
		return Params{}, fmt.Errorf("mastery: APP_TIMEZONE %q: %w", cfg.AppTimezone, err)
	}
	return Params{
		ReviewGapsDays: slices.Clone(cfg.ReviewGapsDays),
		LapsePolicy:    policy,
		DormantGrace:   time.Duration(cfg.DormantGraceDays) * 24 * time.Hour,
		DailyCap:       DailyCapFrom(cfg.DailyReviewMinutes, cfg.AvgSecondsPerReviewQuestion),
		Location:       loc,
	}, nil
}
