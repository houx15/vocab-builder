#!/usr/bin/env bash
# Build and deploy the full app (API + web + content) to the test server.
# Usage: deploy/deploy.sh [ssh-host]   (default: kookat)
# CONTENT_SRC=<dir> picks the content root to ship (default: data/pep-test/content when it
# exists — the PEP practice units, built locally and not in git — else content/).
# Needs on the server: docker group membership (PostgreSQL container), systemd user lingering.
set -euo pipefail
HOST="${1:-kookat}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP='apps/vocab-builder'
PORT=33011
REL="$(date +%Y%m%d%H%M%S)"
if [ -z "${CONTENT_SRC:-}" ]; then
  if [ -f "$ROOT/data/pep-test/content/pep-test/index.json" ]; then CONTENT_SRC="$ROOT/data/pep-test/content"; else CONTENT_SRC="$ROOT/content"; fi
fi
echo "== content: $CONTENT_SRC"

echo "== build"
(cd "$ROOT/web" && pnpm build >/dev/null)
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
(cd "$ROOT/server" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$STAGE/server" ./cmd/server \
  && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$STAGE/vbadmin" ./cmd/vbadmin)

echo "== upload release $REL"
ssh "$HOST" "mkdir -p ~/$APP/releases/$REL ~/$APP/storage ~/.config/systemd/user"
rsync -az "$STAGE/server" "$STAGE/vbadmin" "$HOST:$APP/releases/$REL/"
rsync -az --delete "$ROOT/web/dist/" "$HOST:$APP/releases/$REL/web/"
rsync -az --delete "$CONTENT_SRC/" "$HOST:$APP/releases/$REL/content/"
rsync -az "$ROOT/deploy/compose.yml" "$HOST:$APP/compose.yml"

ssh "$HOST" APP="$APP" REL="$REL" PORT="$PORT" bash -s <<'REMOTE'
set -euo pipefail
cd ~/"$APP"
# secrets are generated once and stay on the server
if [ ! -f .env ]; then
  umask 077
  { echo "DB_PASSWORD=$(openssl rand -hex 16)"; echo "SIGNING_KEY=$(openssl rand -hex 32)"; } > .env
fi
set -a; . ./.env; set +a
docker compose up -d --wait db
cat > api.env <<ENV
DATABASE_URL=postgres://vocab:${DB_PASSWORD}@127.0.0.1:5433/vocab?sslmode=disable
SIGNING_KEY=${SIGNING_KEY}
LISTEN_ADDR=127.0.0.1:${PORT}
CONTENT_DIR=%h/${APP}/current/content
WEB_DIR=%h/${APP}/current/web
STORAGE_DIR=%h/${APP}/storage
AUTO_MIGRATE=true
COOKIE_SECURE=${COOKIE_SECURE:-false}
ENV
chmod 600 api.env
# systemd expands %h only in unit files, not EnvironmentFile: substitute here
sed -i "s|%h|$HOME|g" api.env
ln -sfn "releases/$REL" current
ls -1dt releases/* | tail -n +4 | xargs -r rm -rf   # keep 3 releases
cat > ~/.config/systemd/user/vocab-api.service <<UNIT
[Unit]
Description=vocab-builder API + web
After=network-online.target
[Service]
EnvironmentFile=%h/${APP}/api.env
ExecStart=%h/${APP}/current/server
Restart=always
RestartSec=2
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user disable --now vocab-proto.service 2>/dev/null || true   # old static prototype
systemctl --user enable vocab-api.service >/dev/null
systemctl --user restart vocab-api.service
for i in $(seq 1 30); do curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1 && break; sleep 1; done
curl -fsS -w "  healthz %{http_code}\n" "http://127.0.0.1:${PORT}/healthz"
curl -fsS -o /dev/null -w "  web     %{http_code}\n" "http://127.0.0.1:${PORT}/"
REMOTE
echo "== done. Create a teacher once with:"
echo "   ssh $HOST 'cd ~/$APP && set -a && . ./api.env && ./current/vbadmin create-teacher -username <name> -display-name <姓名>'"
