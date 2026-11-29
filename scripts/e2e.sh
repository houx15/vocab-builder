#!/usr/bin/env bash
# End-to-end test (SPEC 10.10.4): fresh database, real Go API, Vite front end, Playwright
# on desktop + tablet viewports. The test itself restarts the API with a shifted clock to
# simulate "the next day".
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
dropdb --if-exists vocab_e2e && createdb vocab_e2e
(cd "$ROOT/server" && go build -o bin/e2e-server ./cmd/server && go build -o bin/e2e-vbadmin ./cmd/vbadmin)
export VB_API=http://localhost:8081
(cd "$ROOT/web" && pnpm exec vite --port 5174 --strictPort --bypass-lock > /tmp/vb-e2e-vite.log 2>&1) &
VITE=$!
trap 'kill $VITE 2>/dev/null || true; true' EXIT
for _ in $(seq 1 30); do curl -sf -o /dev/null http://localhost:5174/login && break; sleep 1; done
cd "$ROOT/web" && E2E_BASE=http://localhost:5174 pnpm exec playwright test "$@"
