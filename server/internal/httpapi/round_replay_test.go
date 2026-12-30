package httpapi

import (
	"encoding/json"
	"github.com/houx15/vocab-builder/server/internal/api"
	"testing"
)

func TestHeardOverridesSilentAcrossDevices(t *testing.T) {
	for _, reverse := range []bool{true, false} {
		first, second := readingCursor{Key: "k", Total: 2, Read: []int{0, 1}, Silent: []int{0, 1}}, readingCursor{Key: "k", Total: 2, Read: []int{0}}
		if reverse {
			first, second = second, first
		}
		before, _ := json.Marshal(api.UnitPosition{"reading": first})
		raw, _, err := mergePosition(before, nil, &api.UnitProgressUpdate{Position: api.UnitPosition{"reading": second}})
		var after api.UnitPosition
		if err != nil || json.Unmarshal(raw, &after) != nil {
			t.Fatal(err)
		}
		got := cursor(after["reading"])
		if len(got.Silent) != 1 || got.Silent[0] != 1 {
			t.Fatalf("silent after real play: %v", got.Silent)
		}
	}
}

func TestAppendedDialogueAcrossVersions(t *testing.T) {
	older := map[string]any{"key": "36-1y6023f", "total": 36, "read": []int{0, 1, 2, 3, 4}, "voiced": []int{1, 2}}
	newer := map[string]any{"key": "46-y14pny", "total": 46, "read": []int{36}, "prefix": "36-1y6023f"}
	for _, reverse := range []bool{false, true} {
		a, b := older, newer
		if reverse {
			a, b = b, a
		}
		before, _ := json.Marshal(api.UnitPosition{"reading": a})
		raw, _, err := mergePosition(before, nil, &api.UnitProgressUpdate{Position: api.UnitPosition{"reading": b}})
		var after api.UnitPosition
		if err != nil || json.Unmarshal(raw, &after) != nil {
			t.Fatal(err)
		}
		got := cursor(after["reading"])
		if got.Total != 46 || len(got.Read) != 6 || len(got.Voiced) != 2 || got.Key != "46-y14pny" {
			t.Fatalf("reverse=%t: %+v", reverse, got)
		}
	}
}
