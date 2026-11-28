# Vocab Builder — Go API server

Module: `github.com/houx15/vocab-builder/server`. The API contract is `../api/openapi.yaml`
(single source of truth); the DB schema is `db/migrations/` (goose). All code generators are
pinned as Go tools in `go.mod`, so nothing needs to be installed globally.

## Layout

| Path | What |
|---|---|
| `cmd/server` | HTTP server (slog JSON logs, `/healthz`, chi RequestID-compatible + Recoverer middleware on `net/http` ServeMux) |
| `cmd/vbadmin` | Operator CLI (`create-teacher`, TODO body) |
| `internal/api` | **Generated** from `openapi.yaml` (std `net/http` strict server + models + embedded spec) |
| `internal/httpapi` | Wiring of the strict server, common error rendering, 501 stub (`Unimplemented`) |
| `internal/config` | All SPEC §14 server parameters from env vars (see `.env.example`) |
| `internal/db` | **Generated** by sqlc (pgx/v5) from `db/queries/*.sql` |
| `db/migrations` | goose SQL migrations (also embedded in the binary; `AUTO_MIGRATE=true` applies them on start) |

## Code generation (run from `server/`)

```sh
# OpenAPI -> internal/api/api.gen.go
(cd internal/api && go tool oapi-codegen -config oapi-codegen.yaml ../../../api/openapi.yaml)
#   equivalent: go generate ./internal/api

# SQL -> internal/db/*.go
go tool sqlc generate
```

Suggested Makefile target (from repo root):

```make
generate-server:
	cd server/internal/api && go tool oapi-codegen -config oapi-codegen.yaml ../../../api/openapi.yaml
	cd server && go tool sqlc generate
```

CI check: run both generators, then `git diff --exit-code server/internal/api server/internal/db`.

## Migrations

```sh
go tool goose -dir db/migrations postgres "$DATABASE_URL" up      # or: status / down
go tool goose -dir db/migrations create <name> sql                # new migration
```

## Build / run / test

```sh
go build ./... && go vet ./... && go test ./...
set -a; . ./.env.example; set +a; go run ./cmd/server   # needs DATABASE_URL + SIGNING_KEY
docker build -t vocab-builder-server .                  # build context = server/
```
