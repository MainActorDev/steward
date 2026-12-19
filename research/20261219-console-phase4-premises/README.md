# Phase-4 plan premises — the author's probes

Evidence for `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md` (r1–r4), read against `main` @ `2f0dc52`.
Every probe is **a model of the seam, not the seam**, unless its row says it runs the real code. The reviewer's
replays and own probes live in `review-replays/` with their own README and manifest.

## Setup used

- Node 24.20.0 (nvm) unless a row names other versions (24.12.0, 26.3.0 for the regex and worker probes).
- PostgreSQL 17.7 (Homebrew binaries), a throwaway cluster: `initdb -U postgres --auth=trust`, started in the
  background with `pg_ctl -o "-p <port> -k <dir> -c listen_addresses=127.0.0.1" -w -t 60 start`, removed afterwards.
- `<repo>` = the steward checkout (with `pnpm install` done); `<pg>` = `postgres://postgres@127.0.0.1:<port>/postgres`;
  `<pg17 bin>` = the directory holding PostgreSQL 17's `pg_dump` and `psql`.
- Commands run with this folder as the working directory unless the row says `<repo>`.

## Integrity

`MANIFEST.sha256` holds the sha256 of every file in this folder outside `review-replays/`, this README included.
Check it with `shasum -a 256 -c MANIFEST.sha256` (or `sha256sum -c MANIFEST.sha256`).

## Commands

| Probe | What it checks | Command | Output |
|---|---|---|---|
| p1 | the interceptor seams: an allow-only capture hook adds `decisions` notes; a throwing one denies (real `runLoop`) | from `<repo>`: `node --import tsx research/20261219-console-phase4-premises/p1-seams-probe.mts <repo>` | `out/p1-seams.txt` |
| p3 | the built-in redaction classes: planted secrets, false positives, cost; mutations of the card check and the PEM end | `node p3-redact-builtins-probe.mjs none`, `… no-card-check`, `… no-private-key-eof` | `out/p3-redact.none.txt`, `out/p3-redact.no-card-check.txt`, `out/p3-redact.no-private-key-eof.txt` |
| p4 | V8's linear regex engine for admin rules (flag, run-time flag, refused syntax, cost) | `node p4-linear-regex-probe.mjs plain`, `node p4-linear-regex-probe.mjs runtime`, `node --enable-experimental-regexp-engine p4-linear-regex-probe.mjs flag`, each on Node 24.12.0, 24.20.0 and 26.3.0 | `out/p4-linear-regex.txt` |
| p5 | project rules in a worker thread with a deadline; a fresh worker after a timeout | `node p5-worker-redact-probe.mjs` on Node 24.12.0 and 24.20.0 | `out/p5-worker-redact.txt` |
| p6 | the planned `content` table at the owner's volume (seed, reads, deletes, retention, ingest) | `node p6-content-bench.mjs <repo> <pg url of an empty database> 1` | `out/p6-content-bench.scale1.txt` |
| p7 | which fields the **real 0.1.0 server** stores, fails (503) or changes when they hold U+0000 or a lone surrogate; the 4.0b split model (refuse / sanitise / block ignored); a batch of one poisoned and 50 valid events | r3: `PATH=<pg17 bin>:$PATH node p7-poison-fields-probe.mjs <repo> <pg>` as it stood at r3; r4: the same command with the file as it is now (split model, paced posts, fresh key for the batch case) | `out/p7-poison-fields.v24.20.txt` (r3), `out/p7-poison-fields.r4.v24.20.txt` (r4) |
| p8 | what PostgreSQL 17's own log quotes on failed statements, with the default settings and with D18's settings | `node p8-pg-log-probe.mjs <repo> <pg> <that cluster's log file>` | `out/p8-pg-log.txt` |
| p9 | the r3 redaction scheduler model: pool, per-project FIFO, budget, queue cap, and three mutations | `node p9-scheduler-probe.mjs planned`, `… single-shared-fifo`, `… shared-fifo-no-budget`, `… no-project-limit` (Node 24.20.0 and 26.3.0) | `out/p9-scheduler.txt`; the planned mode alone on 24.20.0: `out/p9-scheduler.v24.20.txt` |
| p9b | the r4 scheduler model with any number of bad projects: reserved worker, clean projects first, blame | `node p9b-scheduler-n-bad-probe.mjs reserve <1\|2\|3\|4> 2`, `… reserve 2 3`, `… no-reserve 2 2`, `… cap-below-deadline 2 2`, `… round-robin 3 2`, `… blame-holders 1 2` (Node 24.20.0 and 26.3.0) | `out/p9b-scheduler-n-bad.txt` |
| p10 | the D5 window rule (redact on the original window, store nothing from its last M units) with the reviewer's r5 shapes; the marker guard | `node p10-window-cut-probe.mjs p3-redact-builtins-probe.mjs none`, `… cut-at-window-edge`, `… no-marker-guard` | r3: `out/p10-window-cut.txt`; r4 (constructed no-whitespace marker input): `out/p10-window-cut.r4.v24.20.txt` |
| p11 | model-input capture by position vs by count, on the real `runLoop`, with a trimming interceptor and a 30-turn chat | from `<repo>`: `node --import tsx research/20261219-console-phase4-premises/p11-delta-probe.mts <repo> none`, then `… counter` | `out/p11-delta.txt` |

Each probe finishes in under a minute. p7 starts the real 0.1.0 Console server from `<repo>/console/server` on a free
port with jobs and logins off (`STEWARD_CONSOLE_JOBS=off`, `STEWARD_CONSOLE_LOGINS=off`) and its own database. p6, p7
and p8 need the PostgreSQL 17 cluster above; p8 needs a superuser URL because it changes the logging settings.
