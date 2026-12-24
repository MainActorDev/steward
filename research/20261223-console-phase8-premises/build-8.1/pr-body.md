feat(sdk): eval results with trace links, the eval reporter and steward-eval (Steward 0.14.0, stage 8.1)

## What

Steward 0.14.0 is the SDK half of Console phase 8 (evals and gates). The eval harness links every case to its trace, writes a results file, and the new `steward-eval` command posts it to the Console, which judges it against the suite's gate; the CI step's exit code is the verdict.

```ts
const r = await evalAuthoring({ suite: 'support-authoring', cases, telemetry, agent: snap.agentRef });
await writeResults('eval-results.json', [r], { git: { sha: process.env.GITHUB_SHA! }, agent: { ...snap.agentRef, alias: 'prod' } });
await exporter.close();
// CI: npx steward-eval post eval-results.json --junit junit.xml   (STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY)
```

- Harness: `suite`, `telemetry`, `agent`, `runKey` options; with `telemetry` each loop case gets a fresh `traceId`/`runId`, the session `eval:<runKey>` and the name `eval <suite>/<case>`; without it nothing is sent. Cases gain `id` and `scores`. Existing fields and defaults unchanged.
- `writeResults` / one fit step (`fitBody`) for every output: identifiers checked (a secret-looking one refused by path and class), free text redacted and capped, passing text dropped, failing text shortened evenly to ≤ 1 MiB or refused locally.
- `evalReporter`: 4 attempts on network errors, 5xx and 429 (`Retry-After` capped at 30 s), the same bytes and `runKey` each time; other 4xx final; never throws or logs the key, URL or case text.
- `steward-eval post`: exit 0 pass/no gate, 1 gate failed, 2 no verdict, 3 internal error, 4 usage error, 5 no cases; worst of several suites by 4 > 3 > 2 > 1 > 5 > 0; `--json`, `--junit`, `--junit-detail none`, GitHub annotations under Actions only; `--allow-unreachable` / `STEWARD_EVAL_ALLOW_UNREACHABLE=1` covers network errors, 5xx and 429 only; the event-aware CI ref rule (`pull_request_target` never uses the base `GITHUB_REF`).
- New contract fixture `contracts/evals/v1/` (the body the reporter sends, byte for byte, and the answer it reads). Events unchanged (`v: 1`).

## Why

Plan `plans/20261223T132243Z-butler-console-v1-phase-8-plan.md` (approved, r4), §6.1, §6.2, §6.5, §12; D1, D3, D7, D9, D12, D13, D20, D22–D24, D26 (r4 W15), D28, D30.

## How it was verified

- `test/console-evals.test.ts` (53): harness trace links on every event through real `runLoop` runs, no-telemetry twin, body shape, `runKey` kept across writes, p5's worst cases fitted under 1 MiB, redaction, local refusals, the reporter against a `node:http` fake Console (retries, same bytes, `Retry-After`, no retry on other 4xx, 404 → `EVALS_UNSUPPORTED`, no key/URL/case text in messages), the p10r4 CI ref table.
- `test/contracts-evals.test.ts` (2): `post.json` recorded through the real harness and reporter.
- `test/eval-cli.test.ts` (23, incl. 2 for R13 added after the full gate): the real bin through `execFile`: every exit code, worst order, annotations, `--allow-unreachable` limits, a 4 MiB `--json -` complete under a pipe, clean JUnit, exit 3 on a crash.
- Full `pnpm check` (Node 24.12, `--maxWorkers=2`): tsc clean; **77 files, 851 passed, 6 skipped** (the same 6 pre-existing skips as on `main`; the new files skip nothing). At the branch head (1693600, the contract fixture in the Console's reason wording; Node 24.24): **78 files, 857 passed, 6 skipped** without `STEWARD_TEST_PG` — 5 of the 6 are the storage contract's Postgres leg (`test/storage-contract.test.ts`, skipped unless `STEWARD_TEST_PG` is set; with it the run is 862 passed, 1 skipped), the sixth the live-provider eval (`test/eval.test.ts`, only with `STEWARD_PROVIDER_BASE_URL`). `tsc --noEmit -p console/server` clean on 0.14.0. The full suite's boundary test caught a `node:fs/promises` import outside the package's builtin allow-list (fixed).
- Code review before the gate (`research/20261223-console-phase8-premises/build-8.1/code-review.md`): 10 findings fixed with tests written first and break entries (a refused suite echoed, async errors exiting 1, redirects followed, a lost answer body not retried, Console text able to forge workflow-command lines, `null` parts crashing to exit 3, score-name secrets, the released case shape).
- Deliberate-break rounds: **28/28 red** (all §12 breaks + 9 added) and **13/13 red** for the code-review fixes. `research/20261223-console-phase8-premises/build-8.1/`.
- Implementation record: the plan's §12.

## Compatibility

| SDK \ Console | 0.5.0 (released) | 0.6.0 |
|---|---|---|
| 0.13 | as before | as before |
| 0.14 without the reporter | as before | as before |
| 0.14 `steward-eval` / reporter | `EVALS_UNSUPPORTED`, exit 2 (also with `--allow-unreachable`); > 1 MiB never sent | full |
| 0.14 with an `ingest` key | as above | `KEY_SCOPE`, exit 2 |
