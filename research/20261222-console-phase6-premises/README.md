# Console phase 6 (G5 approvals) — plan premises

Evidence for `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md`. Each probe has its own README; outputs are
under `out/`, named `<probe>[.<mode>].v<node>.txt`. Postgres probes use the scratch embedded PG 17.12 with databases
prefixed `p6_`.

| Probe | Node | What |
|---|---|---|
| p1-hook-wait | 24.12, 24.24 | a waiting `beforeToolCall` today vs the planned `HookCtx.signal` + expiry formula |
| p2-longpoll | 24.12, 24.24 | 200 long-polls, no held connection vs held; in-process wake vs LISTEN/NOTIFY; 201st → 503 |
| p3-decide-sql | 24.24, 24.12 | idempotent create, concurrent decisions, expiry clamp, 30-day deletion; p3b 50-way create, two SQL forms |
| p4-redact-args | 24.12, 24.24 | tool arguments through `redactText`; edit of a redacted text; quoted credential; Console rule pass |
| p5-released-030 | 24.24 (server), 24.12 (A6 test) | released 0.3.0: `/v1/approvals` answers, `/v1` scope hooks, refusal of a 0007 database, A6 fixtures |
| p6-fence-restart | 24.12, 24.24 | end to end: server and SDK expiry fences with breaks; app killed mid-wait |
| p7-signal-edges | 24.12, 24.24 | (r3) hook signal clamp + final-answer `wallAt`; released `wallMs` ≥ 2^31 bug |
| p8-waiter-caps | 24.12, 24.24 | (r3) per-project poll cap, one waiter per id, shutdown answer |
| p9-outcome-retention | 24.24, 24.12 | (r3) too-late label: span join vs report call; args retention rule |
| p10-webhook-events | 24.12, 24.24 | (r4) events CHECK refuses empty/unknown sets; released vs r4 alert writer per events value |
