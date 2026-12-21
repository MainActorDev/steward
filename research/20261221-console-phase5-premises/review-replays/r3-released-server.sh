#!/bin/bash
# r3 (reviewer): (1) replay p6b against a running Console 0.2.0 (main @ 2207b45; `git diff console-v0.2.0 2207b45 --
# console/server/src console/server/migrations` is empty), Node 24.24, own database rv5_p6b on the embedded PG 17;
# (2) the plan's §17 rollback claim: mark a migration 0006 as applied (what 0.3.0 would leave behind) and restart 0.2.0.
# usage: bash r3-released-server.sh <repo root> <out dir>   (PG already running on 127.0.0.1:55432)
set -u
REPO=$1; OUT=$2; PSQL=/opt/homebrew/opt/libpq/bin/psql; NODE=$HOME/.nvm/versions/node/v24.24.0/bin/node
PQ() { timeout 30 "$PSQL" -h 127.0.0.1 -p 55432 -U postgres "$@"; }
PQ -qc "DROP DATABASE IF EXISTS rv5_p6b" && PQ -qc "CREATE DATABASE rv5_p6b"
PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
start() { (cd "$REPO/console/server" && DATABASE_URL=postgres://postgres@127.0.0.1:55432/rv5_p6b STEWARD_CONSOLE_HOST=127.0.0.1 STEWARD_CONSOLE_PORT=$PORT \
  STEWARD_CONSOLE_LOGINS=off STEWARD_CONSOLE_JOBS=off STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP=1 exec "$NODE" --import tsx bin/steward-console.ts serve) > "$1" 2>&1 & echo $!; }
ready() { for i in $(seq 1 60); do curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && return 0; curl -sS -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && return 0; sleep 0.5; done; return 1; }
PID=$(start "$OUT/r3-server-0.2.0.log"); if ready; then echo "server up on a free port"; else echo "server NOT ready"; fi
timeout 60 "$NODE" "$REPO/research/20261221-console-phase5-premises/p6b-route-client.mjs" "http://127.0.0.1:$PORT" "$REPO/contracts/events/v1/denied.jsonl" > "$OUT/p6b-route.v24.24.txt" 2>&1
PQ -d rv5_p6b -c "SELECT kind, name, status, error_code, attrs FROM spans WHERE project_id='p5' ORDER BY trace_id, kind DESC, status" -c "SELECT model, priced, cost_usd FROM usage WHERE project_id='p5'" > "$OUT/p6b-route-rows.v24.24.txt" 2>&1
SECRET_SEEN=$(grep -c 'stw_' "$OUT/r3-server-0.2.0.log"); echo "server log lines containing a stw_ key: $SECRET_SEEN"
kill $PID; wait $PID 2>/dev/null
echo "--- rollback: record 0006 as applied, restart 0.2.0"
PQ -d rv5_p6b -c "SELECT max(id) AS newest_applied FROM schema_migrations" -qc "INSERT INTO schema_migrations (id, name) VALUES (6, '0006_budgets_webhooks.sql')"
PID=$(start "$OUT/r3-server-0.2.0-after-0006.log"); sleep 6
if kill -0 $PID 2>/dev/null; then echo "0.2.0 is still running on a database with 0006"; kill $PID; wait $PID 2>/dev/null; else echo "0.2.0 exited"; fi
grep -o 'DB_NEWER_THAN_CODE[^"]*' "$OUT/r3-server-0.2.0-after-0006.log" | head -2
