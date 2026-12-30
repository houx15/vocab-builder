package dictationreader

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	data := `[{"n":1,"en":"sheap","unclear":false},{"n":2,"en":"","unclear":false},{"n":3,"unclear":false},{"n":4,"en":"ship"}]`
	for _, raw := range []string{data, `{"lines":` + data + "}"} {
		got, err := ParseTranscript(raw)
		if err != nil || len(got) != 4 || got[0].EN != "sheap" || got[1].Unclear || !got[2].Unclear || !got[3].Unclear {
			t.Fatal(got, err)
		}
	}
	for _, raw := range []string{"", "{}", "null", `[{"n":51}]`, `[{"n":0}]`, `{"lines":null}`} {
		if _, err := ParseTranscript(raw); err == nil {
			t.Errorf("invalid response accepted: %s", raw)
		}
	}
}

type transport func(*http.Request) (*http.Response, error)

func (fn transport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestBlindRead(t *testing.T) {
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewGray(image.Rect(0, 0, 8, 8)), nil); err != nil {
		t.Fatal(err)
	}
	photo := append(b.Bytes(), []byte("private metadata")...)
	reader, err := New("qwen-test", "test-secret")
	if err != nil {
		t.Fatal(err)
	}
	canned := `{"choices":[{"finish_reason":"stop","message":{"content":"[{\"n\":1,\"en\":\"sheap\",\"unclear\":false}]"}}],"usage":{"prompt_tokens":10,"completion_tokens":20}}`
	status := 200
	reader.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		if r.URL.String() != endpoint || r.Header.Get("Authorization") != "Bearer test-secret" || !bytes.Contains(body, []byte("data:image/jpeg;base64,")) || bytes.Contains(body, []byte("sheep")) || bytes.Contains(body, []byte("test-secret")) {
			t.Error("unexpected model request")
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(canned))}, nil
	})
	got, usage, err := reader.Read(context.Background(), photo)
	if err != nil || len(got) != 1 || got[0].EN != "sheap" || usage.Input != 10 || usage.Output != 20 {
		t.Fatal(err, got, usage)
	}
	canned = strings.Replace(canned, "stop", "length", 1)
	if _, _, err = reader.Read(context.Background(), photo); err == nil {
		t.Error("truncated response accepted")
	}
	status = 403
	canned = "test-secret"
	if _, _, err = reader.Read(context.Background(), photo); err == nil || strings.Contains(err.Error(), canned) {
		t.Error("provider error not sanitized")
	}
}

func TestFencedTranscriptWithOptionalPositions(t *testing.T) {
	lines, err := ParseTranscript("```json\n" + `{"lines":[{"n":1,"en":"sample","unclear":false,"box":[2,5,120,30]},{"n":2,"en":"two","box":"missing"}]}` + "\n```")
	if err != nil || len(lines) != 2 || len(lines[0].Box) != 4 || lines[1].Box != nil {
		t.Fatal(lines, err)
	}
}

func TestFieldOrder(t *testing.T) {
	for _, raw := range []string{
		`[{"n":1,"en":"sample","zh":"样本","pos":"n.","unclear":false}]`,
		`[{"n":1,"en":"sample","pos":"n.","zh":"样本","unclear":false}]`,
		`[{"n":1,"en":"sample","pos":"样本","zh":"n.","unclear":false}]`,
	} {
		lines, err := ParseTranscript(raw)
		if err != nil || len(lines) != 1 || lines[0].POS != "n." || lines[0].ZH != "样本" || lines[0].Unclear {
			t.Fatalf("misplaced field: %+v %v", lines, err)
		}
	}
}
