#!/usr/bin/env bash
# Build and deploy the full app (API + web + content) to the test server.
# Usage: deploy/deploy.sh [ssh-host]   (default: kookat)
# APP_ONLY=1 updates an existing deployment without publishing content or pruning releases.
# CONTENT_SRC=<dir> picks the content root to ship (default: data/pep-test/content when it
# exists — the PEP practice units, built locally and not in git — else content/).
# PREVIEW_SRC=<dir> publishes verified 点读 previews in place of the practice catalog.
# Storage (decisions.md #67): STORAGE_BACKEND and OSS_* go in the server's ~/apps/vocab-builder/.env
# (OSS keys never leave the server); without them content and recordings stay on its disk.
# One bucket is enough: OSS_BUCKET (+ OSS_ENDPOINT, keys) keeps content/, recordings/ and dictations/ in it.
# OSS_CDN_DOMAIN is used for content once OSS_CDN_AUTH_KEY (CDN URL auth type A) is set too.
# Needs on the server: docker group membership (PostgreSQL container), systemd user lingering.
set -euo pipefail
HOST="${1:-kookat}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP='apps/vocab-builder'
PORT=33011
APP_ONLY="${APP_ONLY:-0}"
case "$APP_ONLY" in
  0) ;;
  1)
    if [ -n "${PREVIEW_SRC:-}" ] || [ -n "${CONTENT_SRC:-}" ]; then
      echo 'APP_ONLY=1 cannot be combined with PREVIEW_SRC or CONTENT_SRC' >&2
      exit 1
    fi
    ssh "$HOST" "cd ~/$APP && test -f .env && test -f api.env && test -L current"
    ;;
  *) echo 'APP_ONLY must be 0 or 1' >&2; exit 1 ;;
esac
REL="$(date +%Y%m%d%H%M%S)"
if [ -z "${CONTENT_SRC:-}" ]; then
  if [ -f "$ROOT/data/pep-test/content/pep-test/index.json" ]; then CONTENT_SRC="$ROOT/data/pep-test/content"; else CONTENT_SRC="$ROOT/content"; fi
fi
if [ "$APP_ONLY" = 1 ]; then
  echo "== using previously published content"
elif [ -n "${PREVIEW_SRC:-}" ]; then
  test -d "$PREVIEW_SRC"
  echo "== textbook preview: $PREVIEW_SRC"
else
  echo "== content: $CONTENT_SRC"
fi

echo "== build"
(cd "$ROOT/web" && pnpm build >/dev/null)
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
(cd "$ROOT/server" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$STAGE/server" ./cmd/server \
  && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$STAGE/vbadmin" ./cmd/vbadmin)

echo "== upload release $REL"
ssh "$HOST" "mkdir -p ~/$APP/releases/$REL ~/$APP/storage ~/.config/systemd/user"
rsync -az "$STAGE/server" "$STAGE/vbadmin" "$ROOT/deploy/cdn_warm.py" "$HOST:$APP/releases/$REL/"
rsync -az --delete "$ROOT/web/dist/" "$HOST:$APP/releases/$REL/web/"
# content is not part of the release: it is staged, then published to the content storage
# (OSS, or storage/content on disk while STORAGE_BACKEND=local) by vbadmin (decisions.md #67)
if [ -n "${PREVIEW_SRC:-}" ]; then
  ssh "$HOST" "mkdir -p ~/$APP/releases/$REL/preview-staging"
  rsync -az "$PREVIEW_SRC/" "$HOST:$APP/releases/$REL/preview-staging/"
elif [ "$APP_ONLY" = 0 ]; then
  ssh "$HOST" "mkdir -p ~/$APP/content-staging"
  rsync -az --delete "$CONTENT_SRC/" "$HOST:$APP/content-staging/"
fi
if [ "$APP_ONLY" = 0 ]; then rsync -az "$ROOT/deploy/compose.yml" "$HOST:$APP/compose.yml"; fi

ssh "$HOST" APP="$APP" REL="$REL" PORT="$PORT" APP_ONLY="$APP_ONLY" bash -s <<'REMOTE'
set -euo pipefail
cd ~/"$APP"
# secrets are generated once and stay on the server
if [ ! -f .env ]; then
  umask 077
  { echo "DB_PASSWORD=$(openssl rand -hex 16)"; echo "SIGNING_KEY=$(openssl rand -hex 32)"; } > .env
fi
set -a; . ./.env; set +a
docker compose up -d --wait db
umask 077
cat > api.env.new <<ENV
DATABASE_URL=postgres://vocab:${DB_PASSWORD}@127.0.0.1:5433/vocab?sslmode=disable
SIGNING_KEY=${SIGNING_KEY}
LISTEN_ADDR=127.0.0.1:${PORT}
WEB_DIR=%h/${APP}/current/web
CONTENT_DIR=%h/${APP}/storage/content
STORAGE_DIR=%h/${APP}/storage
RECORDING_MAX_BYTES=${RECORDING_MAX_BYTES:-4000000000}
STORAGE_BACKEND=${STORAGE_BACKEND:-}
OSS_REGION=${OSS_REGION:-}
OSS_ENDPOINT=${OSS_ENDPOINT:-}
OSS_ACCESS_KEY_ID=${OSS_ACCESS_KEY_ID:-}
OSS_ACCESS_KEY_SECRET=${OSS_ACCESS_KEY_SECRET:-}
OSS_CONTENT_BUCKET=${OSS_CONTENT_BUCKET:-}
OSS_RECORDINGS_BUCKET=${OSS_RECORDINGS_BUCKET:-}
OSS_BUCKET=${OSS_BUCKET:-}
OSS_CDN_DOMAIN=${OSS_CDN_DOMAIN:-}
OSS_CDN_AUTH_KEY=${OSS_CDN_AUTH_KEY:-}
OSS_CDN_AUTH_TTL=${OSS_CDN_AUTH_TTL:-30m}
AUTO_MIGRATE=true
COOKIE_SECURE=${COOKIE_SECURE:-false}
APP_TIMEZONE=${APP_TIMEZONE:-America/New_York}
ENV
# Do not expose a benchmark key to the web
# service unless the operator explicitly selects a reader for this deployment.
if [ "${DICTATION_TRANSFER_ALLOWED:-}" = true ] && [ -n "${DICTATION_READER_A:-}" ]; then
  : "${DASHSCOPE_API_KEY:?Set DASHSCOPE_API_KEY to enable dictation review}"
  printf 'DICTATION_TRANSFER_ALLOWED=true\nDICTATION_READER_A=%s\nDASHSCOPE_API_KEY=%s\n' "$DICTATION_READER_A" "$DASHSCOPE_API_KEY" >> api.env.new
  if [ "${DICTATION_AUTO_MARK:-}" = true ]; then
    : "${DICTATION_READER_B:?Set a second reader for automatic marking}"
    printf 'DICTATION_AUTO_MARK=true\nDICTATION_READER_B=%s\n' "$DICTATION_READER_B" >> api.env.new
  fi
fi
chmod 600 api.env.new
umask 022
# systemd expands %h only in unit files, not EnvironmentFile: substitute here
sed -i "s|%h|$HOME|g" api.env.new
# publish content with the new release's vbadmin before the API restarts and loads it
mkdir -p storage/content
# (with the new settings; they replace api.env only once publishing worked)
if [ "$APP_ONLY" = 0 ] && [ ! -d "releases/$REL/preview-staging" ]; then
  ( set -a; . ./api.env.new; set +a; "./releases/$REL/vbadmin" publish-content content-staging published-keys.txt | head -1 )
  python3 "./releases/$REL/cdn_warm.py" published-keys.txt
fi
mv api.env.new api.env
ln -sfn "releases/$REL" current
if [ "$APP_ONLY" = 0 ]; then ls -1dt releases/* | tail -n +4 | xargs -r rm -rf; fi   # keep 3 releases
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
# The running API must enforce book grants before any preview index is published.
if [ "$APP_ONLY" = 0 ] && [ -d "releases/$REL/preview-staging" ]; then
  ( set -a; . ./api.env; set +a; "./releases/$REL/vbadmin" publish-preview "releases/$REL/preview-staging" "releases/$REL/published-preview-keys.txt" )
  python3 "./releases/$REL/cdn_warm.py" "releases/$REL/published-preview-keys.txt"
  rm -rf "releases/$REL/preview-staging"
fi
REMOTE
echo "== done. Create a teacher once with:"
echo "   ssh $HOST 'cd ~/$APP && set -a && . ./api.env && ./current/vbadmin create-teacher -username <name> -display-name <姓名>'"
