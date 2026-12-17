# Event contracts

What a deployed Steward Console must keep accepting. A Console receives events from apps on older Steward versions, so the shared TypeScript types are not enough: the wire format of each schema version is pinned here by real recorded events.

Design: `docs/design/20261216T092837Z-steward-console.md` §Event versions. Plan: `plans/20261216T045901Z-butler-console-v1-plan.md` §5.7.

## Layout

`v<N>/` holds the fixtures for schema version N (the `v` field of every event, `TELEMETRY_SCHEMA_VERSION` in `src/telemetry/events.ts`).

| File | What it is |
|---|---|
| `v1/<scenario>.jsonl` | One event per line, recorded from real Steward code (`runLoop`, fan-out, workflows) with the mock provider, then normalised |
| `v1/<scenario>.summary.json` | What a store must hold after ingesting that file: event and span counts by type and kind, usage rows, priced and unpriced rows, total cost, roots, orphans |

Scenarios in v1: `tree` (run → model, tool, model), `priced-unpriced`, `denied` (a tool call and a model call refused by interceptors), `errors` (provider error, caller abort, unknown tool, invalid tool arguments), `spawn` (two children in the parent's trace), `workflow-pause-resume` (one trace across a pause).

Normalisation rewrites only `traceId`, `spanId`, `parentSpanId`, `runId` (sequential ids of the same length, in order of first appearance), `sessionId` (`sess_<n>`), `ts` (2026-01-01T00:00:00Z + 10 ms per event) and `ms` (an end's `ts` minus its start's). Everything else is exactly what the code emitted. The recorder is `test/contracts/record.ts`.

## The change rule

- `test/contracts-events.test.ts` re-records every scenario and fails when the output differs from these files. A change to what Steward emits must update the fixtures **in the same commit**:

  ```bash
  STEWARD_UPDATE_FIXTURES=1 npx vitest run test/contracts-events.test.ts
  ```

- **Adding** a field or an event type keeps the version: regenerate the fixtures (and add a scenario if the new type needs one).
- **Renaming, removing or changing the meaning** of a field needs a new version: bump `TELEMETRY_SCHEMA_VERSION`, record `v2/`, and keep `v1/` here, still accepted by the Console, until a dated removal note.
- Summaries are folded by the test helper, independently of any Console code. The Console's own test (plan stage 1.4) posts every fixture of every supported version through `POST /v1/events` and compares what it stored with these summaries.
