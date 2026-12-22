# p5 — claims about the released Console 0.3.0

`run`: from the repo root, after checking `git diff --quiet console-v0.3.0 HEAD -- console src package.json pnpm-lock.yaml`
(the checkout's code is byte-identical to the tag), `timeout 120 <node 24.24>/node research/20261222-console-phase6-premises/p5-released-030/probe.mjs`
with `PG_URL` = the scratch cluster's maintenance URL. The probe starts the real server (`bin/steward-console.ts serve`,
logins off, jobs off) on a fresh `p6_rel030_*` database, creates a project and an ingest key over `/api`, then:
(a) `POST`/`GET`/`DELETE /v1/approvals` with a valid, a wrong and no key; (b) the `/v1` scope hooks on a known route
(`/v1/budget`: no key, a 60-request burst) vs the unknown approvals route; (c) inserts migration id 7 into
`schema_migrations` and restarts the server (expect `DB_NEWER_THAN_CODE`).
Also: the SDK's A6 event-fixture test unchanged, `timeout 120 node_modules/.bin/vitest run test/contracts-events.test.ts`
on Node 24.12 → `../out/p5-a6-fixtures.v24.12.txt`.
Note: `eventsBodylessNoType` in the output reads 429 because the bucket was already drained by the burst before it;
the media-type behaviour for `DELETE` is read from code (`console/server/src/ingest/hooks.ts:33`).
