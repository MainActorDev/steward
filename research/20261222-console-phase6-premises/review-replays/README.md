# Review replays — Console phase 6 plan r2

- `r1-replay/`: the author's probes p1–p6, copied with import paths re-rooted (two directories deeper) and database
  names `p6_` → `rv6_`. Run from the repo root exactly as each probe's README says, with the `r1-replay/` path.
  p2 modes as argv (`nohold inproc`, `nohold notify`, `hold inproc`, env `P6_DB=rv6_longpoll`).
- `r2-abortsignal-edges/`: new. What `AbortSignal.timeout(deadlineAt − now)` does for negative, fractional, ≥ 2³¹,
  > 2³², `Infinity`, `NaN` (findings V1, V14). `timeout 30 <node>/node r2-abortsignal-edges/probe.mjs`.
- `r3-replay/` (diff check r3): the author's p7–p9, copied the same way. p7 writes its patched SDK copy under the OS
  temp dir; p9 needs `PG_URL`.
- `r4-events-budget/`: new. With the r3 column `project_webhooks.events` added verbatim, does the unchanged phase-5
  `evaluateAlerts` still queue a budget delivery for `events = '{approval}'` / `'{}'`? (finding W1).
  `timeout 90 <node>/node --import tsx research/20261222-console-phase6-premises/review-replays/r4-events-budget/probe.mts`.
- `out/`: `r3-<probe>.v24.<12|24>.txt`, `r4-events-budget.v24.<12|24>.txt`, and `r1-<probe>[.<mode>].v24.<12|24>.txt` and `r2-abortsignal-edges.v24.<12|24>.txt`.

Server-side probes ran on the scratch embedded PostgreSQL 17.12; p5 started the real server from `main`, whose code
is byte-identical to tag `console-v0.3.0`.
