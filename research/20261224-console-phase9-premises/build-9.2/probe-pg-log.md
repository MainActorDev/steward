# Probe: OTLP planted values and the PostgreSQL server log (stage 9.2, local evidence)

Evidence for `console/server/test/otlp-leaks.test.ts` (whose CI proof is a trigger recording the
`log_parameter_max_length_on_error` the writer's INSERT runs with). This probe reads the real server log of the local
scratch cluster, which CI cannot do. Not a committed test.

## Setup

- PostgreSQL 17 scratch cluster started with `pg_ctl -D <pgdata> -o "-p 55432" -l <pg.log> -w start` (server log =
  stderr to `<pg.log>`), Node 24.24.0, the branch at the commit that adds this file.
- Settings of that cluster (`SELECT name, setting, source FROM pg_settings …`), all at their defaults:

| Setting | Value | Source |
|---|---|---|
| `log_statement` | `none` | default |
| `log_min_duration_statement` | `-1` | default |
| `log_min_duration_sample` | `-1` | default |
| `log_transaction_sample_rate` | `0` | default |
| `log_min_error_statement` | `error` | default |
| `log_parameter_max_length_on_error` | `0` | default |
| `log_parameter_max_length` | `-1` | default |
| `log_destination` / `logging_collector` | `stderr` / `off` | default |

## Method

A throw-away Vitest file (deleted after the run) on a fresh `b92_…` database:

1. `CREATE TRIGGER … BEFORE INSERT ON spans FOR EACH ROW EXECUTE FUNCTION b92_fail()` where `b92_fail()` does
   `RAISE EXCEPTION 'b92 probe: forced failure'`, so the OTLP writer's INSERT fails.
2. `POST /otlp/v1/traces` (JSON, a real key) with one span carrying a planted value `PLANTED<20 hex>` in the span
   name, `session.id`, `server.address` (an allow-listed attribute, so it reaches the INSERT's `jsonb` parameter) and
   the resource's `service.name`.
3. Positive control on the same database: a session with `SET log_parameter_max_length_on_error = -1` runs a failing
   parameterised `INSERT INTO spans … VALUES (…, $2, …)` with `$2 = CONTROL<20 hex>`.
4. The new lines of `<pg.log>` (from before step 1 to after step 3) are searched for both values:
   `grep -c "$PLANTED" new-lines.txt`, `grep -c "$CONTROL" new-lines.txt`.

## Result (2026-12-25)

- The OTLP request answered `503` (Status 14; the database error is not the client's fault) and stored nothing.
- 15 new log lines. **Planted value: 0 hits.** **Control value: 1 hit.**
- The OTLP failure logged `ERROR: b92 probe: forced failure`, the trigger `CONTEXT` and the `STATEMENT` text (the
  INSERT with `$1 … $14` placeholders, no values). The control failure logged the same, plus
  `CONTEXT: … unnamed portal with parameters: $1 = 'cdcd…', $2 = '<CONTROL>'` — so the grep does find a parameter
  value when PostgreSQL logs one, and the writer's `SET LOCAL log_parameter_max_length_on_error = 0` keeps it out.

## Non-error paths

With the settings above nothing logs a successful statement, so no parameter reaches the log on a non-error path.
**But** an operator who turns on statement logging — `log_statement = 'all'` or `'mod'`, `log_min_duration_statement`
≥ 0 (slow-query logging), `log_min_duration_sample` with a sample rate, or `log_transaction_sample_rate` > 0 — gets
bind parameters logged in full, because `log_parameter_max_length` defaults to `-1` (unlimited). That setting is
superuser-only (`PGC_SUSET`), so the Console's own role cannot `SET LOCAL` it the way it does the `_on_error`
setting. This is the same for the released `/v1/events` writer. The operator-side fix is
`log_parameter_max_length = 0` (or a short limit) whenever statement logging is on; `docs/console.md` should say so
(chunk F).
