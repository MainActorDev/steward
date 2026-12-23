feat(sdk): agent loader for Console agent versions and aliases (Steward 0.13.0, stage 7.1)

## What

Steward 0.13.0 adds `agentLoader`, the SDK half of Console phase 7 (agent versions and aliases). An app reads the version an alias (`prod`, `canary`, …) points at from the Console and gets one deep-frozen **snapshot** per run: `{ agentId, alias, version, config: { systemPrompt, model, tools, params }, agentRef, source, loadedAt }`. The run uses the config and passes `snap.agentRef` as `trace.agent`, so every event of the run carries `agent.version` (`"7"`, or `"fallback"`).

```ts
const prod = agentLoader({ url: 'https://console.example.com', key, agentId: 'support-bot', alias: 'prod', fallback });
await prod.ready();
const snap = prod.current()!;   // once per run
await runLoop(snap.config.systemPrompt, msg, { provider, telemetry, tools: allowTools(myTools, snap), trace: { agent: snap.agentRef } });
```

- `ready()`: one 5 s read; no usable answer → the app's `fallback` (stamped `"fallback"`), else `AgentLoadError` (`UNREACHABLE`, `KEY_INVALID`, `AGENT_NOT_FOUND`, `ALIAS_NOT_FOUND`, `AGENTS_UNSUPPORTED`, `INVALID_ANSWER`). In memory only, no cache file.
- After a load: revalidation every `refreshMs` (default 60 s, clamped to [15 s, 2³¹−1 ms], ±10 % jitter, `unref`'d) with `If-None-Match`; 304 keeps the same object; network errors, 5xx, 429 (`Retry-After`, capped at 1 h), 401/403, 404 and answers that fail the D1 checks keep the last version, logged once per class per outage, never with the key or the config.
- A snapshot handed out never changes, so a run keeps its version when an admin moves the alias mid-run.
- The loader does not apply the config; `allowTools(tools, snap)` keeps the app's tools the version allows (it never adds one).
- `agentId`, `alias`, `url`, `fallback` and `refreshMs` are checked at construction (`TypeError`). `stats()`, `close()` (stops the timer, aborts a read in flight; `ready()` during or after it rejects).
- No create-version API in the SDK: admins create versions in the Console only (owner, OQ1 (a)).
- New event fixture scenario `contracts/events/v1/agent-version` (events stay `v: 1`; the existing `agent: { id, version }` field).
- Docs: `docs/console.md` "Agent versions (SDK 0.13.0)" (usage, building the `fallback` from a version's "Copy config as JSON", one snapshot per run, the loader does not apply the config, a spawned child agent needs its own loader); README; CHANGELOG.

## Why

Plan `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` (approved, r4), §6.1, §6.2, §6.5, §8, D11–D13, §12. Teams change prompts, models and tool lists more often than they deploy; with versions in the Console and the version on every event, the runs list and traces say which version ran, and a bad version is rolled back by moving the alias. The snapshot carries the config and its own `agentRef` together so a run's prompt and its stamped version always come from one read (review V1), and is deep-frozen so no run can widen the allow-list of later runs (V11).

## How it was verified

- `test/console-agents.test.ts`: 128 tests against a fake Console (`node:http` on port 0, the 7.2 route's ETag/304/404 codes and the 0.4.0 catch-all), covering Done-when 1–9 and 12, including real `runLoop` runs for "one snapshot per run" and "a run keeps its version after a move", a child process that exits with an armed refresh timer (`hasRef() === false`), and marker scans of every log line and error.
- `test/contracts-events.test.ts`: 29 tests; the `agent-version` scenario is recorded through the real loader and is byte-identical to the premise fixture the released Console 0.4.0's A6 test already passed.
- A6 on this branch's server with a local PostgreSQL 17: 10/10 including `v1/agent-version`; the fixture-reading server tests: 53/53.
- SDK suite (`--maxWorkers=2`) and root `pnpm check` (Node 24.12): 74 files, 775 passed, 6 skipped (pre-existing), exit 0.
- Deliberate-break round: **25/25 red** — the plan's 17 breaks plus 8 added; one added break (`allowTools` returning the caller's array) stayed green on the first pass, so its missing test was written first and it then went red. `research/20261223-console-phase7-premises/build-7.1/{mutations,break-results}.json`.
- Implementation record: the plan's §12.

## Compatibility

| SDK \ Console | 0.4.0 (released) | 0.5.0 |
|---|---|---|
| 0.12 | as before | as before |
| 0.13 without a loader | as before (twin test: no request, no timer, equal events) | as before |
| 0.13 with a loader | `GET /v1/agents/…` → the catch-all `404 NOT_FOUND` → `ready()` uses the `fallback` (version `"fallback"`), or rejects `AgentLoadError` `AGENTS_UNSUPPORTED` without one; after a rollback to 0.4.0 the loaded version is kept and logged once | full |

No event change: Console 0.4.0 already stores `agent.version` as the run's agent version.

## Release order

Release **Console 0.5.0 first** (stage 7.2/7.3: the agents routes, the versions UI and "Copy config as JSON"), then publish Steward 0.13.0. Publishing the SDK first is safe (against 0.4.0 a loader falls back as above) but gives apps nothing to load.

## Carried to 7.2

- A6 reads `agentVersion: '3'` back on the run and its spans (7.2 Done-when 12; today A6 compares the fixture summary).
- Item 2's revalidation against the real 7.2 route (the compatibility test).
