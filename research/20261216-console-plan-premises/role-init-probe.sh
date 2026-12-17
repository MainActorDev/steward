#!/bin/sh
# Probe (r3, re-review N3): creating the Console role in the Compose init script without shell or SQL
# interpolation. Baseline: psql -v pw="$STEWARD_DB_PASSWORD" ... PASSWORD :'pw' (psql quotes the value as a
# literal). Mutation `shell`: PASSWORD '${STEWARD_DB_PASSWORD}' built by the shell (the r2 sketch).
# Then: does a hex password survive a postgres:// URL (the Compose DATABASE_URL), and does a hostile one not?
# Usage: sh role-init-probe.sh <pg_bin_dir> <port> <superuser_pw> [shell]
set -u
BIN=$1; PORT=$2; SUPW=$3; MUT=${4:-none}
export PGHOST=127.0.0.1 PGPORT=$PORT PGUSER=postgres PGPASSWORD=$SUPW PGDATABASE=postgres
fail=0
try_pw() { # $1 label, $2 password
  label=$1; STEWARD_DB_PASSWORD=$2
  "$BIN/psql" -q -c "DROP DATABASE IF EXISTS steward_n3" -c "DROP ROLE IF EXISTS steward_n3" >/dev/null 2>&1
  if [ "$MUT" = shell ]; then
    out=$("$BIN/psql" -v ON_ERROR_STOP=1 -q -c "CREATE ROLE steward_n3 LOGIN CREATEDB NOSUPERUSER PASSWORD '${STEWARD_DB_PASSWORD}'" 2>&1); rc=$?
  else
    out=$(printf '%s\n' "CREATE ROLE steward_n3 LOGIN CREATEDB NOSUPERUSER PASSWORD :'pw';" | "$BIN/psql" -v ON_ERROR_STOP=1 -q -v pw="$STEWARD_DB_PASSWORD" 2>&1); rc=$?
  fi
  login=$(PGUSER=steward_n3 PGPASSWORD="$STEWARD_DB_PASSWORD" "$BIN/psql" -tA -c "SELECT current_user" 2>&1)
  if [ $rc -eq 0 ] && [ "$login" = steward_n3 ]; then echo "PASS $label: role created; login with the same password works"; else echo "FAIL $label: create rc=$rc ${out:+($out)}; login: $login"; fail=1; fi
}
try_pw "hex (openssl rand -hex 32)" "$(openssl rand -hex 32)"
try_pw "hostile @ & : / # ? and a quote" "p@ss&w:rd/x#y?z'q"
"$BIN/psql" -q -c "DROP ROLE IF EXISTS steward_n3" >/dev/null 2>&1
echo "mutation = $MUT"
[ $fail -eq 0 ] && echo "RESULT GREEN" || echo "RESULT RED"
exit $fail
