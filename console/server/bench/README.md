# Console benches

## `ingest.ts` (phase 1, design Q1)

`STEWARD_TEST_PG=postgres://… node --import tsx bench/ingest.ts [batches=200] [batchSize=200]` — the ingest route
in-process on a throwaway database; target ack p99 ≤ 500 ms for a 200-event batch.

## `a2.ts` — A2: reads, ingest and live on a year of data (phase-3 plan §13)

```bash
STEWARD_TEST_PG=postgres://postgres@127.0.0.1:5432/postgres \
  pnpm --filter @mainactordev/steward-console-server bench:a2 --seed full      # or: steward-console bench a2 --seed full
```

`STEWARD_TEST_PG` (or `STEWARD_BENCH_PG`) is a role that may `CREATE DATABASE`. The bench creates `steward_a2_<random>`,
migrates it, seeds it with `seed.sql` (`full`: 10 projects `bench-00`…`bench-09`, one year, ~36,500 top-level runs,
~1.54 M spans, ~0.52 M usage rows; `small`: one project, 30 days) and one member user whose random password lives only
in the bench's memory, then starts the real server as a child process and measures it through HTTP with that member's
session. It drops the database at the end (`--keep` keeps it; `--database-url <url>` reuses a seeded one).

The child never sees the parent's environment (`a2-child-env.ts`): it gets the scratch `DATABASE_URL`,
`STEWARD_CONSOLE_JOBS=off`, `STEWARD_CONSOLE_LOGINS=on`, `STEWARD_CONSOLE_HOST=127.0.0.1`, a fixed free port and a
public URL equal to that origin, and **no** `STEWARD_CONSOLE_BACKUP_DIR`; a guard checks this right before the spawn,
and the bench refuses a database holding a project whose id does not start with `bench-`. So it is safe to run inside
the Console's container (where `/backups` is set): it cannot write or prune production dumps, and it starts no job.

Options: `--requests` per read route (200), `--concurrency` (4), `--ingest-batches` (200 × 200 events),
`--streams` (200 live streams), `--live-batches` (100, at 10/s), `--out <dir>` (default: a temp directory),
`--slack <n>` (multiplies every latency target; default 1).

Output: `a2.json` and `a2.md` — per route p50/p95/p99/max and errors, ingest ack percentiles, live ack-to-receive
percentiles with missing/dropped streams, the child's RSS (max, end), PostgreSQL version and `shared_buffers`, CPU,
Node; and a targets table. Exit code 1 when a target is missed.

Targets: runs page p95 ≤ 300 ms; trace p95 ≤ 500 ms; every other read p95 ≤ 300 ms; ingest ack p99 ≤ 500 ms; live
publish-to-receive p95 ≤ 1 s with 200 streams; 0 errors. Live latency is measured from the batch's ack (the publish
happens after the commit, before the ack is written) to the stream's `runs` message; each stream coalesces to one
message per second, so up to ~1 s of it is the coalescing window by design.

Nightly in CI (`.github/workflows/console-a2.yml`, 03:17 UTC and on demand): the **small** seed with `--slack 2`, so the
job fails only when a target is missed by more than 2× (a regression signal on a shared runner, not a server
measurement); `a2.json` and `a2.md` are uploaded as the `console-a2` artifact. Errors, missing or dropped streams fail
it whatever the slack. The real numbers come from the owner's server: `docs/console.md` "Before go-live: A2 on the
server".

## `approvals.ts` — approvals under load (phase-6 plan §14)

`STEWARD_TEST_PG=postgres://… node --import tsx bench/approvals.ts [--seed small|full] [--batches 20] [--concurrency 10]`
— the A2 seed in a new `b62_bench_<stamp>` database (left for the operator to drop), the real app on a port, **200
long-polls parked** over real sockets (4 projects × 50, the per-project cap; each re-polls like the SDK), **one
decision per second** through the decision route (each decided poll is replaced by one on a fresh row, so 200 stay
open), and 10 exporters posting 200-event batches until 15 decisions are in. Prints one JSON line: ingest ack
p50/p99, pool-wait p50/p99 (a probe takes a client every 50 ms), decision → poll answer p50/p99 and the safety counts.
Exit 1 when the ack p99 is over 500 ms, any `DB_BUSY` or non-200 ack, a decided poll answered with anything but its
decision, or a poll refused once the 200 were parked.

## `agents.ts` — agent alias reads under load (phase-7 plan §14)

`STEWARD_TEST_PG=postgres://… node --import tsx bench/agents.ts [--seed small|full] [--batches 20] [--rate 1000] [--seconds 10]`
— the A2 seed plus one agent with 1,000 versions and 200 agents × 20 aliases (the D15 caps) in a new
`b72_bench_<stamp>` database (left for the operator to drop), the real app on a port, **1,000 conditional reads per
second for 10 s** over real sockets (`If-None-Match`, so every read is the 304 path), while 10 exporters post 200-event
batches through `/v1/events` (once alone first, as the baseline). The per-key bucket is opened: the bench measures the
route and the database, not the 20/s per-key limit a loader never reaches. Prints one JSON line: 304 p50/p99/max and
the status counts, ingest ack p50/p99 alone and under the reads. Exit 1 when the ack p99 under the reads is over 500 ms
(the phase-4 ack target), any read is not a 304, or any `DB_BUSY` / non-200 ack.
