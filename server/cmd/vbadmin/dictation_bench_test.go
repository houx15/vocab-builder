package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/blob"
	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/dictationreader"
)

func TestCompare(t *testing.T) {
	keys := map[int]benchKey{}
	var truth []benchTruth
	for i, en := range []string{"sheap", "sheep", "sheep", "", "sheep", "sheep"} {
		keys[i+1] = benchKey{N: i + 1, Text: "sheep"}
		truth = append(truth, benchTruth{N: i + 1, EN: &en})
	}
	var m benchMetrics
	m.compare(1, keys, truth, []dictationreader.Line{
		{N: 1, EN: "sheep"}, {N: 2, EN: "sheap"}, {N: 3, EN: "sheep", Unclear: true}, {N: 4}, {N: 5, EN: "sheep"}, {N: 5, EN: "sheep"},
	})
	if m.Lines != 6 || m.LiteralMatches != 2 || m.FalseAccepts != 1 || m.FalseRejects != 1 || m.Reviewed != 3 {
		t.Fatal(m)
	}
}

func TestDictationOSS(t *testing.T) {
	// Optional smoke test. The only object touched is a newly generated random key.
	if os.Getenv("VB_TEST_DICTATION_OSS") != "1" {
		t.Skip("manual live check")
	}
	cfg, err := config.Load()
	if err != nil || cfg.StorageBackend != "oss" {
		t.Fatal("private OSS configuration required")
	}
	store := cfg.DictationStore()
	key := fmt.Sprintf("dictations/%s/%s/%s/1.jpg", uuid.New(), uuid.New(), uuid.New())
	var b bytes.Buffer
	if err := jpeg.Encode(&b, image.NewGray(image.Rect(0, 0, 64, 64)), nil); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	deleted := false
	defer func() {
		if deleted {
			return
		}
		cleanup, stop := context.WithTimeout(context.Background(), 10*time.Second)
		defer stop()
		if store.Delete(cleanup, key) != nil {
			t.Errorf("cleanup failed for synthetic object %s", key)
		}
	}()
	if store.Put(ctx, key, bytes.NewReader(b.Bytes()), int64(b.Len()), "image/jpeg") != nil {
		t.Fatal("OSS write failed")
	}
	data, err := store.Read(ctx, key)
	if err != nil || !bytes.Equal(data, b.Bytes()) {
		t.Fatal("OSS read-back failed")
	}
	if store.Delete(ctx, key) != nil {
		t.Fatal("OSS delete failed")
	}
	if _, err = store.Size(ctx, key); !errors.Is(err, blob.ErrNotFound) {
		t.Fatal("expected object to be gone")
	}
	deleted = true
	t.Log("private storage backend:", cfg.OSSRegion, "put, read, delete and verify passed")
}

func TestOfflineBench(t *testing.T) {
	t.Setenv("DASHSCOPE_API_KEY", "")
	root := t.TempDir()
	dir := filepath.Join(root, "sheet-1")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for name, s := range map[string]string{
		"key.json":    `[{"n":1,"text":"colour","variants":["color"]},{"n":2,"text":"ship"}]`,
		"truth.json":  `[{"n":1,"en":"color"},{"n":2,"en":"shipp"}]`,
		"reader.json": `[{"n":1,"en":"color","unclear":false},{"n":2,"en":"ship","unclear":false}]`,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(s), 0600); err != nil {
			t.Fatal(err)
		}
	}
	var out bytes.Buffer
	if err := dictationBench([]string{root}, &out); err != nil {
		t.Fatal(err)
	}
	var metrics benchMetrics
	if err := json.Unmarshal(out.Bytes(), &metrics); err != nil || metrics.Model != "offline" || metrics.Correct != 1 || metrics.FalseAccepts != 1 || metrics.LiteralMatches != 1 {
		t.Fatal(metrics, err)
	}
	if err := dictationBench([]string{"-live", root}, &out); err == nil {
		t.Fatal("live mode requires the server credential")
	}
}

func TestBenchmarkChecksActualDraftAgainstIndependentLabels(t *testing.T) {
	keys := map[int]benchKey{}
	var truth []benchTruth
	for i, en := range []string{"sheap", "sheep", "", "sheap", "sheep", "sheep", "sheap"} {
		keys[i+1] = benchKey{N: i + 1, Text: "sheep"}
		truth = append(truth, benchTruth{N: i + 1, EN: &en, Illegible: i == 3, CrossedOut: i == 4})
	}
	var m benchMetrics
	m.compare(2, keys, truth, []dictationreader.Line{
		{N: 1, EN: "sheep"}, {N: 2, EN: "sheap"}, {N: 3, EN: "sheep"},
		{N: 4, EN: "sheep"}, {N: 5, EN: "sheep", Unclear: true}, {N: 6, EN: "sheep"},
	})
	if m.Reviewed != 2 || m.Ambiguous != 2 || m.MissedReviews != 1 || m.UnflaggedAmbiguities[0] != "2/4" ||
		m.FalseAccepts != 1 || m.FalseRejects != 1 || m.BlankAccepted != 1 || m.Blank != 1 ||
		m.Incorrect != 2 || m.Correct != 2 || m.Scored != 4 || m.Agreements != 1 || len(m.VerdictDifferences) != 3 {
		t.Fatalf("%+v", m)
	}
}
