# p1 — a waiting `beforeToolCall` hook today, and the planned `HookCtx.signal`

Runs the repo's `runLoop` + `MockProvider` with an interceptor whose `beforeToolCall` sleeps (an approval wait).
Cases A–C: today's loop (does the wall or a Stop end the wait? what keys does `HookCtx` carry?).
Cases D–F: the planned composite signal (`AbortSignal.any([caller, timeout(deadlineAt − now)])`) and the expiry
formula `min(30 min, deadlineAt − now)`.

Run from the repo root: `timeout 60 <node 24.12>/node --import tsx research/20261222-console-phase6-premises/p1-hook-wait/probe.mts`.
Output: `../out/p1-hook-wait.v24.12.txt` (and `.v24.24.txt`).
