package httpapi

import (
	"github.com/houx15/vocab-builder/server/internal/api"
	"strings"
	"testing"
)

func TestRoundMarksSurviveOtherDevices(t *testing.T) {
	prior := []byte(`{"reading":{"key":"a","total":4,"read":[0,1],"voiced":[1]}}`)
	got, _, err := mergePosition(prior, nil, &api.UnitProgressUpdate{Position: api.UnitPosition{"reading": readingCursor{Key: "a", Total: 4, Read: []int{1, 2}, Marked: []int{2}, Voiced: []int{1}}}})
	if err != nil || !strings.Contains(string(got), `"voiced":[1]`) || !strings.Contains(string(got), `"marked":[2]`) {
		t.Fatalf("%s %v", got, err)
	}
}
