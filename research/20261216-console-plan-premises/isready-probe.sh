#!/bin/sh
# Probe (r3, re-review N4): during the official image's init phase the temporary server listens on the unix socket
# only (docker-entrypoint.sh starts it with listen_addresses=''). Model: start a second scratch server the same
# way and ask pg_isready both ways. Then: which error codes does a client get while the role does not exist yet /
# the password is not set yet (the codes the Console's boot retry must also retry)?
# Usage: sh isready-probe.sh <server_bin_dir> <libpq_bin_dir> <workdir> <running_tcp_port>
set -u
SB=$1; LB=$2; W=$3; TCPPORT=$4
D=$W/pgdata-init; rm -rf "$D"
"$SB/initdb" -D "$D" -U postgres --auth=trust -E UTF8 --no-locale >/dev/null 2>&1
P=$((39100 + $$ % 500))
"$SB/pg_ctl" -D "$D" -o "-p $P -k $D -c listen_addresses=''" -l "$W/pg-init.log" start -w >/dev/null
"$LB/pg_isready" -h "$D" -p $P -U steward_console -d steward; echo "socket-only server, pg_isready on the socket: exit $?"
"$LB/pg_isready" -h 127.0.0.1 -p $P -U steward_console -d steward; echo "socket-only server, pg_isready -h 127.0.0.1: exit $?"
"$SB/pg_ctl" -D "$D" stop -m fast >/dev/null; rm -rf "$D"
# error codes on the running scram cluster
PGHOST=127.0.0.1 PGPORT=$TCPPORT PGPASSWORD=x "$LB/psql" -X -U no_such_role -d postgres -c 'select 1' 2>&1 | head -1 | sed 's/^/role missing: /'
PGHOST=127.0.0.1 PGPORT=$TCPPORT PGPASSWORD=wrong "$LB/psql" -X -U postgres -d postgres -c 'select 1' 2>&1 | head -1 | sed 's/^/wrong password: /'
