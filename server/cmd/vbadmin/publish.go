package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync/atomic"

	"golang.org/x/sync/errgroup"

	"github.com/houx15/vocab-builder/server/internal/blob"
	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/content"
)

// publishContent uploads a built content directory (pipeline output) to the content storage
// (decisions.md #67):
//  1. the directory is loaded as a catalog first, so a broken pack is never published;
//  2. content-hashed files that already exist are skipped (they never change);
//  3. files without a hash (the textbook index.json files) go last, so students never see
//     an index that points at files not uploaded yet.
//
// Old files are kept: they are the content backup and serve devices still on an old index.
//
// With a second argument, the keys of the uploaded files are written there (one per line), so
// the deploy can ask the CDN to prefetch them before children ask for them (cdn_warm.py).
func publishContent(args []string) error {
	if len(args) != 1 && len(args) != 2 {
		return errors.New("usage: vbadmin publish-content <content-dir> [uploaded-keys-file]")
	}
	dir := args[0]
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	local := &blob.Local{Root: dir}
	cat, err := content.Load(ctx, local)
	if err != nil {
		return fmt.Errorf("content check failed, nothing published: %w", err)
	}
	if len(cat.TextbookIDs()) == 0 {
		return fmt.Errorf("%s holds no textbook (no <textbook>/index.json)", dir)
	}
	return uploadContent(ctx, cfg, args, nil, cat.TextbookIDs())
}

func publishPreview(args []string) error {
	if len(args) != 1 && len(args) != 2 {
		return errors.New("usage: vbadmin publish-preview <preview-dir> [uploaded-keys-file]")
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if cfg.StorageBackend != "oss" {
		return errors.New("publishing textbook previews requires the OSS backend")
	}
	ctx := context.Background()
	target, _ := cfg.Stores()
	catalog, err := content.Load(ctx, target)
	if err != nil {
		return err
	}
	books := map[string]bool{}
	err = uploadContent(ctx, cfg, args, func(key string) error {
		textbookID, tail, _ := strings.Cut(key, "/")
		bookID, file, _ := strings.Cut(strings.TrimPrefix(tail, "preview/"), "/")
		tb, exists := catalog.Textbook(textbookID)
		if !strings.HasPrefix(tail, "preview/") || file == "" || !exists || !tb.HasBook(bookID) {
			return fmt.Errorf("invalid textbook preview path %q", key)
		}
		if blob.Immutable(file) {
			return nil
		}
		if file != "index.json" {
			return fmt.Errorf("expected an immutable preview asset, got %q", key)
		}
		data, err := os.ReadFile(filepath.Join(args[0], filepath.FromSlash(key)))
		if err != nil {
			return err
		}
		var index struct {
			SchemaVersion int    `json:"schemaVersion"`
			Manifest      string `json:"manifest"`
		}
		if err := json.Unmarshal(data, &index); err != nil {
			return err
		}
		if name := index.Manifest; index.SchemaVersion != 1 || path.Base(name) != name ||
			!strings.HasPrefix(name, "reader.") || !strings.HasSuffix(name, ".json") || !blob.Immutable(name) {
			return fmt.Errorf("invalid preview index %q", key)
		}
		manifest, err := os.Stat(filepath.Join(args[0], filepath.FromSlash(path.Join(path.Dir(key), index.Manifest))))
		if err != nil || !manifest.Mode().IsRegular() {
			return fmt.Errorf("missing manifest for %q", key)
		}
		books[bookID] = true
		return nil
	}, []string{"textbook preview"})
	if err == nil {
		fmt.Printf("%d textbook preview indexes published\n", len(books))
	}
	return err
}

func uploadContent(ctx context.Context, cfg *config.Config, args []string, validate func(string) error, names []string) error {
	dir := args[0]
	var hashed, rest []string
	err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".part") {
			return nil
		}
		rel, _ := filepath.Rel(dir, p)
		key := filepath.ToSlash(rel)
		if validate != nil {
			if !d.Type().IsRegular() {
				return fmt.Errorf("expected a regular file at %q", key)
			}
			if err := validate(key); err != nil {
				return err
			}
		}
		if blob.Immutable(key) {
			hashed = append(hashed, key)
		} else {
			rest = append(rest, key)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if validate != nil && len(rest) == 0 {
		return errors.New("no preview indexes to publish")
	}
	sort.Strings(hashed)
	sort.Strings(rest)
	target, _ := cfg.Stores()
	uploaded, skipped := 0, 0
	var uploadedKeys []string
	put := func(ctx context.Context, key string) error {
		f, err := os.Open(filepath.Join(dir, filepath.FromSlash(key)))
		if err != nil {
			return err
		}
		defer f.Close()
		fi, err := f.Stat()
		if err != nil {
			return err
		}
		if err := target.Put(ctx, key, f, fi.Size(), blob.ContentType(key)); err != nil {
			return fmt.Errorf("upload %s: %w", key, err)
		}
		return nil
	}
	workers := 1
	if validate != nil {
		workers = 24
	} else if cfg.StorageBackend == "oss" {
		// Check independent immutable objects in parallel. The index still goes last.
		workers = 12
	}
	group, uploadCtx := errgroup.WithContext(ctx)
	group.SetLimit(workers)
	var ready atomic.Int64
	written := make([]bool, len(hashed))
	for i, key := range hashed {
		group.Go(func() error {
			if err := uploadCtx.Err(); err != nil {
				return err
			}
			if _, err := target.Size(uploadCtx, key); errors.Is(err, blob.ErrNotFound) {
				if err := put(uploadCtx, key); err != nil {
					return err
				}
				written[i] = true
			} else if err != nil {
				return fmt.Errorf("check %s: %w", key, err)
			}
			if done := ready.Add(1); workers > 1 && done%500 == 0 {
				fmt.Fprintf(os.Stderr, "assets ready: %d/%d\n", done, len(hashed))
			}
			return nil
		})
	}
	if err := group.Wait(); err != nil {
		return err
	}
	for i, key := range hashed {
		if written[i] {
			uploaded++
			uploadedKeys = append(uploadedKeys, key)
		} else {
			skipped++
		}
	}
	for _, key := range rest {
		if err := put(ctx, key); err != nil {
			return err
		}
		uploaded++
		uploadedKeys = append(uploadedKeys, key)
	}
	if len(args) == 2 {
		list := strings.Join(uploadedKeys, "\n")
		if list != "" {
			list += "\n"
		}
		if err := os.WriteFile(args[1], []byte(list), 0o644); err != nil {
			return err
		}
	}
	fmt.Printf("published %v: %d files uploaded, %d unchanged (backend %s)\n", names, uploaded, skipped, cfg.StorageBackend)
	if validate == nil {
		fmt.Println("now reload the API: systemctl --user kill -s HUP vocab-api")
	}
	return nil
}
