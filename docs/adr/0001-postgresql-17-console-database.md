# ADR-0001: PostgreSQL 17 is the Console's only database

- Status: accepted
- Date: 2026-12-16
- Deciders: Steward's owner (approved the design, rev 2)
- Design: [20261216T092837Z-steward-console.md](../design/20261216T092837Z-steward-console.md)

## Context

The Steward Console stores run details, cost numbers, run content and accounts for about 10 projects and about 100 runs a day on one 6 vCPU / 12 GB server. Measured: 10.8–42 KB per run in SQLite, 1.65–1.68× that in Postgres, so 0.65–2.6 GB of run details a year. The owner already runs Postgres 17 for another TypeScript server (Fastify 5), whose earlier SQLite setup froze the whole server during big writes.

## Decision drivers

- Q1: no lost or duplicated events (idempotent upserts).
- Q2: runs page p95 ≤ 300 ms after one year of data.
- Q5: daily backup, restore ≤ 1 h, tested weekly.
- No event-loop freezes (async driver).

## Considered options

- **One program + SQLite (simplest baseline).** Fewest containers. Rejected: the synchronous driver froze that server, and its later move to Postgres was estimated at 55–75 person-days.
- **Langfuse-style split (ClickHouse + Postgres + Redis + object storage).** Rejected: built for about 1000× this volume; five services to run.
- **PostgreSQL 17 (chosen).**

## Decision

We use **PostgreSQL 17** through `pg` with hand-written SQL and numbered migrations applied at start under an advisory lock. Postgres runs in the same Docker Compose as the Console by default; `DATABASE_URL` points at an external one instead.

## Consequences

Positive:
- An async driver, MVCC and `pg_dump` backups the owner already operates.
- One store for every data class at this volume; no rollup tables.

Negative:
- One more container to run, upgrade and back up.
- Tests need a real Postgres (CI service container, local Docker).

## Confirmation

A2 (load script on one year of seeded data) and A5 (dump → restore → equal row counts, plus the weekly restore check).
