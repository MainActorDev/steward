#!/usr/bin/env bash
# Console 0.6.0 rollback (phase-9 plan §17: 0.7.0 → 0.6.0; until now proven only by the review probe rv-l6). CI only,
# after the image build and compat-050: the RELEASED 0.6.0 image and this build's image against one database.
#   1. 0.6.0 boots on an empty database (0001–0009) and serves a seeded project and run;
#   2. this build boots on it and migrates to its latest migration (0010 or later, read from the image); one
#      OTLP-shaped span and usage row and one `model_prices` row are written as 0.7.0 would;
#   3. 0.6.0 refuses that database (exits non-zero, DB_NEWER_THAN_CODE in its log);
#   4. this build's `migrate --down-to 0009` (dump first) reverts every step above 0009 with ONE `migrated_down` audit
#      row (src/db/migrate-down.ts); the 0010 objects are gone, the OTLP span and usage rows stay;
#   5. 0.6.0 boots again and serves the earlier project and run, and the OTLP span's run.
# Needs: STEWARD_TEST_PG (an admin connection URI), STEWARD_CONSOLE_IMAGE (this build), docker, psql, curl, python3.
# Containers use --network host (Linux runners; COMPAT_NETWORK=proxy elsewhere, below). Leaves no container behind; the
# database is left for the job to discard.
set -euo pipefail

: "${STEWARD_TEST_PG:?set STEWARD_TEST_PG}" "${STEWARD_CONSOLE_IMAGE:?set STEWARD_CONSOLE_IMAGE}"
OLD_IMAGE=${STEWARD_CONSOLE_OLD_IMAGE:-ghcr.io/mainactordev/steward-console:0.6.0}
PORT=${COMPAT_PORT:-17432}
DB="${COMPAT_DB_PREFIX:-compat060}_$(date +%s)"
URL=$(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.argv[1]); print(u.urlunsplit(p._replace(path="/" + sys.argv[2])))' "$STEWARD_TEST_PG" "$DB")
BASE="http://127.0.0.1:$PORT"
NAMES=()
OTLP_ROOT=00000000000000f1

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; for n in "${NAMES[@]}"; do docker logs "$n" 2>&1 | tail -40 >&2 || true; done; exit 1; }
cleanup() { for n in "${NAMES[@]}"; do docker rm -f "$n" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT

# CI uses --network host (Linux). Where host networking is off (Docker Desktop's default), COMPAT_NETWORK=proxy runs
# the Consoles in the network namespace of a helper container that publishes the port and forwards it to the Console on
# loopback (a Console with logins off refuses to listen elsewhere); the database is reached at host.docker.internal.
NET=${COMPAT_NETWORK:-host}
if [ "$NET" = host ]; then
  CONTAINER_DB=$URL; APP_PORT=$PORT; netargs=(--network host)
else
  CONTAINER_DB=$(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.argv[1]); h = p.netloc.rsplit("@", 1); a = h[-1].split(":"); a[0] = "host.docker.internal"; n = (h[0] + "@" if len(h) > 1 else "") + ":".join(a); print(u.urlunsplit(p._replace(netloc=n)))' "$URL")
  # the Console keeps $PORT (it checks the Host header's port); the helper listens on another port and the host's
  # $PORT is published to that one
  APP_PORT=$PORT; PROXY_PORT=$((PORT + 1000))
  NAMES+=("$DB-net")
  docker run -d --name "$DB-net" -p "127.0.0.1:$PORT:$PROXY_PORT" "$STEWARD_CONSOLE_IMAGE" node -e "
    const net = require('net');
    net.createServer((c) => { const u = net.connect($APP_PORT, '127.0.0.1'); c.pipe(u).pipe(c); u.on('error', () => c.destroy()); c.on('error', () => u.destroy()); }).listen($PROXY_PORT, '0.0.0.0');" >/dev/null
  netargs=(--network "container:$DB-net")
fi
envs=(-e "DATABASE_URL=$CONTAINER_DB" -e "STEWARD_CONSOLE_PORT=$APP_PORT" -e "STEWARD_CONSOLE_HOST=127.0.0.1" -e STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1 -e STEWARD_CONSOLE_JOBS=off)
start() { # name image → waits for /readyz 200 (60 s)
  NAMES+=("$1")
  docker run -d --name "$1" "${netargs[@]}" "${envs[@]}" "$2" >/dev/null
  for _ in $(seq 1 60); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/readyz" || true)" = 200 ] && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "$1")" = true ] || fail "$1 exited before /readyz answered 200"
    sleep 1
  done
  fail "$1: /readyz did not answer 200 within 60 s"
}
stop() { docker stop -t 20 "$1" >/dev/null; docker rm "$1" >/dev/null; }
sql() { psql "$URL" -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
serves_earlier_data() { # [extra run id that must be listed]
  local out; out=$(mktemp)
  [ "$(curl -s -o "$out" -w '%{http_code}' "$BASE/api/projects/compat")" = 200 ] || fail "GET /api/projects/compat: $(cat "$out")"
  [ "$(curl -s -o "$out" -w '%{http_code}' "$BASE/api/projects/compat/runs")" = 200 ] || fail "GET runs: $(cat "$out")"
  grep -q '"compat-run-1"' "$out" || fail "the seeded run is not in the runs list: $(cat "$out")"
  if [ -n "${1:-}" ]; then grep -q "\"$1\"" "$out" || fail "the OTLP span's run $1 is not in the runs list: $(cat "$out")"; fi
}

# this build's latest migration: the highest NNNN of `NNNN_name.sql` (not `.down.sql`) in the image
MIGRATIONS=$(docker run --rm "$STEWARD_CONSOLE_IMAGE" sh -c 'ls /app/console/server/migrations' | grep -E '^[0-9]{4}_[a-z0-9_]+\.sql$' | sort)
LATEST=$(printf '%s\n' "$MIGRATIONS" | tail -1)
[ -n "$LATEST" ] || fail "no migrations found in $STEWARD_CONSOLE_IMAGE"
LATEST=${LATEST%.sql}
LATEST_ID=$((10#${LATEST:0:4}))
[ "$LATEST_ID" -ge 10 ] || fail "this build's latest migration is $LATEST; 0010 or later expected"
REVERTED=$(printf '%s\n' "$MIGRATIONS" | awk -F_ '$1 + 0 > 9' | sort -r | sed 's/\.sql$//' | python3 -c 'import json, sys; print(json.dumps([l.strip() for l in sys.stdin if l.strip()]))')
echo "this build's latest migration: $LATEST (reverting to 0009 runs: $REVERTED)"

psql "$STEWARD_TEST_PG" -XAtq -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DB"

step "1. 0.6.0 on an empty database; seed a project and a run"
docker pull -q "$OLD_IMAGE" >/dev/null
start old1 "$OLD_IMAGE"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 9 ] || fail "0.6.0 did not stop at 0009"
sql "INSERT INTO projects (id, name) VALUES ('compat', 'Compat')"
sql "INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at) VALUES ('compat', 'compat-run-1', 't1', 'r1', 'run', 'agent compat', 'ok', now() - interval '2 minutes', now() - interval '1 minute')"
serves_earlier_data
stop old1

step "2. this build migrates to $LATEST; an OTLP span + usage row and a price are written"
start new1 "$STEWARD_CONSOLE_IMAGE"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = "$LATEST_ID" ] || fail "this build did not migrate to $LATEST (at $(sql 'SELECT max(id) FROM schema_migrations'))"
# the shape the OTLP writer stores for a root model span of a non-Steward app (src/otlp/write.ts): its own run, attrs
# marked `source: otlp`, a usage row priced from the table and not budgeted
sql "INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES ('compat', '$OTLP_ROOT', '$(printf 'ab%.0s' $(seq 16))', '$OTLP_ROOT', 'run', 'chat gpt-x', 'ok', now() - interval '30 seconds', now(), '{\"source\": \"otlp\", \"service.name\": \"compat-otel-app\"}')"
sql "INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted) VALUES ('compat', '$OTLP_ROOT', '$(printf 'ab%.0s' $(seq 16))', '$OTLP_ROOT', 'gpt-x', 1000, 0, 0, 100, 0.0012, true, now(), false)"
sql "INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label) VALUES ('gpt-x', 1, 2, 'compat')"
stop new1

step "3. 0.6.0 refuses the $LATEST database (DB_NEWER_THAN_CODE)"
NAMES+=(old2)
set +e
docker run --name old2 "${netargs[@]}" "${envs[@]}" "$OLD_IMAGE" > /tmp/compat-060-old2.log 2>&1 &
pid=$!
for _ in $(seq 1 60); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
kill -0 "$pid" 2>/dev/null && fail "0.6.0 kept running on a $LATEST database"
wait "$pid"; code=$?
set -e
[ "$code" -ne 0 ] || fail "0.6.0 exited 0 on a $LATEST database"
grep -q DB_NEWER_THAN_CODE /tmp/compat-060-old2.log || { cat /tmp/compat-060-old2.log >&2; fail "no DB_NEWER_THAN_CODE in 0.6.0's output"; }
echo "0.6.0 exited $code with DB_NEWER_THAN_CODE"

step "4. migrate --down-to 0009 (dump first)"
docker run --rm "${netargs[@]}" "${envs[@]}" "$STEWARD_CONSOLE_IMAGE" steward-console migrate --down-to 0009 --dump-to /tmp \
  || fail "migrate --down-to 0009 failed"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 9 ] || fail "schema_migrations is at $(sql 'SELECT max(id) FROM schema_migrations'), not 0009"
[ "$(sql "SELECT count(*) FROM audit_log WHERE action = 'migrated_down'")" = 1 ] || fail "not exactly one migrated_down audit row"
audit=$(sql "SELECT detail->>'from' || ' ' || (detail->>'to') || ' ' || (detail->'reverted')::text FROM audit_log WHERE action = 'migrated_down'")
want="$(printf '%04d' "$LATEST_ID") 0009 $REVERTED"
[ "$audit" = "$want" ] || fail "migrated_down audit: got '$audit', want '$want'"
for t in model_prices otlp_daily project_purge; do [ -z "$(sql "SELECT to_regclass('$t')")" ] || fail "$t (0010) is still there"; done
[ "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_name = 'usage' AND column_name = 'budgeted'")" = 0 ] || fail "usage.budgeted (0010) is still there"
[ "$(sql "SELECT count(*) FROM spans WHERE span_id = '$OTLP_ROOT'") $(sql "SELECT count(*) FROM usage WHERE span_id = '$OTLP_ROOT'")" = "1 1" ] || fail "the OTLP span or its usage row did not survive the down step"

step "5. 0.6.0 boots again and serves the earlier data and the OTLP span's run"
start old3 "$OLD_IMAGE"
serves_earlier_data "$OTLP_ROOT"
stop old3
echo
echo "compat-060: OK"
