# p8 — waiter registry caps, one waiter per id, shutdown (review V3, V7)

The planned in-memory waiter registry on the real Fastify 5 (no database): per-project cap 50 under the instance cap
200 (and the break without it), a second poll for a parked id (the first is answered `superseded`), and `app.close()`
with 50 parked polls with and without a `preClose` hook that answers them `503 SHUTTING_DOWN`.
Run from the repo root: `timeout 150 <node>/node --import tsx research/20261222-console-phase6-premises/p8-waiter-caps/probe.mts`
(the no-`preClose` break takes ~75 s). Outputs: `../out/p8-waiter-caps.v24.12.txt`, `.v24.24.txt`.
