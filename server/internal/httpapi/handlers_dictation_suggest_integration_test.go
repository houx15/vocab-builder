package httpapi_test

import (
	"strings"
	"testing"
)

// Configuration and consent checks through the real route. No model key is present
// while making a POST, even on developer machines configured for live work.
func TestDictationSuggestionGate(t *testing.T) {
	t.Setenv("DASHSCOPE_API_KEY", "")
	t.Setenv("DICTATION_READER_A", "qwen-test")
	e := setup(t)
	w := makeWorld(e)
	student := e.client()
	want(t, student.loginStudent(w.s1num, w.s1pw), 200, "login")
	want(t, student.post("/api/v1/me/attempts:batch", map[string]any{"attempts": []any{attempt(unitID+"-w001", "learn", "S1_view", true, 0, e.clock())}}), 200, "learn")
	assigned := w.t1.post(dicts, map[string]any{"studentIds": []string{w.s1id}, "title": "单元复习", "pace": "normal", "count": 1, "shuffle": false, "preview": false})
	want(t, assigned, 200, "assign")
	id := assigned.body["items"].([]any)[0].(map[string]any)["id"].(string)
	path := dicts + "/" + id
	url := path + "/suggest"
	consent := map[string]any{"anonymousConfirmed": true}
	want(t, w.t1.post(url, consent), 409, "not submitted")
	want(t, student.post(myDicts+"/"+id+"/submit", map[string]any{"photos": []string{dictationPhoto(t, 30)}}), 200, "submit")
	want(t, student.post(url, consent), 403, "teacher-only")
	want(t, w.t2.post(url, consent), 404, "other teacher")
	want(t, w.t1.do("POST", url, consent, false), 403, "CSRF")
	want(t, w.t1.post(url, map[string]any{"anonymousConfirmed": false}), 400, "opt-in required")
	want(t, w.t1.post(url, consent), 503, "no key")
	if w.t1.get(path).body["suggestionsEnabled"] != false {
		t.Fatal("enabled without key")
	}
	t.Setenv("DASHSCOPE_API_KEY", "placeholder-never-used")
	t.Setenv("DICTATION_TRANSFER_ALLOWED", "false")
	if w.t1.get(path).body["suggestionsEnabled"] != false {
		t.Fatal("legacy reader enabled without transfer permission")
	}
	t.Setenv("DICTATION_TRANSFER_ALLOWED", "true")
	detail := w.t1.get(path)
	if detail.body["suggestionsEnabled"] != true || detail.body["status"] != "submitted" || strings.Contains(string(detail.raw), "placeholder-never-used") {
		t.Fatal("unexpected teacher detail")
	}
	if _, ok := student.get(myDicts + "/" + id).body["suggestionsEnabled"]; ok {
		t.Fatal("exposed reader settings to a student")
	}
}
