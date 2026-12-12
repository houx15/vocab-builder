#!/usr/bin/env bash
# Private, local-only sandbox. Reuse the same six students and keep their progress on restart.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
demo="$PWD/data/teacher-demo"
mkdir -p "$demo"
export CONTENT_DIR="${DEMO_CONTENT:-$PWD/data/vb-qa-1212/pep-test-content}"
test -d "$CONTENT_DIR/pep-test/preview" || { echo 'Set DEMO_CONTENT to the staged PEP content including preview books.' >&2; exit 1; }
export DATABASE_URL='postgres:///vb_daily_demo_1212?sslmode=disable'
export STORAGE_BACKEND=local STORAGE_DIR="$demo/storage" WEB_DIR="$PWD/web/dist"
export COOKIE_SECURE=false AUTO_MIGRATE=true LISTEN_ADDR=127.0.0.1:5370
export APP_TIMEZONE=America/New_York
unset DICTATION_READER_A DICTATION_READER_B DASHSCOPE_API_KEY DEV_CLOCK_OFFSET VBADMIN_DEMO_PASSWORD
if [[ ! -s "$demo/key" ]]; then openssl rand -hex 32 >"$demo/key"; fi
export SIGNING_KEY="$(cat "$demo/key")"
if curl -fsS --max-time 1 "http://$LISTEN_ADDR/healthz" >/dev/null 2>&1; then
  echo "A server is already listening at $LISTEN_ADDR" >&2
  exit 1
fi
if ! psql postgres:///postgres -XtAc "SELECT 1 FROM pg_database WHERE datname='vb_daily_demo_1212'" | grep -q 1; then
  createdb vb_daily_demo_1212
fi
(cd server && go build -o bin/daily-server ./cmd/server && go build -o bin/daily-vbadmin ./cmd/vbadmin)
(cd web && ./node_modules/.bin/vite build)
if [[ ! -s "$demo/answer-sheet.jpg" ]]; then node scripts/demo-answer-sheet.mjs "$demo/answer-sheet.jpg"; fi
server/bin/daily-server >>"$demo/api.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for ((i=0; i<100; i++)); do
  kill -0 "$pid"
  if curl -fsS "http://$LISTEN_ADDR/healthz" >/dev/null 2>&1; then break; fi
  sleep 0.2
done
curl -fsS "http://$LISTEN_ADDR/healthz" >/dev/null
if [[ ! -s "$demo/teacher.txt" ]]; then
  openssl rand -hex 6 >"$demo/teacher.txt"
fi
if ! psql "$DATABASE_URL" -XtAc "SELECT 1 FROM teachers WHERE username='teacher'" | grep -q 1; then
  VBADMIN_PASSWORD="$(cat "$demo/teacher.txt")" server/bin/daily-vbadmin create-teacher -username teacher -display-name 李老师
fi
server/bin/daily-vbadmin seed-demo -teacher teacher -photo "$demo/answer-sheet.jpg" -credentials "$demo/students.json"
node - "$demo" <<'JS'
const fs = require('node:fs')
const dir = process.argv[2]
const lines = ['仅供本机演示 · 教师和学生请用不同浏览器窗口（一个用无痕模式）', '',
  '教师    http://127.0.0.1:5370/teacher', 'teacher    '+fs.readFileSync(dir+'/teacher.txt','utf8').trim(),
  '', '学生    http://127.0.0.1:5370/login', '场景    学号    密码']
for (const s of JSON.parse(fs.readFileSync(dir+'/students.json','utf8'))) {
  lines.push([s.displayName,s.studentNumber,s.password].join('    '))
}
fs.writeFileSync(dir+'/accounts.txt',lines.join('\n')+'\n',{mode:0o600})
JS
echo "Ready at http://$LISTEN_ADDR/teacher  |  $demo/accounts.txt"
wait "$pid"
