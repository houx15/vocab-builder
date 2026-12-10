#!/usr/bin/env bash
# End-to-end test (SPEC 10.10.4): fresh database, real Go API, Vite front end, Playwright
# on desktop + tablet viewports. The test itself restarts the API with a shifted clock to
# simulate "the next day". E2E_PORT picks the Vite port (default 5174). The dev server runs
# without HMR (e2e/vite.config.e2e.ts) so concurrent edits cannot disturb a run.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${E2E_PORT:-5174}"
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $PORT is already in use (a stale e2e Vite?); stop it or set E2E_PORT" >&2
  exit 1
fi
# E2E_DB / E2E_API_PORT: another checkout (e.g. a worktree) can run its own suite at the same time
export E2E_DB="${E2E_DB:-vocab_e2e}" E2E_API_PORT="${E2E_API_PORT:-8081}"
dropdb --if-exists "$E2E_DB" && createdb "$E2E_DB"
(cd "$ROOT/server" && go build -o bin/e2e-server ./cmd/server && go build -o bin/e2e-vbadmin ./cmd/vbadmin)
export VB_API="http://localhost:$E2E_API_PORT"
# exec the Vite binary itself so the trap below really stops it (no orphaned dev server)
(cd "$ROOT/web" && exec ./node_modules/.bin/vite --config e2e/vite.config.e2e.ts --port "$PORT" --strictPort --bypass-lock > "/tmp/vb-e2e-vite-$PORT.log" 2>&1) &
VITE=$!
trap 'kill $VITE 2>/dev/null || true; true' EXIT
for _ in $(seq 1 30); do curl -sf -o /dev/null "http://localhost:$PORT/login" && break; sleep 1; done
cd "$ROOT/web" && E2E_BASE="http://localhost:$PORT" pnpm exec playwright test "$@"
