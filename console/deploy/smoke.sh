#!/usr/bin/env bash
# Compose smoke test (plan 20261216T045901Z-butler-console-v1, §5.11 done-when 6). Runs in CI on a fresh volume:
# generates both passwords, starts caddy + console + postgres with DOMAIN=localhost, and checks each promise of the
# install. It always ends with `docker compose down -v` and prints the services' logs when a step fails.
#   STEWARD_CONSOLE_IMAGE  the image under test (required): steward-console:local after a local build (the `console`
#                          job of every pull request), or ghcr.io/mainactordev/steward-console@sha256:<digest>
#   STEWARD_SMOKE_DIGEST   the published digest (the image workflow's verify job, phase-3 plan §12.2-1): the running
#                          console must be that digest, pulled by it, not a tag or a local build
# Locally, from the repo root with Docker up:
#   docker build -f console/deploy/Dockerfile -t steward-console:local . && STEWARD_CONSOLE_IMAGE=steward-console:local bash console/deploy/smoke.sh
set -Eeuo pipefail
: "${STEWARD_CONSOLE_IMAGE:?set STEWARD_CONSOLE_IMAGE to the image under test (steward-console:local or ghcr.io/…@sha256:<digest>)}"
export STEWARD_CONSOLE_IMAGE
cd "$(dirname "$0")"
export COMPOSE_PROJECT_NAME=steward-smoke
step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nSMOKE FAILED: %s\n' "$*" >&2; docker compose logs --no-color --tail=200 || true; exit 1; }
smoke_tmp=$(mktemp -d)
cleanup() { docker compose down -v --remove-orphans >/dev/null 2>&1 || true; rm -f .env console.env; rm -rf "$smoke_tmp"; }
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

step "start on a fresh volume: $STEWARD_CONSOLE_IMAGE"
docker compose up -d --no-build
wait_healthy postgres 120
wait_healthy console 120

step "the console runs the image under test"
cid=$(docker compose ps -q console)
ran=$(docker inspect -f '{{.Config.Image}}' "$cid")
[ "$ran" = "$STEWARD_CONSOLE_IMAGE" ] || fail "the console runs $ran, not $STEWARD_CONSOLE_IMAGE"
if [ -n "${STEWARD_SMOKE_DIGEST:-}" ]; then
  case "$STEWARD_CONSOLE_IMAGE" in
    *@"$STEWARD_SMOKE_DIGEST") ;;
    *) fail "STEWARD_CONSOLE_IMAGE=$STEWARD_CONSOLE_IMAGE is not pinned to the published digest $STEWARD_SMOKE_DIGEST" ;;
  esac
  repo=${STEWARD_CONSOLE_IMAGE%@*}
  digests=$(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$(docker inspect -f '{{.Image}}' "$cid")")
  grep -qxF "$repo@$STEWARD_SMOKE_DIGEST" <<<"$digests" || fail "the console's image does not carry the repo digest $repo@$STEWARD_SMOKE_DIGEST (it has: $digests)"
  echo "console runs $repo@$STEWARD_SMOKE_DIGEST"
fi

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
if grep -q '28P01' <<<"$(docker compose logs --no-color console)"; then fail "the console retried 28P01: postgres reported healthy before the init script finished"; fi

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

step "stage 4.2: first use (claim, sign in, project with content on, key); one content item posted and read back redacted"
# The latest token: every boot (the SIGKILL restart above too) issues a new one and the old one stops working.
# SMOKE_BASE and SMOKE_CLAIM_TOKEN run this step against a Console started without Docker; by default it is Compose's.
base=${SMOKE_BASE:-https://localhost:18443}
claim=${SMOKE_CLAIM_TOKEN:-$(docker compose logs --no-color console | sed -n 's/.*STEWARD CONSOLE CLAIM TOKEN: \([^ ]*\).*/\1/p' | tail -n 1)}
[ -n "$claim" ] || fail "no claim token in the console's log"
out=$smoke_tmp/out
api() { curl -ks -o "$out" -w '%{http_code}' -b "$smoke_tmp/jar" -c "$smoke_tmp/jar" -H 'content-type: application/json' -H 'sec-fetch-site: same-origin' "$@"; }
pw=$(openssl rand -hex 16)
c=$(api -d "$(jq -n --arg t "$claim" --arg p "$pw" '{token: $t, email: "admin@example.com", name: "Smoke", password: $p}')" "$base/api/auth/setup")
[ "$c" = 201 ] || fail "claim: $c $(cat "$out")"
c=$(api -d "$(jq -n --arg p "$pw" '{email: "admin@example.com", password: $p}')" "$base/api/auth/login")
[ "$c" = 200 ] || fail "sign-in: $c $(cat "$out")"
c=$(api -d '{"id":"smoke","name":"Smoke"}' "$base/api/projects")
[ "$c" = 201 ] || fail "create project: $c $(cat "$out")"
c=$(api -X PATCH -d '{"contentEnabled":true}' "$base/api/projects/smoke")
[ "$c" = 200 ] && jq -e '.project.contentEnabled == true' "$out" >/dev/null || fail "content on: $c $(cat "$out")"
c=$(api -d '{"label":"smoke"}' "$base/api/projects/smoke/keys")
[ "$c" = 201 ] || fail "create key: $c"
key=$(jq -r .secret "$out")
# one run span carrying one content item; the planted value is a fake key the built-in api_key class must catch
run=$(openssl rand -hex 8)
planted="sk-ant-$(openssl rand -hex 16)"
jq -n --arg r "$run" --arg tr "$(openssl rand -hex 16)" --arg s "use $planted here" --argjson ts "$(($(date +%s) * 1000))" \
  '{v: 1, ts: $ts, projectId: "smoke", traceId: $tr, spanId: $r, runId: $r} as $b
   | {events: [$b + {type: "run.start", name: "agent.run"}, $b + {type: "run.end", name: "agent.run", ms: 5, status: "ok", hops: 1}],
      content: [$b + {type: "content", kind: "model.output", seq: 0, role: "assistant", text: $s, bytes: ($s | utf8bytelength), truncated: false, redactions: 0, sanitized: 0}]}' > "$smoke_tmp/body"
c=$(curl -ks -o "$out" -w '%{http_code}' -H 'content-type: application/json' -H "authorization: Bearer $key" --data-binary "@$smoke_tmp/body" "$base/v1/events")
[ "$c" = 200 ] && jq -e '.accepted == 2 and .rejected == [] and .contentRejected == [] and .content == "on"' "$out" >/dev/null || fail "ingest ack: $c $(cat "$out")"
c=$(api "$base/api/projects/smoke/spans/$run/content")
[ "$c" = 200 ] || fail "content read: $c"
if grep -qF "$planted" "$out"; then fail "the content read returned the planted secret unredacted"; fi
jq -e '.state == "shown" and (.items | length) == 1 and .items[0].text == "use [REDACTED:api_key] here"' "$out" >/dev/null || fail "content read: no [REDACTED:api_key] marker (state $(jq -r .state "$out"))"
echo "content item stored and read back as: $(jq -r '.items[0].text' "$out")"

step "all checks passed"
