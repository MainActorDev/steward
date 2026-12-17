# ADR-0002: The Console is TypeScript, inside the Steward repo

- Status: accepted
- Date: 2026-12-16
- Deciders: Steward's owner (approved the design, rev 2)
- Design: [20261216T092837Z-steward-console.md](../design/20261216T092837Z-steward-console.md)

## Context

The Console receives Steward's events. The owner considered a Go server, then kept TypeScript and changed only the database. lionidas-web, the owner's other server, is TypeScript on Fastify 5.

## Decision drivers

- Steward's event types and price table are reused directly, not ported.
- A change to Steward's events shows up as a type error in the Console.
- One language and toolchain for the owner.

## Considered options

- **Console in Go with PostgreSQL.** Rejected by the owner after the cost table: the event and pricing code would be rewritten, and the wire format would need a cross-language contract.
- **Its own repo.** Rejected: Steward and the Console change together; one repo keeps fixtures, types and tests in one commit.
- **TypeScript in the Steward repo (chosen).**

## Decision

The Console server (Fastify 5, Node 24) and web app (Vue 3) are TypeScript packages in the Steward repo under `console/server/` and `console/web/`, importing `@mainactordev/steward` from the workspace.

## Consequences

Positive:
- Shared types; one CI; fixtures and both sides of the contract change in one commit.

Negative:
- The Steward repo grows a server and a web app; SDK-only users ignore them.

## Confirmation

A6 (every recorded event fixture of every supported version is stored as expected).
