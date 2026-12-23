# Code review (8.1)

Reviewer pass over `src/eval.ts`, `src/console/evals.ts`, `src/console/eval-cli.ts` and `bin/steward-eval.ts` against
D1, D3, D7, D9, D22, D23, D26 and §6.2, before the full gate (chunk B). Every finding got a test written first (red
before the fix: `code-review-red-first.txt`, 14 failing tests), the fix (commit 076cfe7), and a break entry
(`mutations-review.json` / `break-results-review.json`: **13/13 red**, incl. the two chunk-A bin breaks re-anchored
to the new bin).

| Id | Severity | Finding | Fix | How verified |
|---|---|---|---|---|
| R1 | Medium | (f) Released API: every case object gained `id` even when the caller gave none (`id` = `name`), so a v0.13 caller comparing or serialising case objects saw a changed shape. | `id` is set only when the case has an explicit `id`; the body still uses `id ?? name`. | `R1` test (a v0.13-typed caller compiles; case keys are exactly `name, pass, metric, detail`) + 3 adjusted assertions; break "case always carries id" red. `contracts/evals/v1/post.json` unchanged (byte-equal). |
| R2 | Medium | D9: score names are identifiers but were never searched for secret classes (`sk-` + 29 lowercase characters passes the score-name pattern). | `findBuiltins` on each score name → `EVAL_SECRET` with path and class, never the name. | `R2` test; break red. |
| R3 | Medium | (a) A results file with `"git": null`, `"agent": null` or a `null` case threw a `TypeError` inside the check → the CLI exited **3** (internal) instead of **4** (invalid file). | Type guards in `checkRunBody` for `git`, `agent` and each case → `EVAL_INVALID` by path. | `R3` (unit) and `R10` (bin: exit 4, nothing posted); two breaks red. |
| R4 | High | (d) The reporter returned the input's raw `suite` in a refused outcome, so a run refused for a secret-looking suite handed that value back to the app (which may log it). | `safeSuiteLabel()`: the suite is returned only when it passes the pattern and holds no secret class, else `''`. | `R4` test; break red. |
| R5 | Medium | (c) A connection lost or timed out after the headers (while reading the answer) was read as `INVALID_ANSWER`: exit 2, not retried and not covered by `--allow-unreachable`, though the run may have been stored. | The body is read inside the network `try`; a failure there is a network failure: retried with the same bytes (the Console answers the replay). | `R5` test (201 cut mid-body, then a 200 replay → ok, attempts 2, identical bytes); break red. |
| R6 | Medium | (b/d) Redirects were followed: a 301/302 turns the POST into a GET (a misleading 404 → `EVALS_UNSUPPORTED`), and a 307 resent the body elsewhere. | `redirect: 'manual'`; any 3xx → `REFUSED` "the Console answered a redirect (3xx); set the URL to the Console's final base URL"; exit 2, never waived. | `R6` test (one request only; message has no host); break red. |
| R7 | — | (c) A `200` replay is a success with the stored verdict. | none needed | `R7` test (coverage). |
| R8 | High | (a) An error escaping the run asynchronously (a timer, a stream `error`, a stray rejection) bypassed the bin's `try` and Node exited **1**, which reads as a failed gate (D7: a crash is 3). | `process.on('uncaughtException' / 'unhandledRejection')` → `INTERNAL_ERROR (<class>)`, exit 3; the `catch` uses the same handler; only the class is printed. | `R8` test via `--import` preloads (a thrown timer error and a rejected promise → exit 3, message not printed); break red. Removing only the `unhandledRejection` handler stays green by design (Node's default `throw` mode routes the rejection to `uncaughtException`); it is kept for `--unhandled-rejections=warn`. |
| R9 | High | (d) The CLI labelled a refused run with its raw `suite` in stderr and `--json` (a secret-looking suite was printed in public CI logs). | The label is `safeSuiteLabel(suite)` or `runs[<i>]`. | `R9` test (exit 4; neither stream contains the value); break red. |
| R10 | — | see R3 (bin level). | — | `R10` test. |
| R11 | Low | D26: the "results carry no agent" warning was printed after the post, not before it. | The warning is printed per suite before posting. | `R11` test (warning precedes the verdict line); break red. |
| R12 | Medium | (d) Text from the Console (reasons, baseline ids, safe details) was printed raw: a newline could forge a workflow command line (`::error::`, `::add-mask::`) or a terminal escape. | `oneLine()` (C0, DEL and C1 → space) on every stderr line and on annotation data before `%`-escaping. | `R12` test; break red. |
| C1 | — | (b) `--allow-unreachable` must not waive 401, 403, 422 (404 was already covered). | none needed | `C1` test (exit 2, one request each) (coverage; was labelled R13 before the owner's R13 below). |
| — | — | (e) Event-aware ref rule with a malformed, `null`, string-number or negative-number event file and an empty `GITHUB_EVENT_PATH`. | none needed | new test (coverage): no ref in every case, never `GITHUB_REF`. |
| R13 | Medium (owner's review; Low raised because it can turn a crash into a pass) | (a) The bin did `process.exitCode = await runEvalCli(…)`: an async error firing DURING the run set 3 in the handler, then the run's 0 or 1 overwrote it, so a crash exited 0 (pass) or 1. Likewise a late error lowered an exit 4 to 3. | Both writes keep the worst code: `process.exitCode = worstExit([currentExit(), code])` after the run, and `internal()` sets `worstExit([currentExit(), 3])` (an unset or unknown code reads as 0 / 3). Commit 6f1f4bb. | Two bin tests written first, red before the fix (`expected +0 to be 3`: a mid-run timer throw / rejected promise while the Console answers pass or fail; `expected 3 to be 4`: a late throw after a usage error), green after; breaks `mutations-r13.json` / `break-results-r13.json` **2/2 red**. tsc 0; `test/eval-cli.test.ts` + `test/boundary.test.ts` 25/25. |

**Checked and accepted as is.** Worst-code order 4 > 3 > 2 > 1 > 5 > 0 (unit table + a two-suite bin test); `exitFor`
waives only `UNREACHABLE` (network error, timeout, 5xx, 429 after 4 attempts); 404 → `EVALS_UNSUPPORTED` → 2 also with
the flag and the env switch; one serialisation per post (same bytes, same `runKey`); `parseArgs` error messages name
the flag, not a value; fetch errors are dropped (undici's `cause` holds the URL) and never printed; the URL check's
messages never echo the value; JUnit and `--json` come from the fitted body; `--json -` omits `url`; the released
exports (`evalRetrieval`, `evalBudget`, `evalAuthoring`, `EvalResult`, `EvalCase`, `RetrievalEvalInput`,
`BudgetEvalInput`, `AuthoringEvalInput`) are all still exported with additive changes only (the judge's return type is
widened, so a `string[]` judge still fits).
