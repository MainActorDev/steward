# ADR-0005: Accounts: logins off only on loopback, two roles, Argon2id

- Status: accepted
- Date: 2026-12-16
- Deciders: Steward's owner (approved the design, rev 2)
- Design: [20261216T092837Z-steward-console.md](../design/20261216T092837Z-steward-console.md)

## Context

The Console is open source and runs on the owner's internet-reachable server; others install their own. The owner accepted Phoenix-style accounts (C4): off by default on localhost; admin and member when on; Argon2id; first-admin bootstrap; no SSO.

## Decision drivers

- Q3: nothing reads or changes data without a session or key.
- Safe on a laptop and on a server.
- No email sending, no default credentials.

## Considered options

- **Single admin token, no accounts (earlier C1).** Rejected after the server deployment and open-source decision.
- **Per-project permissions, SSO.** Dropped by the owner.
- **Two roles, loopback-only logins-off (chosen).**

## Decision

Logins can be off **only** while the Console listens on loopback; any other address with logins off refuses to start. First admin by a one-time claim token printed to the server log. Users by invite link; password reset by CLI. Passwords hashed with Node's built-in Argon2id. Server-side sessions in Postgres with a `__Host-` cookie. Roles: **admin** does everything; **member** views everything and changes nothing but their own password. Every `/api` route declares its role.

## Consequences

Positive:
- An exposed install without logins cannot start; no default password exists.

Negative:
- Only admins approve tool calls or change settings; installs that want more approvers make them admins.

## Confirmation

A3 (every route without credentials; boot with logins off on 0.0.0.0 exits) and A7 (role matrix over every `/api` route).
