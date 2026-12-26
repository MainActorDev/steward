#!/usr/bin/env bash
# Local rehearsal of compat-081.sh steps 1, 2 and 4 without Docker (Docker Desktop cannot reach any registry here):
# this build's code from the worktree, a 0010 database made with the 0001-0010 set, the script's own SQL and checks.
# Steps 3 and 5 need the released 0.8.1 image (CI).
set -euo pipefail
W=${STEWARD_WT:?the steward worktree}
S=${SCRATCH:?a scratch directory}
export TMPDIR=$S/tmp  # Node 24.24 and PostgreSQL 17 client binaries on PATH
ADMIN=${STEWARD_TEST_PG:?an admin connection URI (postgres://…/<db>)}
DB=b4_compat081_$(date +%s)
URL=${ADMIN%/*}/$DB
PORT=17533
BASE=http://127.0.0.1:$PORT
KEY=cccccccccccccc01
RUN2=00000000000000e2
LOGS=$(mktemp -d)
fail() { echo "FAIL: $*" >&2; [ -f "$LOGS/srv.log" ] && tail -20 "$LOGS/srv.log" >&2; exit 1; }
sql() { psql "$URL" -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
get() { [ "$(curl -s -o "$LOGS/body" -w '%{http_code}' "$BASE$1")" = 200 ] || fail "GET $1: $(cat "$LOGS/body")"; }
SRV=
cleanup() { [ -n "$SRV" ] && kill "$SRV" 2>/dev/null || true; rm -rf "$LOGS"; }
trap cleanup EXIT
start() {
  (cd "$W/console/server" && DATABASE_URL=$URL STEWARD_CONSOLE_PORT=$PORT STEWARD_CONSOLE_HOST=127.0.0.1 STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1 STEWARD_CONSOLE_JOBS=off exec node --import tsx bin/steward-console.ts serve > "$LOGS/srv.log" 2>&1) &
  SRV=$!
  for _ in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/readyz" || true)" = 200 ] && return 0; sleep 0.5; done
  fail "no readyz"
}
stop() { kill "$SRV"; wait "$SRV" 2>/dev/null || true; SRV=; }

psql "$ADMIN" -XAtq -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DB"
M10=$(mktemp -d)
for f in "$W"/console/server/migrations/*.sql; do b=$(basename "$f"); [ "$((10#${b:0:4}))" -le 10 ] && cp "$f" "$M10/"; done
(cd "$W/console/server" && node --import tsx --input-type=module -e "
import { createPool } from './src/db/pool.ts'; import { migrate } from './src/db/migrate.ts';
const p = createPool(process.argv[1], { max: 1 }); const r = await migrate(p, process.argv[2]); console.log('at 0010:', r.ran.length, 'ran'); await p.end();" "$URL" "$M10")
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 10 ] || fail "not at 0010"
echo "== 1. seed on 0010 (the script's SQL)"
sql "INSERT INTO projects (id, name) VALUES ('compat', 'Compat')"
sql "INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ('$KEY', 'compat', '\\x01', 'web callers', 'serve', 'compat')"
sql "INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES ('compat', 'compat-run-1', 't1', 'compat-run-1', 'run', 'agent compat', 'ok', now() - interval '2 minutes', now() - interval '1 minute', '{\"caller\": {\"keyId\": \"$KEY\"}}')"
sql "INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts) VALUES ('compat', 'u1', 't1', 'compat-run-1', 'gpt-x', 1000, 0, 0, 100, 0.5, true, now() - interval '1 minute')"
echo "== 2. this build migrates and serves"
start
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 11 ] || fail "not at 0011"
sql "UPDATE project_keys SET budget_soft_usd = 15, budget_hard_usd = 20, runs_per_minute = 60, concurrent_runs = 4 WHERE id = '$KEY'"
sql "UPDATE spans SET serve_key_id = '$KEY' WHERE span_id = 'compat-run-1'"
sql "UPDATE usage SET serve_key_id = '$KEY' WHERE span_id = 'u1'"
sql "INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, serve_key_id) VALUES ('compat', '$RUN2', 't2', '$RUN2', 'run', 'agent compat', 'ok', now() - interval '50 seconds', now() - interval '40 seconds', '$KEY')"
sql "INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, serve_key_id) VALUES ('compat', 'u2', 't2', '$RUN2', 'gpt-x', 1000, 0, 0, 100, 16, true, now() - interval '40 seconds', '$KEY')"
sql "INSERT INTO serve_key_alerts (project_id, key_id, period, threshold, limit_usd, spent_usd) VALUES ('compat', '$KEY', date_trunc('month', now())::date, 'soft', 15, 16.5)"
get /api/projects/compat/runs
grep -q "\"serveKey\":{\"id\":\"$KEY\",\"label\":\"web callers\"}" "$LOGS/body" || fail "runs list has no serveKey: $(cat "$LOGS/body")"
get /api/projects/compat/keys
grep -q '"runsPerMinute":60' "$LOGS/body" || fail "keys: no limits: $(cat "$LOGS/body")"
grep -q '"budgetState":"soft"' "$LOGS/body" || fail "keys: no budget state: $(cat "$LOGS/body")"
get '/api/projects/compat/usage?by=serve_key'
grep -q "\"id\":\"$KEY\"" "$LOGS/body" || fail "By caller: no key row: $(cat "$LOGS/body")"
stop
echo "== 4. migrate --down-to 0010 (dump first)"
(cd "$W/console/server" && DATABASE_URL=$URL PG_DUMP=${PG_DUMP:-pg_dump} node --import tsx bin/steward-console.ts migrate --down-to 0010 --dump-to "$LOGS") || fail "down failed"
[ "$(sql 'SELECT max(id) FROM schema_migrations')" = 10 ] || fail "not at 0010 after down"
[ "$(sql "SELECT count(*) FROM audit_log WHERE action = 'migrated_down'")" = 1 ] || fail "audit rows"
audit=$(sql "SELECT detail->>'from' || ' ' || (detail->>'to') || ' ' || (detail->'reverted')::text FROM audit_log WHERE action = 'migrated_down'")
[ "$audit" = '0011 0010 ["0011_serve_callers"]' ] || fail "audit: $audit"
[ "$(sql "SELECT (detail->'droppedKeyLimits')::text FROM audit_log WHERE action = 'migrated_down'")" = "[\"compat/$KEY\"]" ] || fail "droppedKeyLimits"
for t in usage spans webhook_deliveries; do
  [ "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_name = '$t' AND column_name = 'serve_key_id'")" = 0 ] || fail "$t.serve_key_id"
done
[ "$(sql "SELECT count(*) FROM information_schema.columns WHERE table_name = 'project_keys' AND column_name IN ('budget_soft_usd', 'budget_hard_usd', 'runs_per_minute', 'concurrent_runs')")" = 0 ] || fail "limits columns"
[ -z "$(sql "SELECT to_regclass('serve_key_alerts')")" ] || fail "alerts table"
[ "$(sql "SELECT count(*) FROM spans WHERE kind = 'run'") $(sql "SELECT count(*) FROM usage") $(sql "SELECT count(*) FROM project_keys WHERE id = '$KEY' AND scope = 'serve'")" = "2 2 1" ] || fail "rows"
ls "$LOGS"/*.dump >/dev/null 2>&1 && echo "dump written first: $(ls "$LOGS" | grep dump)"
echo "rehearsal: OK (steps 1, 2, 4; db $DB)"
