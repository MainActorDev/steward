# Stage 8.1 (SDK v0.14.0) — PROGRESS

Branch `console/8.1-sdk-evals`, base commit dfe946a (plan r4 + review + research).
Spec: plans/20261223T132243Z-butler-console-v1-phase-8-plan.md §4 row 8.1, §6.1–6.2, §6.5, §12, D1 D3 D7 D9 D12 D13 D20 D22–D24 D26 (r4 W15) D28 D30.
Toolchain checked: Node 24.12.0, tsc 6.0.3, vitest 5.1.2 (match lockfile). `pnpm install` flips bin/*.ts and
console/server/bin/*.ts to mode 755 locally: `git checkout --` them, never commit the mode change.

## Chunk plan (grouped by §12 Done-when items)

### A — harness + results body (items 1, 2, 4, 12, 13 partly, 15) — DONE (ba116b8)
- [x] A1 `src/eval.ts`: cases gain `id`, `scores`, `traceId`, `runId`; inputs gain `suite`, `telemetry`, `agent`, `runKey`; fresh ids per loop case + `sessionId: 'eval:<runKey>'`, name `eval <suite>/<case>` only with `telemetry`; `EvalResult` gains `runKey`, `startedAt`, `endedAt`; authoring judge may return `{ errors, scores }`.
- [x] A2 `src/console/evals.ts`: `checkRunBody`, `fitBody`, `buildEvalRuns`, `writeResults`, `parseResultsFile`.
- [x] A3 tests in `test/console-evals.test.ts`.

### B — reporter + CI env + contract (items 3, 8, 9, 11, 16, D20) — DONE (2892e3b)
- [x] `evalReporter({ url, key, fetchImpl?, log? })` → `report()` (one outcome per suite) + `postRun(body)`.
- [x] `gitRefFromEnv` (p10r4 table as tests), `gitShaFromEnv`, `withCiEnv` (traceProject from env).
- [x] `contracts/evals/v1/post.json` (raw bytes the reporter sent) + `answer.json` + README; `test/contracts-evals.test.ts`.

### C — `steward-eval` bin (items 5, 6, 7, 13, 14) — DONE (dab34ba)
- [x] `src/console/eval-cli.ts` (`runEvalCli`, `worstExit`, `junitXml`, `xmlText`), `bin/steward-eval.ts` thin, `package.json` bin.
- [x] `test/eval-cli.test.ts` through execFile (15 tests incl. 4 MiB `--json -` under a pipe, exit 3 via a preload crash).

### D — break round — DONE: 28/28 red (all 11 §12 breaks + the r3/r4 breaks + 9 extra), `git status` clean after
Results in `break-results.json` (mutation, verdict, failing counts), list in `mutations.json`. Every §12 break:
trace id not passed → 1 red; new runKey per attempt, 422 retried, Retry-After ignored → 3 red; fit skipped → 4 red;
gate fail exits 0, 404 read as unreachable → 5 red; process.exit() after the write, C0 in JUnit → 6 red; annotations
outside Actions → 7 red; key in an error → 8 red; JUnit from unredacted results, URL echoed → 13 red; thrown error
exits 1, worst order 2+1→1 → 14 red; ref from GITHUB_HEAD_REF → 11 red; session not stamped → 12 red; ref from
GITHUB_REF under pull_request_target, no-ref event given a ref → 16 red. Extras: no telemetry still traced, Retry-After
cap removed, passing text kept, allow-unreachable waiving every no-verdict, no runs → 4, `--json -` with url, duplicate
ids allowed, identifier secret allowed, redaction skipped (contract test red too).

### E — docs + record DONE in chunk A (4a92666, 9bcc30b); gates LEFT for the next chunk
- [x] docs/console.md "Evals and gates (SDK 0.14.0)" (options, results file, fit step, CLI flags + exit tables, replay keeps the first verdict, CI ref table, `pull_request_target` warning, public repositories, eval spend/budget + dedicated project/traceProject, reporter from code, compatibility, rollback note), docs/api.md, README section + docs-map row.
- [x] CHANGELOG entry first under `[Unreleased]`; version 0.14.0 (package.json, src/version.ts; version.test green).
- [x] plan §12 implementation record; `pr-body.md` (has a FULL_GATES_PLACEHOLDER to replace).

### Next chunk (B of the build) — DONE in chunk B
- [x] Code review first (`code-review.md`): 10 findings fixed (076cfe7), 14 tests red before the fix (`code-review-red-first.txt`), 13/13 review breaks red (`mutations-review.json`, `break-results-review.json`).
- [x] Full gate: the boundary test caught `node:fs/promises` (fixed and folded into ba116b8, where the import first appeared); then `pnpm check`: tsc clean, 77 files, 851 passed, 6 skipped (same 6 pre-existing as main); `tsc -p console/server` clean.
- [x] Plan record + pr-body.md filled with the real numbers; docs note on retries of a lost answer, redirects, one-line server text.
- Left before "push": nothing in the build; the parent's own diff review, then push + PR + CI (SDK `check` job; the Console job's A6 is unaffected: no event change).

### (old list, kept for the record)
- [ ] Full gates: `rm -rf node_modules` not needed (install fresh this chunk); `timeout 900 npx pnpm@10.34.10 check` in the background with a readiness/poll (root tsc + full vitest, `--maxWorkers=2`), read `Tests N passed` and confirm no new skips; record counts in the plan's record ("Full `pnpm check`: in the final chunk" → numbers) and in pr-body.md (replace FULL_GATES_PLACEHOLDER).
- [ ] Console server: no event change, so A6 / read tests are unaffected; optionally run `console/server` tsc to prove the SDK bump compiles there (it imports `workspace:*`).
- [ ] Own review pass over `src/eval.ts`, `src/console/evals.ts`, `src/console/eval-cli.ts`, `bin/steward-eval.ts` against D1/D7/D22/D23 (esp. error codes reused for a second cause; `exitFor` mapping).
- [ ] Copy final PROGRESS.md to research/…/build-8.1/ and commit; do NOT push.

## Decisions / deviations (for the implementation record)
1. **Results file format** (the plan names "the results-file format" but gives no shape): `{ "stewardEvalResults": 1, "runs": [<D1 body>, …] }`, one fitted body per suite; versioned envelope so a later format can be told apart. `parseResultsFile`/the CLI refuse anything else (exit 4).
2. **runKey lives on `EvalResult`** (harness option `runKey`, default a UUID): the case runs must be stamped `eval:<runKey>` before `writeResults` exists, so the harness owns the key and the file carries it; a re-write of the same results keeps it (Done-when 2). Several results of one suite: the first result's key (docs: pass one `runKey` to all calls of a suite).
3. **`report()` resolves one outcome per suite** (array), and `postRun(body)` posts one body: §6.2 says different suites are different posts; the single-object shape of D22 holds per post.
4. **Identifier secrets refused locally** too (exit 4, path + class, never the value) before any request: same rule as the route's `EVAL_SECRET` (D9), so a CI job fails fast without sending the identifier.
5. **Fit step also shortens `metric`** when details alone cannot fit (one shared cap, metric ≤ min(cap, 200)): p5's control-char worst case is over 1 MiB on metric text alone.
6. **CLI fills `git.sha` from `GITHUB_SHA`/`CI_COMMIT_SHA`** when the file has no `git` (a ref without a sha cannot be sent, D1); the file's values always win.
7. **Annotations go to stdout, or stderr when `--json -` owns stdout** (the Actions runner reads workflow commands from both).
8. **A half-broken file posts nothing**: any exit-4 run → nothing posted; an empty run (exit 5) does not stop the other suites.
9. **Server problem `detail` shown only for codes with server-made text** (KEY_INVALID, KEY_SCOPE, EVAL_LIMIT, EVAL_RUN_MISMATCH, DB_BUSY); EVAL_SECRET/EVAL_INVALID show code + path; anything else code + status (Done-when 8).
10. Unwritable `--junit`/`--json` file → exit 4 (a usage error), after the post.
11. CLI accepts `STEWARD_EVAL_ALLOW_UNREACHABLE=1` or `true`.

## Commits
- dfe946a docs: plan (pre-existing)
- ba116b8 feat(eval): case trace links, suite/telemetry/agent options and the fitted eval-run body (8.1)
- 2892e3b feat(console): eval reporter with one runKey per run, CI ref detection and the eval-run contract fixture (8.1)
- dab34ba feat(console): steward-eval post CLI with pytest exit codes, JSON, JUnit and GitHub annotations (8.1)
- 8c290ab docs: stage 8.1 progress notes and deliberate-break results (28/28 red)
- 4a92666 docs: evals and gates for SDK 0.14.0 (console, api, README, CHANGELOG) and the version bump (8.1)
- 9bcc30b docs: stage 8.1 implementation record and PR body draft

## Test counts (targeted, Node 24.12)
console-evals 45, contracts-evals 2, eval-cli 15; with eval, eval-orchestration, version, contracts-events, console-exporter: 8 files, 131 passed, 1 skipped (pre-existing). Full suite not run yet (next chunk).
