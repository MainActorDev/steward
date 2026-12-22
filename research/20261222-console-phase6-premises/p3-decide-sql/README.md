# p3 — approval rows: idempotent create, one winning decision, expiry, 30-day deletion

PG 17.12, database `p6_decide`. Checks: the same `(project_id, span_id)` posted twice and 10 times concurrently;
expiry clamped to [1 s, 30 min] on the database clock; 20 concurrent decisions (10 approve by A, 10 deny by B) with a
conditional `UPDATE … WHERE state = 'pending' AND expires_at > now()` and the audit insert in the same transaction;
a decision after expiry; the retention delete by `coalesce(decided_at, expires_at) < now() − 30 days`.
Run from the repo root: `timeout 60 <node>/node research/20261222-console-phase6-premises/p3-decide-sql/probe.mjs`.
Outputs: `../out/p3-decide-sql.v24.24.txt`, `.v24.12.txt`.
Note (plan S3): the create statement here is `ON CONFLICT DO NOTHING` + a re-select; the plan picks
`ON CONFLICT … DO UPDATE … RETURNING (xmax = 0)` instead. Chunk 2 adds a 50-way comparison of both forms.

p3b (`probe-create50.mjs`, chunk 2): 20 rounds × 50 concurrent creates of one span, comparing the `DO NOTHING` +
re-select form with the plan's `DO UPDATE … RETURNING id, (xmax = 0)` form; fresh `p6_create50_*` database.
Outputs: `../out/p3b-create50.v24.12.txt`, `.v24.24.txt`.
