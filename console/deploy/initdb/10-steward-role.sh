#!/bin/sh
# Creates the Console's own database role on a fresh pgdata volume (E35): LOGIN CREATEDB NOSUPERUSER, owning the
# `steward` database. The official postgres image runs this once, as its superuser, before the server opens TCP.
# The password goes to psql as a variable (-v pw=...) and into the SQL as :'pw', which psql quotes as a literal; the
# SQL is fed on stdin through a quoted heredoc (<<'SQL'), so neither the shell nor psql's -c (which does not expand
# :'pw') ever builds the statement from the password text (N3, P1).
set -e

if [ -z "${STEWARD_DB_PASSWORD:-}" ]; then
  echo "10-steward-role.sh: STEWARD_DB_PASSWORD is not set (see console/deploy/.env.example)" >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname "${POSTGRES_DB:-postgres}" -v pw="$STEWARD_DB_PASSWORD" <<'SQL'
CREATE ROLE steward_console LOGIN CREATEDB NOSUPERUSER PASSWORD :'pw';
CREATE DATABASE steward OWNER steward_console;
SQL
