// Package migrations embeds the goose SQL migrations so the server binary can
// apply them on start-up (AUTO_MIGRATE=true) without shipping extra files.
package migrations

import "embed"

// FS holds db/migrations/*.sql.
//
//go:embed migrations/*.sql
var FS embed.FS

// Dir is the directory inside FS that contains the migrations.
const Dir = "migrations"
