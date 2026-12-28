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
