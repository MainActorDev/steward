#!/usr/bin/env bash
# Console 0.5.0 compatibility (phase-8 plan §13 stage 8.2, done-when items 1 and 22; probes p3 and p11). CI only, after
# the image build: the RELEASED 0.5.0 image and this build's image against one database on the job's Postgres.
#   1. 0.5.0 boots on an empty database (0001–0008) and serves a seeded project and run;
#   2. this build boots on it (migrates to 0009) and posts one eval run;
#   3. item 1: 0.5.0 refuses the 0009 database (exits non-zero, DB_NEWER_THAN_CODE in its log);
#   4. item 22: this build's `migrate --down-to 0008` (dump first) reverts it and audits `migrated_down`;
#   5. 0.5.0 boots again and serves the earlier project and run.
# Needs: STEWARD_TEST_PG (an admin connection URI), STEWARD_CONSOLE_IMAGE (this build), docker, psql, curl. Containers
# use --network host (Linux runners). Leaves no container behind; the database is left for the job to discard.
set -euo pipefail

: "${STEWARD_TEST_PG:?set STEWARD_TEST_PG}" "${STEWARD_CONSOLE_IMAGE:?set STEWARD_CONSOLE_IMAGE}"
OLD_IMAGE=${STEWARD_CONSOLE_OLD_IMAGE:-ghcr.io/mainactordev/steward-console:0.5.0}
PORT=${COMPAT_PORT:-17431}
DB="compat050_$(date +%s)"
URL=$(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.argv[1]); print(u.urlunsplit(p._replace(path="/" + sys.argv[2])))' "$STEWARD_TEST_PG" "$DB")
BASE="http://127.0.0.1:$PORT"
NAMES=()

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; for n in "${NAMES[@]}"; do docker logs "$n" 2>&1 | tail -40 >&2 || true; done; exit 1; }
cleanup() { for n in "${NAMES[@]}"; do docker rm -f "$n" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT

envs=(-e "DATABASE_URL=$URL" -e "STEWARD_CONSOLE_PORT=$PORT" -e "STEWARD_CONSOLE_HOST=127.0.0.1" -e STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1 -e STEWARD_CONSOLE_JOBS=off)
start() { # name image → waits for /readyz 200 (60 s)
  NAMES+=("$1")
  docker run -d --name "$1" --network host "${envs[@]}" "$2" >/dev/null
  for _ in $(seq 1 60); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/readyz" || true)" = 200 ] && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "$1")" = true ] || fail "$1 exited before /readyz answered 200"
    sleep 1
  done
  fail "$1: /readyz did not answer 200 within 60 s"
}
stop() { docker stop -t 20 "$1" >/dev/null; docker rm "$1" >/dev/null; }
sql() { psql "$URL" -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
serves_earlier_data() {
  local out; out=$(mktemp)
  [ "$(curl -s -o "$out" -w '%{http_code}' "$BASE/api/projects/compat")" = 200 ] || fail "GET /api/projects/compat: $(cat "$out")"
  [ "$(curl -s -o "$out" -w '%{http_code}' "$BASE/api/projects/compat/runs")" = 200 ] || fail "GET runs: $(cat "$out")"
  grep -q '"compat-run-1"' "$out" || fail "the seeded run is not in the runs list: $(cat "$out")"
}

psql "$STEWARD_TEST_PG" -XAtq -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DB"

step "1. 0.5.0 on an empty database; seed a project and a run"
docker pull -q "$OLD_IMAGE" >/dev/null
start old1 "$OLD_IMAGE"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 8 ] || fail "0.5.0 did not stop at 0008"
sql "INSERT INTO projects (id, name) VALUES ('compat', 'Compat')"
sql "INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at) VALUES ('compat', 'compat-run-1', 't1', 'r1', 'run', 'agent compat', 'ok', now() - interval '1 minute', now())"
serves_earlier_data
stop old1

step "2. this build migrates to 0009 and takes an eval run"
start new1 "$STEWARD_CONSOLE_IMAGE"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 9 ] || fail "this build did not apply 0009"
sql "INSERT INTO eval_suites (project_id, suite) VALUES ('compat', 's1')"
sql "INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail) VALUES ('compat', 's1', 'compat-key-0001', repeat('a', 64), 1, 1, 'none', '{}')"
stop new1

step "3. item 1: 0.5.0 refuses the 0009 database (DB_NEWER_THAN_CODE)"
NAMES+=(old2)
set +e
docker run --name old2 --network host "${envs[@]}" "$OLD_IMAGE" > /tmp/compat-old2.log 2>&1 &
pid=$!
for _ in $(seq 1 60); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
kill -0 "$pid" 2>/dev/null && fail "0.5.0 kept running on a 0009 database"
wait "$pid"; code=$?
set -e
[ "$code" -ne 0 ] || fail "0.5.0 exited 0 on a 0009 database"
grep -q DB_NEWER_THAN_CODE /tmp/compat-old2.log || { cat /tmp/compat-old2.log >&2; fail "no DB_NEWER_THAN_CODE in 0.5.0's output"; }
echo "0.5.0 exited $code with DB_NEWER_THAN_CODE"

step "4. item 22: migrate --down-to 0008 (dump first)"
docker run --rm --network host "${envs[@]}" "$STEWARD_CONSOLE_IMAGE" steward-console migrate --down-to 0008 --dump-to /tmp \
  || fail "migrate --down-to 0008 failed"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 8 ] || fail "schema_migrations still lists 0009"
[ "$(sql "SELECT count(*) FROM audit_log WHERE action = 'migrated_down'")" = 1 ] || fail "no migrated_down audit row"
[ -z "$(sql "SELECT to_regclass('eval_runs')")" ] || fail "eval_runs is still there"

step "5. 0.5.0 boots again and serves the earlier data"
start old3 "$OLD_IMAGE"
serves_earlier_data
stop old3
echo
echo "compat-050: OK"
