# run-api/v1 — the native run API of `steward serve`

One file per scenario of `test/contracts-run-api.test.ts`: a real request against a real server (scripted model, no
Console) and its response, normalised so the file is byte-stable:

- run and session ids → `run_000…<n>` / `sess_000…<n>` in order of first appearance;
- ISO times → `2026-01-01T00:00:00.000Z`; a page cursor → `<cursor>`;
- headers kept: `content-type`, `location`, `retry-after`, `cache-control`;
- a `text/event-stream` body is stored as its blocks (`retry`, `id`, `event`, `data`).

Every response body is also checked against the OpenAPI document served at `GET /v1/openapi.json`
(`src/serve/openapi.ts`): the operation for the method and path, and the schema for the status (`default` is the
problem body). Every operation of the document has at least one fixture, except `GET /v1/openapi.json` itself.

Re-record after an intended API change with `STEWARD_RECORD_CONTRACTS=1 npx vitest run test/contracts-run-api.test.ts`
and review the diff: a changed fixture is a changed contract.
