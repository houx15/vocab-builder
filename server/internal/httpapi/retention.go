package httpapi

import (
	"context"
	"time"

	"github.com/houx15/vocab-builder/server/internal/db"
)

// PurgeExpiredRecordings deletes recordings older than RECORDING_RETENTION_DAYS: the file
// first, then the row, so a failure leaves the row for the next run (decisions.md #67).
// On OSS a bucket lifecycle rule deletes old files as well; deleting here keeps rows and
// files in step and covers the local backend. Returns how many were deleted.
func (s *Server) PurgeExpiredRecordings(ctx context.Context) (int, error) {
	if s.cfg.RecordingRetention <= 0 {
		return 0, nil
	}
	cutoff := s.now().Add(-s.cfg.RecordingRetention)
	n := 0
	for {
		rows, err := s.q.ListExpiredRecordings(ctx, db.ListExpiredRecordingsParams{ServerTs: cutoff, Limit: 500})
		if err != nil || len(rows) == 0 {
			return n, err
		}
		for _, r := range rows {
			if err := s.recordings.Delete(ctx, r.StorageKey); err != nil {
				return n, err
			}
			if err := s.q.DeleteRecording(ctx, r.ID); err != nil {
				return n, err
			}
			n++
		}
	}
}

// RunRetention purges expired recordings now and then every day until ctx ends.
func (s *Server) RunRetention(ctx context.Context) {
	for {
		if n, err := s.PurgeExpiredRecordings(ctx); err != nil {
			s.log.Error("recording retention failed", "err", err)
		} else if n > 0 {
			s.log.Info("deleted expired recordings", "count", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(24 * time.Hour):
		}
	}
}
