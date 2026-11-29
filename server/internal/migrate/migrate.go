// Package migrate applies the embedded goose migrations.
package migrate

import (
	"context"
	"io/fs"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	migrations "github.com/houx15/vocab-builder/server/db"
)

func provider(pool *pgxpool.Pool) (*goose.Provider, func(), error) {
	db := stdlib.OpenDBFromPool(pool)
	closeDB := func() { _ = db.Close() }
	sub, err := fs.Sub(migrations.FS, migrations.Dir)
	if err != nil {
		closeDB()
		return nil, nil, err
	}
	p, err := goose.NewProvider(goose.DialectPostgres, db, sub)
	if err != nil {
		closeDB()
		return nil, nil, err
	}
	return p, closeDB, nil
}

// Up applies all pending migrations.
func Up(ctx context.Context, pool *pgxpool.Pool) error {
	p, done, err := provider(pool)
	if err != nil {
		return err
	}
	defer done()
	_, err = p.Up(ctx)
	return err
}

// UpTo applies pending migrations up to and including version (tests of data migrations).
func UpTo(ctx context.Context, pool *pgxpool.Pool, version int64) error {
	p, done, err := provider(pool)
	if err != nil {
		return err
	}
	defer done()
	_, err = p.UpTo(ctx, version)
	return err
}

// DownTo rolls back migrations until version is the current one.
func DownTo(ctx context.Context, pool *pgxpool.Pool, version int64) error {
	p, done, err := provider(pool)
	if err != nil {
		return err
	}
	defer done()
	_, err = p.DownTo(ctx, version)
	return err
}
