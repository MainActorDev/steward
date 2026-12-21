# ADR-0006: Run content is off by default and redacted twice

- Status: accepted
- Date: 2026-12-16
- Deciders: Steward's owner (approved the design, rev 2)
- Design: [20261216T092837Z-steward-console.md](../design/20261216T092837Z-steward-console.md)

## Context

Run content (messages, tool inputs and results) can hold secrets and personal data. The owner wants it in scope, with redaction, turned on per project.

## Decision drivers

- G3: content viewable for projects that want it.
- T14: secrets must not land in storage, logs or backups in clear.

## Considered options

- **No content at all (sizes and codes only, as today).** Rejected: the owner wants content.
- **Content on by default.** Rejected: secrets would be stored before anyone looked.
- **Off by default, two redaction layers (chosen).**

## Decision

Content is stored only when both the app (`content: true`) and an admin (project setting) turn it on. It is redacted in the SDK before it leaves the app (built-in patterns + an app function) and again in the Console (project regex rules), capped at 64 KB per item, kept 30 days by default, never logged, and shown as escaped text.

## Consequences

Positive:
- Nothing is captured by accident; a secret has to slip past two layers to be stored.

Negative:
- Pattern redaction can still miss secrets; deleted content lives up to 14 more days in backups.

## Confirmation

A8 (planted secrets through both layers never appear in `content`, logs or responses).

## Amendment (phase 4, 2026-12)

The 14-day bound covers pre-migration dumps too (pruned by age, after a successful dump, from Console 0.2.0) and holds while backups run.
