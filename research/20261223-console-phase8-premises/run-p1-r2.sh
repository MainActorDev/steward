#!/bin/sh
# runs p1 on the r2 draft under both Node versions (outputs in out/)
cd "$(dirname "$0")" || exit 1
for v in 24.24.0 24.12.0; do
  DRAFT=draft-0009-r2.sql timeout 300 "$NODE_ROOT/v$v/bin/node" p1-evals-sql.mjs > "out/p1-evals-sql-r2.v${v%.0}.txt" 2>&1
  echo "$v exit $?"
done
