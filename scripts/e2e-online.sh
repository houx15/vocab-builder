#!/usr/bin/env bash
# End-to-end tests against the DEPLOYED app (default: kookat, https://vocab.kookat.icu).
# Creates a throwaway teacher with a random password, runs the specs that work on a real
# server (full-unit: every PEP unit like a child, incl. recording uploads; books: 当前册),
# then erases everything the run created (students via the API's erase, which also deletes
# recording files; the teacher and its groups via SQL). journey.spec is local-only (it shifts
# the server clock).
#   scripts/e2e-online.sh [playwright args…]      e.g. --project=desktop
#   E2E_UNITS=pep-test-g3a-u1 scripts/e2e-online.sh full-unit.spec.ts
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOST="${E2E_REMOTE:-kookat}"
BASE="${E2E_BASE:-https://vocab.kookat.icu}"
APP=apps/vocab-builder
USER_NAME="e2e-online-$(date +%s)-$(openssl rand -hex 3)"
PASS="$(openssl rand -hex 12)"

ssh "$HOST" "cd $APP && set -a && . ./api.env && set +a && VBADMIN_PASSWORD='$PASS' ./current/vbadmin create-teacher -username '$USER_NAME' -display-name 'E2E 在线测试'"

cleanup() {
  echo "== recordings uploaded by this run (rows, all with a stored file):"
  ssh "$HOST" "docker exec -i vocab-db-1 psql -U vocab -d vocab -X -A -t" <<SQL || true
SELECT count(*) FROM recordings r JOIN students s ON s.id = r.student_id JOIN teachers t ON t.id = s.teacher_id WHERE t.username = '$USER_NAME';
SQL
  echo "== cleanup: erasing everything of $USER_NAME"
  local jar csrf ids
  jar="$(mktemp)"
  csrf="$(curl -s -c "$jar" -H 'Content-Type: application/json' -d "{\"username\":\"$USER_NAME\",\"password\":\"$PASS\"}" "$BASE/api/v1/auth/teacher/login" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("csrfToken",""))')"
  ids="$(curl -s -b "$jar" "$BASE/api/v1/students" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(" ".join(s["id"] for s in d.get("items", [])))')"
  for id in $ids; do
    curl -s -o /dev/null -w "  erase student %{http_code}\n" -X DELETE -b "$jar" -H "X-CSRF-Token: $csrf" "$BASE/api/v1/students/$id?erase=true"
  done
  rm -f "$jar"
  ssh "$HOST" "docker exec -i vocab-db-1 psql -U vocab -d vocab -X -q -v ON_ERROR_STOP=1" <<SQL
BEGIN;
DELETE FROM student_group_members WHERE group_id IN (SELECT g.id FROM student_groups g JOIN teachers t ON t.id = g.teacher_id WHERE t.username = '$USER_NAME');
DELETE FROM student_groups WHERE teacher_id IN (SELECT id FROM teachers WHERE username = '$USER_NAME');
DELETE FROM credential_batches WHERE teacher_id IN (SELECT id FROM teachers WHERE username = '$USER_NAME');
-- graduation tests belong to the teacher (their takers and answers went with the erased students)
DELETE FROM book_test_takers WHERE test_id IN (SELECT b.id FROM book_tests b JOIN teachers t ON t.id = b.teacher_id WHERE t.username = '$USER_NAME');
DELETE FROM book_tests WHERE teacher_id IN (SELECT id FROM teachers WHERE username = '$USER_NAME');
DELETE FROM sessions WHERE user_type = 'teacher' AND user_id IN (SELECT id FROM teachers WHERE username = '$USER_NAME');
DELETE FROM teachers WHERE username = '$USER_NAME';
COMMIT;
SQL
  echo "  teacher removed"
}
trap cleanup EXIT

cd "$ROOT/web"
E2E_REMOTE="$HOST" E2E_BASE="$BASE" E2E_TEACHER_USER="$USER_NAME" E2E_TEACHER_PASS="$PASS" \
  E2E_CONTENT="${E2E_CONTENT:-$ROOT/data/pep-test/content}" \
  E2E_UNITS="${E2E_UNITS:-$(python3 -c "import json;print(','.join(u['unit']['id'] for u in json.load(open('$ROOT/data/pep-test/content/pep-test/index.json'))['units']))")}" \
  pnpm exec playwright test "$@"
