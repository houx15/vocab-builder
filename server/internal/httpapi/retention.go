package httpapi

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/houx15/vocab-builder/server/internal/db"
)

// Unlink first. The delete trigger keeps a durable retry even after erasure.
func (s *Server) PurgeExpiredRecordings(ctx context.Context) (int, error) {
	n := 0
	if s.cfg.RecordingRetention > 0 {
		result, err := s.pool.Exec(ctx, "DELETE FROM recordings WHERE server_ts <= $1 OR client_ts <= $1", s.now().Add(-s.cfg.RecordingRetention))
		if err != nil {
			return 0, err
		}
		n = int(result.RowsAffected())
	}
	return n, s.drainRecordings(ctx, "")
}

func (s *Server) drainRecordings(ctx context.Context, prefix string) error {
	var first error
	after := ""
	for {
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		var key string
		err = tx.QueryRow(ctx, `SELECT storage_key FROM recording_cleanup WHERE starts_with(storage_key,$1)
 AND storage_key>$2 AND due_at<=$3 ORDER BY storage_key LIMIT 1 FOR UPDATE SKIP LOCKED`, prefix, after, s.now()).Scan(&key)
		if err != nil {
			tx.Rollback(ctx)
			if errors.Is(err, pgx.ErrNoRows) {
				return first
			}
			return err
		}
		after = key
		var linked bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM recordings WHERE storage_key=$1)", key).Scan(&linked)
		if err == nil && !linked {
			err = s.recordings.Delete(ctx, key)
		}
		if err == nil {
			_, err = tx.Exec(ctx, "DELETE FROM recording_cleanup WHERE storage_key=$1", key)
		}
		if err == nil {
			err = tx.Commit(ctx)
		} else {
			tx.Rollback(ctx)
		}
		if err != nil && first == nil {
			first = err
		}
	}
}

const dictationPhotoRetention = 90 * 24 * time.Hour

// deletePendingPhoto is safe to repeat: removing the durable queue entry
// commits only after the idempotent object-store delete succeeds.
func (s *Server) deletePendingPhoto(ctx context.Context, key string) (bool, error) {
	var deleted bool
	err := s.tx(ctx, func(q *db.Queries) error {
		n, err := q.ClaimDictationPhotoKeys(ctx, []string{key})
		if err != nil || n == 0 {
			return err
		}
		if err := s.photos.Delete(ctx, key); err != nil {
			return err
		}
		deleted = true
		return nil
	})
	return deleted && err == nil, err
}

func (s *Server) drainPhotoDeletes(ctx context.Context, prefix string) (int64, error) {
	args := db.PendingDictationPhotoDeletesParams{Prefix: prefix, Cutoff: s.now()}
	var n int64
	var firstErr error
	for {
		keys, err := s.q.PendingDictationPhotoDeletes(ctx, args)
		if err != nil || len(keys) == 0 {
			return n, errors.Join(firstErr, err)
		}
		for _, key := range keys {
			ok, err := s.deletePendingPhoto(ctx, key)
			if err != nil && firstErr == nil {
				firstErr = err
			}
			if ok {
				n++
			}
			args.AfterKey = key // avoid a failing key blocking the rest of the queue
		}
	}
}

// The database trigger enqueues deletes in the same transaction that
// unlinks photos. Grades and comments remain available after expiration.
func (s *Server) PurgeExpiredDictationPhotos(ctx context.Context) (int64, error) {
	if _, err := s.q.DeleteExpiredDictationPhotos(ctx, s.now().Add(-dictationPhotoRetention)); err != nil {
		return 0, err
	}
	return s.drainPhotoDeletes(ctx, "dictations/")
}

// RunRetention purges expired photos and recordings at startup and every day.
func (s *Server) RunRetention(ctx context.Context) {
	for {
		if n, err := s.PurgeExpiredDictationPhotos(ctx); err != nil {
			s.log.Error("dictation photo retention failed", "err", err)
		} else if n > 0 {
			s.log.Info("deleted expired dictation photos", "count", n)
		}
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
