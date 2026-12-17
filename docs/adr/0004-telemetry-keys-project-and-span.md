# ADR-0004: Telemetry rows are keyed by project and span

- Status: accepted
- Date: 2026-12-16
- Deciders: Steward's owner (approved the design, rev 2)
- Design: [20261216T092837Z-steward-console.md](../design/20261216T092837Z-steward-console.md)

## Context

Span IDs come from apps, so two projects can send the same one. A project key must never touch another project's rows. Apps' clocks can be wrong.

## Decision drivers

- Q4: 0 cross-project writes.
- Budgets and retention must not depend on the app's clock.

## Considered options

- **Key by `span_id` alone, as Steward's SQLite sink does.** Rejected: a reused span ID in another project would overwrite its rows.
- **Project-scoped keys (chosen).**

## Decision

Every telemetry table is keyed `(project_id, span_id)` (content adds `kind, seq`), the project is taken from the key, never from the event, and each row keeps both the app's time and the Console's `received_at`. Budgets, retention and the "abandoned run" rule use `received_at`.

## Consequences

Positive:
- Cross-project writes are impossible by construction; replays are idempotent.

Negative:
- Every query and index starts with `project_id`; a later schema change is a migration of the largest tables.

## Confirmation

A4 (a key for project A sends events and span IDs that exist in project B; B is unchanged).
