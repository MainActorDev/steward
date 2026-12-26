#!/usr/bin/env bash
# Console 0.8.1 rollback (steward serve plan §12d, §17: 0.9.0 → 0.8.1). CI only, after the image build, compat-050 and
# compat-060: the RELEASED 0.8.1 image and this build's image against one database.
#   1. 0.8.1 boots on an empty database (0001–0010) and serves a seeded project, a serve key, a run and its usage;
#   2. this build boots on it and migrates to its latest migration (0011 or later, read from the image), then writes
#      what 0.9.0 writes: the serve key's budget and limits, the run's and its usage's serve key, a second run of that
#      key, a key spend alert; and serves them (the run's serveKey, the key's limits, the By caller read);
#   3. 0.8.1 refuses that database (exits non-zero, DB_NEWER_THAN_CODE in its log);
#   4. this build's `migrate --down-to 0010` (dump first) reverts every step above 0010 with ONE `migrated_down` audit
#      row (src/db/migrate-down.ts) naming the reverted migrations and the serve key whose limits it dropped; the 0011
#      columns and the alert table are gone, every run, usage row and the serve key stay;
#   5. 0.8.1 boots again and serves the earlier project, its run and the second run.
# Needs: STEWARD_TEST_PG (an admin connection URI), STEWARD_CONSOLE_IMAGE (this build), docker, psql, curl, python3.
# Containers use --network host (Linux runners; COMPAT_NETWORK=proxy elsewhere, below). Leaves no container behind; the
# database is left for the job to discard.
set -euo pipefail

: "${STEWARD_TEST_PG:?set STEWARD_TEST_PG}" "${STEWARD_CONSOLE_IMAGE:?set STEWARD_CONSOLE_IMAGE}"
OLD_IMAGE=${STEWARD_CONSOLE_OLD_IMAGE:-ghcr.io/mainactordev/steward-console:0.8.1}
PORT=${COMPAT_PORT:-17432}
DB="${COMPAT_DB_PREFIX:-compat081}_$(date +%s)"
URL=$(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.argv[1]); print(u.urlunsplit(p._replace(path="/" + sys.argv[2])))' "$STEWARD_TEST_PG" "$DB")
BASE="http://127.0.0.1:$PORT"
NAMES=()
KEY=cccccccccccccc01
RUN2=00000000000000e2
LOGS=$(mktemp -d)

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; for n in "${NAMES[@]}"; do docker logs "$n" 2>&1 | tail -40 >&2 || true; done; exit 1; }
cleanup() { for n in "${NAMES[@]}"; do docker rm -f "$n" >/dev/null 2>&1 || true; done; rm -rf "$LOGS"; }
trap cleanup EXIT

# CI uses --network host (Linux). Where host networking is off (Docker Desktop's default), COMPAT_NETWORK=proxy runs
# the Consoles in the network namespace of a helper container that publishes the port and forwards it to the Console on
# loopback (a Console with logins off refuses to listen elsewhere); the database is reached at host.docker.internal.
NET=${COMPAT_NETWORK:-host}
if [ "$NET" = host ]; then
  CONTAINER_DB=$URL; APP_PORT=$PORT; netargs=(--network host)
else
  CONTAINER_DB=$(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.argv[1]); h = p.netloc.rsplit("@", 1); a = h[-1].split(":"); a[0] = "host.docker.internal"; n = (h[0] + "@" if len(h) > 1 else "") + ":".join(a); print(u.urlunsplit(p._replace(netloc=n)))' "$URL")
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
get() { # path → body in $LOGS/body, fails unless 200
  [ "$(curl -s -o "$LOGS/body" -w '%{http_code}' "$BASE$1")" = 200 ] || fail "GET $1: $(cat "$LOGS/body")"
}
serves_earlier_data() { # [extra run id that must be listed]
  get /api/projects/compat
  get /api/projects/compat/runs
  grep -q '"compat-run-1"' "$LOGS/body" || fail "the seeded run is not in the runs list: $(cat "$LOGS/body")"
  if [ -n "${1:-}" ]; then grep -q "\"$1\"" "$LOGS/body" || fail "run $1 is not in the runs list: $(cat "$LOGS/body")"; fi
  get /api/projects/compat/usage
  grep -q '"calls":' "$LOGS/body" || fail "no usage answer: $(cat "$LOGS/body")"
  get /api/projects/compat/keys
  grep -q "\"$KEY\"" "$LOGS/body" || fail "the serve key is not in the keys list: $(cat "$LOGS/body")"
}

# this build's latest migration: the highest NNNN of `NNNN_name.sql` (not `.down.sql`) in the image
MIGRATIONS=$(docker run --rm "$STEWARD_CONSOLE_IMAGE" sh -c 'ls /app/console/server/migrations' | grep -E '^[0-9]{4}_[a-z0-9_]+\.sql$' | sort)
LATEST=$(printf '%s\n' "$MIGRATIONS" | tail -1)
[ -n "$LATEST" ] || fail "no migrations found in $STEWARD_CONSOLE_IMAGE"
LATEST=${LATEST%.sql}
LATEST_ID=$((10#${LATEST:0:4}))
[ "$LATEST_ID" -ge 11 ] || fail "this build's latest migration is $LATEST; 0011 or later expected"
REVERTED=$(printf '%s\n' "$MIGRATIONS" | awk -F_ '$1 + 0 > 10' | sort -r | sed 's/\.sql$//' | python3 -c 'import json, sys; print(json.dumps([l.strip() for l in sys.stdin if l.strip()]))')
echo "this build's latest migration: $LATEST (reverting to 0010 runs: $REVERTED)"

psql "$STEWARD_TEST_PG" -XAtq -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DB"

step "1. 0.8.1 on an empty database; seed a project, a serve key, a run and its usage"
docker pull -q "$OLD_IMAGE" >/dev/null
start old1 "$OLD_IMAGE"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 10 ] || fail "0.8.1 did not stop at 0010"
sql "INSERT INTO projects (id, name) VALUES ('compat', 'Compat')"
sql "INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('$KEY', 'compat', '\\x01', 'web callers', 'serve', 'compat')"
sql "INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES ('compat', 'compat-run-1', 't1', 'compat-run-1', 'run', 'agent compat', 'ok', now() - interval '2 minutes', now() - interval '1 minute', '{\"caller\": {\"keyId\": \"$KEY\"}}')"
sql "INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts) VALUES ('compat', 'u1', 't1', 'compat-run-1', 'gpt-x', 1000, 0, 0, 100, 0.5, true, now() - interval '1 minute')"
serves_earlier_data
stop old1

step "2. this build migrates to $LATEST; it writes and serves what 0.9.0 writes"
start new1 "$STEWARD_CONSOLE_IMAGE"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = "$LATEST_ID" ] || fail "this build did not migrate to $LATEST (at $(sql 'SELECT max(id) FROM schema_migrations'))"
sql "UPDATE project_keys SET budget_soft_usd = 15, budget_hard_usd = 20, runs_per_minute = 60, concurrent_runs = 4 WHERE id = '$KEY'"
sql "UPDATE spans SET serve_key_id = '$KEY' WHERE span_id = 'compat-run-1'"
sql "UPDATE usage SET serve_key_id = '$KEY' WHERE span_id = 'u1'"
sql "INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, serve_key_id) VALUES ('compat', '$RUN2', 't2', '$RUN2', 'run', 'agent compat', 'ok', now() - interval '50 seconds', now() - interval '40 seconds', '$KEY')"
sql "INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, serve_key_id) VALUES ('compat', 'u2', 't2', '$RUN2', 'gpt-x', 1000, 0, 0, 100, 16, true, now() - interval '40 seconds', '$KEY')"
sql "INSERT INTO serve_key_alerts (project_id, key_id, period, threshold, limit_usd, spent_usd) VALUES ('compat', '$KEY', date_trunc('month', now())::date, 'soft', 15, 16.5)"
get /api/projects/compat/runs
grep -q "\"serveKey\":{\"id\":\"$KEY\",\"label\":\"web callers\"}" "$LOGS/body" || fail "this build's runs list has no serveKey: $(cat "$LOGS/body")"
get /api/projects/compat/keys
grep -q '"runsPerMinute":60' "$LOGS/body" || fail "this build's keys list has no limits: $(cat "$LOGS/body")"
grep -q '"budgetState":"soft"' "$LOGS/body" || fail "this build's keys list has no budget state: $(cat "$LOGS/body")"
get '/api/projects/compat/usage?by=serve_key'
grep -q "\"id\":\"$KEY\"" "$LOGS/body" || fail "this build's By caller read has no key row: $(cat "$LOGS/body")"
stop new1

step "3. 0.8.1 refuses the $LATEST database (DB_NEWER_THAN_CODE)"
NAMES+=(old2)
set +e
docker run --name old2 "${netargs[@]}" "${envs[@]}" "$OLD_IMAGE" > "$LOGS/old2.log" 2>&1 &
pid=$!
for _ in $(seq 1 60); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
kill -0 "$pid" 2>/dev/null && fail "0.8.1 kept running on a $LATEST database"
wait "$pid"; code=$?
set -e
[ "$code" -ne 0 ] || fail "0.8.1 exited 0 on a $LATEST database"
grep -q DB_NEWER_THAN_CODE "$LOGS/old2.log" || { cat "$LOGS/old2.log" >&2; fail "no DB_NEWER_THAN_CODE in 0.8.1's output"; }
echo "0.8.1 exited $code with DB_NEWER_THAN_CODE"

step "4. migrate --down-to 0010 (dump first)"
docker run --rm "${netargs[@]}" "${envs[@]}" "$STEWARD_CONSOLE_IMAGE" steward-console migrate --down-to 0010 --dump-to /tmp \
  || fail "migrate --down-to 0010 failed"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 10 ] || fail "schema_migrations is at $(sql 'SELECT max(id) FROM schema_migrations'), not 0010"
[ "$(sql "SELECT count(*) FROM audit_log WHERE action = 'migrated_down'")" = 1 ] || fail "not exactly one migrated_down audit row"
audit=$(sql "SELECT detail->>'from' || ' ' || (detail->>'to') || ' ' || (detail->'reverted')::text FROM audit_log WHERE action = 'migrated_down'")
want="$(printf '%04d' "$LATEST_ID") 0010 $REVERTED"
[ "$audit" = "$want" ] || fail "migrated_down audit: got '$audit', want '$want'"
[ "$(sql "SELECT (detail->'droppedKeyLimits')::text FROM audit_log WHERE action = 'migrated_down'")" = "[\"compat/$KEY\"]" ] || fail "the audit row does not list the serve key whose limits were dropped"
for t in usage spans webhook_deliveries; do
  [ "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_name = '$t' AND column_name = 'serve_key_id'")" = 0 ] || fail "$t.serve_key_id (0011) is still there"
done
[ "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_name = 'project_keys' AND column_name IN ('budget_soft_usd', 'budget_hard_usd', 'runs_per_minute', 'concurrent_runs')")" = 0 ] || fail "the key limits (0011) are still there"
[ -z "$(sql "SELECT to_regclass('serve_key_alerts')")" ] || fail "serve_key_alerts (0011) is still there"
[ "$(sql "SELECT count(*) FROM spans WHERE kind = 'run'") $(sql "SELECT count(*) FROM usage") $(sql "SELECT count(*) FROM project_keys WHERE id = '$KEY' AND scope = 'serve'")" = "2 2 1" ] || fail "a run, a usage row or the serve key did not survive the down step"

step "5. 0.8.1 boots again and serves the earlier data and the second run"
start old3 "$OLD_IMAGE"
serves_earlier_data "$RUN2"
stop old3
echo
echo "compat-081: OK"
