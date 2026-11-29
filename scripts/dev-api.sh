#!/usr/bin/env bash
# Run the Go API locally for front-end development (Vite proxies /api, /content, /blob to :8080).
# Uses a local Postgres database "vocab_dev" (created if missing) and seeds a demo teacher:
#   username: teacher   password: teacher-pass-1
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DATABASE_URL="${DATABASE_URL:-postgres:///vocab_dev?sslmode=disable}"
export SIGNING_KEY="${SIGNING_KEY:-dev-only-signing-key-0123456789abcdefghij}"
export CONTENT_DIR="${CONTENT_DIR:-$ROOT/content}"
export STORAGE_DIR="$ROOT/data/storage"
export COOKIE_SECURE=false
export AUTO_MIGRATE=true
export LISTEN_ADDR="${LISTEN_ADDR:-:8080}"
psql "postgres:///postgres" -tAc "SELECT 1 FROM pg_database WHERE datname='vocab_dev'" | grep -q 1 || createdb vocab_dev
cd "$ROOT/server"
go build -o bin/server ./cmd/server && go build -o bin/vbadmin ./cmd/vbadmin
# migrations run on server start; seed the teacher once the schema exists
( sleep 2; VBADMIN_PASSWORD=teacher-pass-1 ./bin/vbadmin create-teacher -username teacher -display-name 李老师 2>/dev/null || true ) &
exec ./bin/server
