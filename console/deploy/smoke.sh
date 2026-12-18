#!/usr/bin/env bash
# Compose smoke test (plan 20261216T045901Z-butler-console-v1, §5.11 done-when 6). Runs in CI (the `console` job) on a
# fresh volume: generates both passwords, starts caddy + console + postgres with DOMAIN=localhost, and checks each
# promise of the install. Run it locally from the repo root with Docker up: bash console/deploy/smoke.sh
# It always ends with `docker compose down -v` and prints the services' logs when a step fails.
set -Eeuo pipefail
cd "$(dirname "$0")"
export COMPOSE_PROJECT_NAME=steward-smoke
step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nSMOKE FAILED: %s\n' "$*" >&2; docker compose logs --no-color --tail=200 || true; exit 1; }
cleanup() { docker compose down -v --remove-orphans >/dev/null 2>&1 || true; rm -f .env console.env; }
trap cleanup EXIT

# N3: hex passwords from openssl, as the runbook says; a fresh .env and console.env
DB_PW=$(openssl rand -hex 32)
# host ports 18080/18443, not 80/443: a CI runner can already hold 443 ("address already in use" seen once)
printf 'DOMAIN=localhost\nSTEWARD_HTTP_PORT=18080\nSTEWARD_HTTPS_PORT=18443\nSTEWARD_DB_PASSWORD=%s\nPOSTGRES_SUPERUSER_PASSWORD=%s\n' "$DB_PW" "$(openssl rand -hex 32)" > .env
cp console.env.example console.env

# wait_healthy <service> <seconds>
wait_healthy() {
  local id status t=0
  id=$(docker compose ps -q "$1")
  while [ "$t" -lt "$2" ]; do
    status=$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo missing)
    [ "$status" = healthy ] && { echo "$1 healthy after ${t}s"; return 0; }
    sleep 1; t=$((t + 1))
  done
  fail "$1 not healthy within $2 s (last status: $status)"
}

step "restart: unless-stopped on caddy, console and postgres (N5)"
cfg=$(docker compose config --format json)
for s in caddy console postgres; do
  r=$(jq -r --arg s "$s" '.services[$s].restart' <<<"$cfg")
  [ "$r" = unless-stopped ] || fail "service $s has restart: $r"
done

step "start on a fresh volume (image built by the previous CI step)"
docker compose up -d --no-build
wait_healthy postgres 120
wait_healthy console 120

step "HTTPS through Caddy: /readyz → 200"
code=0
for _ in $(seq 1 30); do
  code=$(curl -ks -o /dev/null -w '%{http_code}' https://localhost:18443/readyz || true)
  [ "$code" = 200 ] && break
  sleep 2
done
[ "$code" = 200 ] || fail "https://localhost:18443/readyz answered $code"

step "the claim token line appears once in the console's log"
n=$(docker compose logs --no-color console | grep -c 'STEWARD CONSOLE CLAIM TOKEN: ' || true)
[ "$n" = 1 ] || fail "claim token lines: $n"

step "N4: the console never waited on a missing role (no 28P01 retry in its boot log)"
if docker compose logs --no-color console | grep -q '28P01'; then fail "the console retried 28P01: postgres reported healthy before the init script finished"; fi

step "the Console's role: rolsuper f, rolcreatedb t; shared_buffers 1GB"
psql_console() { docker compose exec -T -e PGPASSWORD="$DB_PW" postgres psql -h 127.0.0.1 -U steward_console -d steward -tAX "$@"; }
role=$(psql_console -c "SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user")
[ "$role" = "f|t" ] || fail "role flags: $role"
sb=$(psql_console -c "SHOW shared_buffers")
[ "$sb" = 1GB ] || fail "shared_buffers: $sb"

step "N5: SIGKILL the console → restarted by Docker and healthy again within 60 s"
cid=$(docker compose ps -q console)
before=$(docker inspect -f '{{.RestartCount}}' "$cid")
# A real crash, not `docker compose kill`: Docker marks a container it was told to kill or stop as manually stopped
# and skips its restart policy, so the SIGKILL goes to the container's main process from the host.
pid=$(docker inspect -f '{{.State.Pid}}' "$cid")
if [ "$(id -u)" = 0 ]; then kill -KILL "$pid"; else sudo -n kill -KILL "$pid"; fi
t=0
while [ "$t" -lt 60 ]; do
  state=$(docker inspect -f '{{.RestartCount}} {{.State.Running}} {{.State.Health.Status}}' "$cid")
  [ "$state" = "$((before + 1)) true healthy" ] && break
  sleep 1; t=$((t + 1))
done
[ "$state" = "$((before + 1)) true healthy" ] || fail "after SIGKILL: restarts/running/health = $state (wanted $((before + 1)) true healthy)"
echo "console restarted and healthy after ${t}s"

step "stage 3.2: the web app through Caddy: / → 200 with one Content-Security-Policy, a hashed asset immutable"
hdr=$(curl -ks -D - -o /tmp/steward-smoke-index.html https://localhost:18443/ -H 'accept: text/html')
grep -q '^HTTP/[0-9.]* 200' <<<"$hdr" || fail "https://localhost:18443/ did not answer 200"
n=$(grep -ci '^content-security-policy:' <<<"$hdr" || true)
[ "$n" = 1 ] || fail "content-security-policy headers on /: $n (wanted exactly 1)"
grep -qi "^content-security-policy: default-src 'self'; base-uri 'none'" <<<"$hdr" || fail "unexpected CSP on /"
asset=$(grep -o '/assets/[^"]*\.js' /tmp/steward-smoke-index.html | head -n 1)
[ -n "$asset" ] || fail "no hashed asset referenced by index.html"
ahdr=$(curl -ks -D - -o /dev/null "https://localhost:18443$asset")
grep -qi '^cache-control: public, max-age=31536000, immutable' <<<"$ahdr" || fail "$asset is not immutable"
rm -f /tmp/steward-smoke-index.html

step "all checks passed"
