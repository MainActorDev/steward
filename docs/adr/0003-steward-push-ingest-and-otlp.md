# ADR-0003: Steward pushes its own events to the Console; OTLP is a second receiver

- Status: accepted
- Date: 2026-12-16
- Deciders: Steward's owner (approved the design, rev 2)
- Design: [20261216T092837Z-steward-console.md](../design/20261216T092837Z-steward-console.md)

## Context

Steward emits start and end events (schema `v: 1`) with cost already computed. Its existing OTLP exporter drops failed batches without retry. Budgets and approvals need a two-way link that OTLP alone does not give.

## Decision drivers

- Q1: 0 lost and 0 duplicated events across a 1 h Console outage.
- Q6: events from older Steward versions stay accepted.
- G8: apps not built on Steward can report.

## Considered options

- **OTLP only (Phoenix's model).** Rejected as the only path: end events only (no "running now"), lossy mapping, no budget stop or approvals. Kept as the second receiver.
- **Steward's own events plus OTLP (chosen).**

## Decision

Steward apps send batches to `POST /v1/events` with a per-project key, through a new Console client in the SDK that is the **only retry layer** (bounded queue, counted drops, a status-code table: retry / keep on 401–403 / split on 413 / drop other 4xx). Writes are idempotent on natural keys. Recorded fixtures per schema version under `contracts/events/` define the wire format. OTLP/HTTP is accepted at `/otlp/v1/traces` for other apps.

## Consequences

Positive:
- Live "running now" view, exact costs, and the same link carries budget state back.

Negative:
- A new client to build and maintain in the SDK; old schema versions must stay accepted until a dated removal note.

## Confirmation

A1 (outage, replay, 401 and 413 test), A6 (fixtures per version), A12 (OTLP payloads from the official SDK).
