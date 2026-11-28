#!/usr/bin/env bash
# Build the front-end prototype and deploy it to the test server as a systemd *user* service.
# Usage: deploy/deploy-prototype.sh [ssh-host]   (default: kookat)
set -euo pipefail
HOST="${1:-kookat}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR='~/apps/vocab-builder'

(cd "$ROOT/web" && pnpm build)
ssh "$HOST" "mkdir -p $APP_DIR/releases ~/.config/systemd/user"
REL="$(date +%Y%m%d%H%M%S)"
rsync -az --delete "$ROOT/web/dist/" "$HOST:$APP_DIR/releases/$REL/"
rsync -az "$ROOT/deploy/static-server.mjs" "$HOST:$APP_DIR/static-server.mjs"
ssh "$HOST" bash -s <<REMOTE
set -euo pipefail
cd $APP_DIR
ln -sfn releases/$REL current
ls -1dt releases/* | tail -n +4 | xargs -r rm -rf   # keep 3 releases
cat > ~/.config/systemd/user/vocab-proto.service <<UNIT
[Unit]
Description=vocab-builder prototype static server
[Service]
Environment=PORT=33010
ExecStart=\$(command -v node) %h/apps/vocab-builder/static-server.mjs %h/apps/vocab-builder/current
Restart=always
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now vocab-proto.service
systemctl --user restart vocab-proto.service
sleep 1
curl -fsS -o /dev/null -w "local check: %{http_code}\n" http://127.0.0.1:33010/
REMOTE
