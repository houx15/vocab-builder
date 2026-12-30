package httpapi

import (
	"encoding/json"
	"slices"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
)

type readingCursor struct {
	Prefix string `json:"prefix,omitempty"`
	Voiced []int  `json:"voiced,omitempty"`
	Marked []int  `json:"marked,omitempty"`
	Key    string `json:"key"`
	Total  int    `json:"total"`
	Read   []int  `json:"read"`
	Silent []int  `json:"silent,omitempty"`
}

func cursor(v any) readingCursor {
	var c readingCursor
	raw, _ := json.Marshal(v)
	if json.Unmarshal(raw, &c) != nil || c.Key == "" || c.Total <= 0 {
		return readingCursor{}
	}
	return c
}

func unionIndices(total int, a, b []int) []int {
	seen := map[int]bool{}
	out := []int{}
	for _, i := range append(a, b...) {
		if i >= 0 && i < total && !seen[i] {
			seen[i] = true
			out = append(out, i)
		}
	}
	return out
}

func completeReading(v any) bool {
	c := cursor(v)
	return c.Total > 0 && len(unionIndices(c.Total, c.Read, nil)) == c.Total
}

// Spelling and reading advance independently. Two devices can hear disjoint sentences.
func mergePosition(prior []byte, stamp *time.Time, body *api.UnitProgressUpdate) ([]byte, *time.Time, error) {
	var old api.UnitPosition
	_ = json.Unmarshal(prior, &old)
	if old == nil {
		old = api.UnitPosition{}
	}
	at := &body.ClientTs
	stale := stamp != nil && at.Before(*stamp)
	if stale {
		at = stamp
	}
	if v, ok := body.Position["reading"]; ok {
		cur, prev := cursor(v), cursor(old["reading"])
		// A prefix is the hash of the unchanged ordered sentence IDs, never
		// inferred from the count. Keep the longer edition in either arrival order.
		if cur.Key != "" && cur.Key == prev.Prefix && cur.Total < prev.Total {
			cur, prev = prev, cur
		}
		if cur.Key != "" && ((cur.Key == prev.Key && cur.Total == prev.Total) ||
			(prev.Key != "" && cur.Prefix == prev.Key && cur.Total > prev.Total)) {
			if cur.Prefix == "" {
				cur.Prefix = prev.Prefix
			}
			// A real play on either device supersedes a silent fallback.
			silent := unionIndices(cur.Total, prev.Silent, cur.Silent)
			cur.Silent = slices.DeleteFunc(silent, func(i int) bool {
				return slices.Contains(prev.Read, i) && !slices.Contains(prev.Silent, i) ||
					slices.Contains(cur.Read, i) && !slices.Contains(cur.Silent, i)
			})
			cur.Read = unionIndices(cur.Total, prev.Read, cur.Read)
			cur.Voiced = unionIndices(cur.Total, prev.Voiced, cur.Voiced)
			cur.Marked = unionIndices(cur.Total, prev.Marked, cur.Marked)
			old["reading"] = cur
		} else if !stale || prev.Key == "" {
			old["reading"] = v
		}
	}
	// A newer reading may have raised the row timestamp without moving the lesson.
	if raw, ok := old["updatedAt"].(string); ok {
		if stepAt, err := time.Parse(time.RFC3339Nano, raw); err == nil {
			stale = body.ClientTs.Before(stepAt)
		}
	}
	if !stale || old["stepIndex"] == nil {
		for k, v := range body.Position {
			if k != "reading" {
				old[k] = v
			}
		}
	}
	raw, err := json.Marshal(old)
	if len(raw) > 8192 {
		return nil, nil, errBadRequest("进度数据太大。")
	}
	return raw, at, err
}
