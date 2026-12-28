#!/usr/bin/env bash
# The steward serve image smoke test (serve plan §12f, S6). Runs on every pull request against the local build and,
# in serve-image.yml's verify job, against the published digest:
#   serve/smoke.sh <image>                  e.g. steward-serve:local, or ghcr.io/mainactordev/steward-serve@sha256:<digest>
#   STEWARD_SMOKE_DIGEST=sha256:<digest>    (verify) the containers must run that digest, pulled by it
# What it proves, each step on a fresh container:
#   1. without a key the image refuses to start: it binds 0.0.0.0, so auth is required (SERVE_OPEN_BIND)
#   2. the JSON config at /etc/steward/steward-serve.json and a volume at /data: PID 1 is tini, its one child is node
#      on the bin (no npm, npx or shell between them, PR #83), both as the non-root user node; /healthz, /readyz, auth,
#      one run against the config's mock model; `docker stop` → exit 0 and "steward serve: stopped"; restarted on the
#      same volume, the run is still there
#   3. an entry file mounted under /app/agents/ (imports @mainactordev/steward by name), a model call in flight at
#      `docker stop`: serve drains it (the stop waits for the run, exit 0) and the run is `succeeded` after a restart
#   4. the same with STEWARD_SERVE_DRAIN_MS=1000 and a 30 s call: the run is stopped, exit 0, and it is `interrupted`
#      (resumable) after a restart
# Needs docker, curl-free: the HTTP checks are serve/smoke-checks.mjs on the runner's node. Always removes what it made.
# Every docker and node call has a timeout (S6 review L1), so a regression fails in seconds instead of holding the job
# until its timeout-minutes: STEWARD_SMOKE_RUN_TIMEOUT (default 60 s) bounds step 1's foreground run.
set -Eeuo pipefail
IMAGE=${1:?usage: serve/smoke.sh <image ref>}
here=$(cd "$(dirname "$0")" && pwd)
port=${STEWARD_SMOKE_PORT:-18787}
name=steward-serve-smoke-$$
key=$(openssl rand -hex 32)
export SMOKE_BASE="http://127.0.0.1:$port" SMOKE_KEY="$key"
CONFIG="$here/smoke/steward-serve.json"
ENTRY="$here/smoke/agents.ts"
run_timeout=${STEWARD_SMOKE_RUN_TIMEOUT:-60}
# dk <seconds> <docker args…>: docker with a deadline (exit 124 when it passes)
dk() { local t=$1; shift; timeout "$t" docker "$@"; }
step() { printf '\n==> %s\n' "$*"; }
current=
fail() {
  printf '\nSMOKE FAILED: %s\n' "$*" >&2
  [ -n "$current" ] && dk 30 logs "$current" 2>&1 | tail -n 60 >&2 || true
  exit 1
}
cleanup() {
  for c in "$name-nokey" "$name-a" "$name-b" "$name-c"; do dk 60 rm -f "$c" >/dev/null 2>&1 || true; done
  for v in "$name-a" "$name-b" "$name-c"; do dk 30 volume rm -f "$v" >/dev/null 2>&1 || true; done
}
trap cleanup EXIT
# smoke-checks.mjs bounds each request (70 s) and `ready` (60 s) itself; 150 s is the outer net
checks() { timeout 150 node "$here/smoke-checks.mjs" "$@" || fail "smoke-checks $*"; }

# start <name> <volume> [docker run options…] -- [command…]: a detached container on $port with the key and the volume
start() {
  local c=$1 v=$2; shift 2
  local opts=()
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do opts+=("$1"); shift; done
  [ "${1:-}" = -- ] && shift
  current=$c
  dk 120 run -d --name "$c" -p "127.0.0.1:$port:8787" -e STEWARD_SERVE_KEY="$key" -v "$v:/data" ${opts[@]+"${opts[@]}"} "$IMAGE" "$@" >/dev/null
  checks ready
}

# stop_clean <name> <max seconds> [min seconds]: docker stop (SIGTERM, 45 s grace) → exit 0 and "stopped", timed
stop_clean() {
  local c=$1 max=$2 min=${3:-0} t0 t1 code oom
  t0=$(date +%s)
  dk 90 stop -t 45 "$c" >/dev/null || fail "$c: docker stop did not return within 90 s"
  t1=$(date +%s)
  code=$(dk 30 inspect -f '{{.State.ExitCode}}' "$c")
  oom=$(dk 30 inspect -f '{{.State.OOMKilled}}' "$c")
  echo "$c: stopped in $((t1 - t0)) s, exit code $code"
  [ "$code" = 0 ] || fail "$c: exit code $code after docker stop (143 = killed by SIGTERM, 137 = SIGKILL after the grace period)"
  [ "$oom" = false ] || fail "$c: OOM-killed"
  grep -q 'steward serve: stopped' <<<"$(dk 30 logs "$c" 2>&1)" || fail "$c: no 'steward serve: stopped' line"
  [ $((t1 - t0)) -le "$max" ] || fail "$c: the stop took $((t1 - t0)) s (max $max)"
  [ $((t1 - t0)) -ge "$min" ] || fail "$c: the stop took $((t1 - t0)) s: it did not wait for the running run (min $min)"
}

run_id() { sed -n 's/^run-id //p' | tail -n 1; }

step "1. no key: the image refuses to start (it binds 0.0.0.0)"
current="$name-nokey"
set +e
out=$(dk "$run_timeout" run --name "$name-nokey" -v "$CONFIG:/etc/steward/steward-serve.json:ro" "$IMAGE" 2>&1); rc=$?
set -e
echo "$out" | tail -n 3
[ "$rc" != 124 ] || fail "started without a key (still running after $run_timeout s)"
[ "$rc" != 0 ] || fail "started without a key"
grep -q SERVE_OPEN_BIND <<<"$out" || fail "no SERVE_OPEN_BIND refusal"

step "2. the JSON config and a volume"
dk 30 volume create "$name-a" >/dev/null
start "$name-a" "$name-a" -v "$CONFIG:/etc/steward/steward-serve.json:ro"
if [ -n "${STEWARD_SMOKE_DIGEST:-}" ]; then
  case "$IMAGE" in *@"$STEWARD_SMOKE_DIGEST") ;; *) fail "$IMAGE is not pinned to the published digest $STEWARD_SMOKE_DIGEST" ;; esac
  digests=$(dk 30 image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$(dk 30 inspect -f '{{.Image}}' "$name-a")")
  grep -qxF "${IMAGE%@*}@$STEWARD_SMOKE_DIGEST" <<<"$digests" || fail "the container's image does not carry $STEWARD_SMOKE_DIGEST (it has: $digests)"
  echo "runs ${IMAGE%@*}@$STEWARD_SMOKE_DIGEST"
fi
# the process tree from /proc (the slim image has no ps): PID 1 and its children, with their uid
# shellcheck disable=SC2016 # the single quotes hold JavaScript (template literals), not shell expressions
tree=$(dk 60 exec "$name-a" node -e '
  const fs = require("node:fs");
  for (const p of fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      const st = fs.readFileSync(`/proc/${p}/stat`, "utf8");
      const ppid = st.slice(st.lastIndexOf(")") + 2).split(" ")[1];
      const uid = /^Uid:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${p}/status`, "utf8"))[1];
      const cmd = fs.readFileSync(`/proc/${p}/cmdline`, "utf8").split("\0").filter(Boolean).join(" ");
      if (p === "1") console.log(`pid1 ${uid} ${cmd}`); else if (ppid === "1") console.log(`child ${uid} ${cmd}`);
    } catch {}
  }')
echo "$tree"
grep -qxF 'pid1 1000 /usr/bin/tini -- node /app/dist/bin/steward.js serve --config /etc/steward/steward-serve.json' <<<"$tree" || fail "PID 1 is not tini running the bin as uid 1000"
[ "$(grep -c '^child ' <<<"$tree")" = 1 ] || fail "PID 1 should have exactly one child"
grep -qxF 'child 1000 node /app/dist/bin/steward.js serve --config /etc/steward/steward-serve.json' <<<"$tree" || fail "tini's child is not node on the bin as uid 1000"
id=$(checks basic echo mock:fast | tee /dev/stderr | run_id)
[ -n "$id" ] || fail "no run id"
stop_clean "$name-a" 40
dk 60 start "$name-a" >/dev/null
checks ready
checks run "$id" succeeded
stop_clean "$name-a" 40

step "3. an entry file under /app/agents/; a model call in flight at docker stop: the drain lets it finish"
dk 30 volume create "$name-b" >/dev/null
start "$name-b" "$name-b" -v "$ENTRY:/app/agents/smoke.ts:ro" -e SMOKE_MODEL_DELAY_MS=5000 -- serve /app/agents/smoke.ts
id=$(checks background slow | tee /dev/stderr | run_id)
[ -n "$id" ] || fail "no run id"
sleep 1
stop_clean "$name-b" 40 3
dk 60 start "$name-b" >/dev/null
checks ready
checks run "$id" succeeded
stop_clean "$name-b" 40

step "4. STEWARD_SERVE_DRAIN_MS=1000 and a 30 s model call: the run is stopped and stored interrupted"
dk 30 volume create "$name-c" >/dev/null
start "$name-c" "$name-c" -v "$ENTRY:/app/agents/smoke.ts:ro" -e SMOKE_MODEL_DELAY_MS=30000 -e STEWARD_SERVE_DRAIN_MS=1000 -- serve /app/agents/smoke.ts
id=$(checks background slow | tee /dev/stderr | run_id)
[ -n "$id" ] || fail "no run id"
sleep 1
stop_clean "$name-c" 15
dk 60 start "$name-c" >/dev/null
checks ready
checks run "$id" interrupted
grep -q '1 interrupted' <<<"$(dk 30 logs "$name-c" 2>&1)" || fail "no restart line counting the interrupted run"
stop_clean "$name-c" 40

printf '\nSMOKE OK: %s\n' "$IMAGE"
