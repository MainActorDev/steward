# p6 — expiry fences and restart mid-wait, end to end

The repo's `runLoop` + `MockProvider`, with a prototype of the planned 6.1 approvals interceptor (plan §6.2), against
a stub of the planned 6.2 `/v1/approvals` routes (plan §6.3, D5–D7, D10) on PG 17 (fresh `p6_stub_*` database).
Today's `HookCtx` has no `signal`/`deadlineAt`, so the prototype receives them from the probe, as 6.1 will from the loop.
Cases: 1 server fence (approve 200 ms after the server's expiry), 1b its break (no `expires_at > now()`), 2 SDK
post-answer deadline check (a legal approve whose answer arrives 1.5 s late), 2b its break, 3 restart mid-wait (the app
process is SIGKILLed while waiting; the row, its last poll age, a decision on it, and a restarted app's run).
Run from the repo root: `timeout 150 <node>/node --import tsx research/20261222-console-phase6-premises/p6-fence-restart/probe.mts`.
Outputs: `../out/p6-fence-restart.v24.12.txt`, `.v24.24.txt`.
