## steward serve S3: the OpenAI Responses adapter, the JSON config entry and the TypeScript client

Stage S3 of `plans/20261225T235403Z-steward-serve-plan.md` (§12c), built on S2 (`wt/serve-s2`, merged first with a
merge commit). Guide: `docs/serve.md`. Record: the plan's "Implementation record — S3".

### What it adds

- **OpenAI Responses API on the same agents** (an agent's name is the `model`): `GET /v1/models`; `POST /v1/responses`
  plain (held to `STEWARD_SERVE_HOLD_MAX_S`), `stream: true` (the p3 events with `sequence_number`,
  `response.failed` / `response.incomplete`), `background: true`, `background` + `stream` (resumable with
  `GET /v1/responses/{id}?stream=true&starting_after=N`); `GET` / cancel `/v1/responses/{id}`; `previous_response_id`
  (owner-checked; an older one forks); conversations as serve sessions (create with items, `GET`, `POST` metadata update,
  items list, create and read one, `DELETE`); `DELETE /v1/responses/{id}`; `GET /v1/models/{model}`; `store: false`;
  `input_image` data URLs (only for a model marked `image: true`; `detail` `low`/`high` on OpenAI-compatible models);
  other OpenAI routes `501 unsupported_endpoint`, wrong methods `405` + `Allow`. The agent owns prompt, tools and sampling (`callerParams` opts
  into `instructions`, `temperature`, `top_p`, `max_output_tokens`, checked against OpenAI's ranges and the provider's;
  the Response echoes what reached the model); unknown fields `unknown_parameter` (OpenAI's code); server tools never become
  `function_call` items. OpenAI-shaped errors with a fixed message per code; one set of limits with the native API.
- **The hold cut** answers `incomplete`, `incomplete_details: { reason: null }`, the output so far and
  `steward: { stopReason: 'max_hold' }`, so strict clients (the Python SDK) accept it.
- **`steward serve --config steward-serve.json` / `STEWARD_SERVE_CONFIG`**: a strict JSON entry (Console aliases,
  code-free agents, the model registry inline or by path, stdio and HTTP MCP servers, tool options, limits, storage);
  `${env:NAME}` only inside string values, after parsing. S2's refusal of `STEWARD_SERVE_CONFIG` is removed.
- **`params` on code agents**, checked at startup against the agent's model (unknown key / bad value refuse).
- **`@mainactordev/steward/serve/client`**: a typed native-API client (erasable TS, no runtime imports).
- **Contract**: `contracts/run-api/v1/openai/` (26 exchanges of the official `openai` JS client), strictly checked in
  vitest; the new CI job `openai-python-fixtures` validates them with the Python client's own models
  (`openai==3.76.1`, `pydantic==2.14.4`, Python 3.13.7, `actions/setup-python` v7.1.0 by SHA).
- Run store schema 6 → 9, add-only: `previous_response_id`, `resumable_stream`, `applied_json` on runs;
  `metadata_json` on the sessions index.
- SDK, additive and optional: `Provider.image` / `imageDetail`, `ImagePart.detail`, `ModelRouter.readsImages` /
  `readsImageDetail`; `RunStore.deleteRun`.

### Bugs the tests found (fixed here)

- The adapter answered the raw in-memory text instead of the stored, redacted answer (review H2's "every copy agrees").
- A background stream on a live run stalled until the run ended (a row's boundary was published before its write).
- The hold cut dropped the output so far.
- Response `usage` lacked `input_tokens_details.cache_write_tokens` (OpenAI's types require it; found by the Python
  validation: every finished Response with usage failed `model_validate`).

- (review M4) The router sent a picture to a healthy blind member when the only reader was in cooldown.

### Independent review (two rounds): all fixed

0 High, 6 Medium, 6 Low, plus the error-code check. Each has a test that failed on the reviewer's probe scenario first,
one or more deliberate breaks, and its own commit. The table is in `reviews/…-steward-serve-plan-review.md`, under
"Code review — S3".
- **M1:** a cancel keeps the output so far.
- **M2:** out-of-range caller params answer 400 with OpenAI's codes.
- **M3:** `text.verbosity` and unknown `text.*` keys are refused.
- **M4:** pictures go only to an `image: true` model.
- **M5:** a keyed replay of a gone unstored answer answers 409.
- **M6:** the DELETE routes are added, and 501/405 replace the misleading 404.
- **L1:** the Response echoes the applied params.
- **L2:** `${env:…}` values never print.
- **L3:** an empty JSON body is no body.
- **L4:** prototype keys in the config are refused.
- **L5:** `input_image.detail` is sent or refused, never ignored.
- **L6:** picture refusals have accurate messages.
- **Error-code check:** `unknown_parameter`, confirmed from public OpenAI error bodies.

Diff check (third pass): 11 of 12 closed.
- **M7:** while every image reader is cooling, a picture turn answers 503 at once with `Retry-After`, and nothing is
  sent to the cooling model.
- **L7:** SQLite open race, fixed on S2 (this branch is rebased onto it).
- **L5:** verified on the wire (OpenAI-compatible body carries `detail`; an Anthropic reader refuses `low`).
- **Items creates:** each takes a token from the caller's run-rate bucket.

### Deviations (owner-accepted)

- S3-1: `callerParams` opts into four parameters only; caller `tools`, `tool_choice`, `reasoning` and non-text
  `text.format` are always refused (FOLLOW-UPS for reasoning/format once the providers carry them).
- S3-2: unknown request fields are refused (`unknown_parameter` since the review's code check), with a short
  accepted-and-ignored list.
- S3-3: a restart cut is `incomplete` with `steward.stopReason: 'restarted'`.
- A cancelled streamed response ends with `response.incomplete` carrying `status: 'cancelled'` (OpenAI's stream has no
  cancelled event).
- A background stream is numbered per stored row (≤ 4 KiB / 250 ms), not per model delta, so a resume gets the same
  numbers; only a `background` + `stream` response streams again on `GET` (OpenAI's background guide).
- Conversation `metadata` kept with OpenAI's limits (16 pairs, key ≤ 64, value ≤ 512).
- The hold cut's partial text is also the native run's `answer`, so every read agrees.
- The Python check pins `pydantic` too, so the validation is reproducible.
- Review fixes: the native API v1 takes text only, so the picture gate lives in the run manager (any front end); a
  conversation item can't be deleted (405: resume reads a run's input message from the transcript); `detail:
  'original'` is refused (no Chat Completions equivalent).

### Verification

See the plan's S3 record for the numbers: full SDK suite with the Postgres legs, `tsc --noEmit`, the consumer strict
type-check (after the review fixes: 121 files, 1503 passed, 1 skipped, exit 0; both type checks clean), the Python validation run locally (after the review fixes: 26 fixtures, 54 objects, 0 failures), and the
deliberate-break ledger (`research/20261226-steward-serve-premises/build-s3/`), including every §12c break.
