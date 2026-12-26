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

## openai/ — the OpenAI adapter (S3)

One file per scenario of `test/contracts-openai.test.ts`: the official `openai` JS client against a real server, its
request body and the server's answer as they went over the wire (an SSE answer as its events). Ids become
`run_`/`sess_`/`msg_` placeholders in order of first appearance; `created_at`/`completed_at` become `0`.
`response-incomplete-max-hold.json` is the hold cut: `incomplete`, `incomplete_details: { reason: null }`,
`steward: { stopReason: 'max_hold' }` and the output so far.

Two strict checks keep them inside OpenAI's types:

- vitest: every Response, stream event, error body and conversation against the enums and required fields of the
  openai 7.x `.d.ts` (a value outside an enum, such as `reason: 'max_hold'`, fails);
- CI job `openai-python-fixtures`: `openai/validate_fixtures.py` runs every fixture through the pinned Python client's
  own models (`openai==3.76.1`, `pydantic==2.14.4`, Python 3.13.18): `Response.model_validate`, the stream-event union,
  `Conversation`, `ConversationItemList`, `Model`; a negative control proves the validation is strict.

Re-record with `STEWARD_RECORD_CONTRACTS=1 npx vitest run test/contracts-openai.test.ts`, then run the Python script.
