# p10 — per-webhook event selection made real (diff-check finding W1)

Extends the reviewer's `review-replays/r4-events-budget/probe.mts`. Applies the real migrations 0001–0006 to a fresh
`p6_events_*` database, creates one webhook before adding the r4 column
`events text[] NOT NULL DEFAULT '{budget}' CHECK (cardinality(events) >= 1 AND events <@ '{budget,approval}')`,
tries `'{}'`, `'{other}'`, `'{budget,other}'` against the CHECK, then crosses a soft threshold on webhooks with
`{budget}`, `{approval}`, `{budget,approval}` using (1) the released `evaluateAlerts` and (2) a temporary copy of
`budget/alerts.ts` with the one planned edit (`AND 'budget' = ANY(w.events)` on the webhook join). The repo is not edited.
Run from the repo root: `timeout 90 <node>/node --import tsx research/20261222-console-phase6-premises/p10-webhook-events/probe.mts`
with `PG_URL` = the scratch cluster's maintenance URL. Outputs: `../out/p10-webhook-events.v24.12.txt`, `.v24.24.txt`.
