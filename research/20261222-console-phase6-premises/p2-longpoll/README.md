# p2 — 200 approval long-polls on the real Fastify + node-pg pool

A model of the planned `GET /v1/approvals/:id?wait=` route on the Console's own packages (Fastify 5, node-pg; pool
max 20, 2 s wait, as `console/server/src/db/pool.ts`), PG 17.12 (embedded), database `p6_longpoll`.
200 polls are opened (6 s wait), a 201st is sent (cap 200 → 503), 100 ingest-like queries run while they wait,
then all 200 rows are decided and the decision → answer latency is measured.

Modes (argv): `nohold inproc` (read, release the client, park in an in-process waiter map, re-read on wake — the plan),
`nohold notify` (same, woken by `LISTEN/NOTIFY` on a dedicated connection), `hold inproc` (the break: one pooled
client held for the whole wait).
Run from the repo root: `timeout 90 <node 24.24>/node research/20261222-console-phase6-premises/p2-longpoll/probe.mjs nohold inproc`
(env `PG_URL` = maintenance URL of the scratch cluster). Outputs: `../out/p2-longpoll.<mode>-<wake>.v<node>.txt`.

Chunk 2: polls are opened in 10 batches of 20, 25 ms apart. An unpaced burst of 200 simultaneous connects overflows
macOS's accept backlog (`kern.ipc.somaxconn` = 128) and some connects are reset; that is a property of the laptop, not
of the route. All three modes were re-run on Node 24.12 and 24.24.
