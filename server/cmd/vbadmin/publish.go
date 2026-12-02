package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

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
	var hashed, rest []string
	err = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".part") {
			return nil
		}
		rel, _ := filepath.Rel(dir, p)
		key := filepath.ToSlash(rel)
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
	sort.Strings(hashed)
	sort.Strings(rest)
	target, _ := cfg.Stores()
	uploaded, skipped := 0, 0
	var uploadedKeys []string
	put := func(key string) error {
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
		uploaded++
		uploadedKeys = append(uploadedKeys, key)
		return nil
	}
	for _, key := range hashed {
		if _, err := target.Size(ctx, key); err == nil {
			skipped++
			continue
		} else if !errors.Is(err, blob.ErrNotFound) {
			return fmt.Errorf("check %s: %w", key, err)
		}
		if err := put(key); err != nil {
			return err
		}
	}
	for _, key := range rest {
		if err := put(key); err != nil {
			return err
		}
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
	fmt.Printf("published %v: %d files uploaded, %d unchanged (backend %s)\n", cat.TextbookIDs(), uploaded, skipped, cfg.StorageBackend)
	fmt.Println("now reload the API: systemctl --user kill -s HUP vocab-api")
	return nil
}
