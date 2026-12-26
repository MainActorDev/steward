# S3 build decisions (from the stage log)

## Rulings (owner)

- S3-1: `callerParams` can opt into `instructions`, `temperature`, `top_p`, `max_output_tokens` only; `tools`,
  `tool_choice`, `reasoning` and a non-text `text.format` are always refused (a caller's function tools would need
  client-run `function_call` items, which §6.3 forbids; reasoning and formats need provider seams the SDK lacks).
- S3-2: unknown request fields answer `400 unsupported_parameter` naming the field; accepted and ignored: `user`,
  `parallel_tool_calls`, `truncation: 'disabled'`, `stream_options`, `service_tier` (`auto`/`default`),
  `prompt_cache_key`, `safety_identifier`, `include` (no value honoured yet).
- S3-3: a run cut by a restart is `incomplete`, `reason: null`, `steward.stopReason: 'restarted'`.
- `previous_response_id` together with `conversation` → `400 invalid_request`, param `conversation` (OpenAI refuses both).
- `background` + `stream`: built (not refused); numbered per stored row so a resume gets the same numbers (accepted).
- Only a response created with `background` and `stream` streams again on `GET` (OpenAI's background guide; stricter
  than the first ruling, accepted).
- A cancelled streamed response ends with `response.incomplete`, Response `status: 'cancelled'` (accepted).
- Conversation `metadata` kept with OpenAI's limits (16 pairs, key ≤ 64, value ≤ 512): refusal not accepted, built.
- The Python check pins `pydantic` beside `openai` (accepted); the hold cut's partial text is the stored answer too
  (accepted).

## Builder decisions

- Adapter answers read the stored (redacted) text, never the raw text kept in memory (review H2 for the adapter).
- One `ServeLimits` for the native and OpenAI routes in the bin.
- JSON config entry: `agents` as an array; an alias is `{ name, agentId, alias, fallback? }`; strict everywhere, a typo
  reported as the unknown key; `${env:NAME}` resolved after parsing, inside string values only, unset or empty refuses;
  inline `models` checked strictly, `modelsPath` in the router's own format; `limits` takes every `ServeLimits` option;
  entry file + config together refuse; all its problems are `SERVE_CONFIG_INVALID`.
- Code agent `params` refuse startup on an unknown key or a bad value (Console versions keep log-and-drop).
- The TS client unwraps single-key envelopes (`getRun` → `Run`, `createSession` → `Session`), returns `RunAnswer`
  (`httpStatus`, `location`, `retryAfterS`) for run creations, waits and cancels, and throws `ServeApiError`.
