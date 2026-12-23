# p7 — hook and wall signals at their edges (review V1, V14)

Copies the released SDK's `src/` into a temporary directory (the repo is not edited), links `node_modules`, and patches
the copy's `loop.ts` with the planned 6.1 change behind a switch: a per-hook `{ deadlineAt, signal }` at all three hook
sites (unclamped vs `max(0, min(floor(ms), 2^31-1))`; final-answer hooks get `workAt` vs `wallAt`), and optionally the
loop's two wall signals clamped to 2^31-1. Runs a `finalAnswer` run (wall 2 s, reserve 0.8 s) with the real budget guard
(fake fetch) plus a probe hook, and a `wallMs = 2^31` run with a 100 ms provider. D and E run first in the process: a
2^31 timer created after other timers did not always fire early in one 24.24 run; first in a fresh process it does on
both versions.
Run from the repo root: `timeout 90 <node>/node --import tsx research/20261222-console-phase6-premises/p7-signal-edges/probe.mts`.
Outputs: `../out/p7-signal-edges.v24.12.txt`, `.v24.24.txt`.
