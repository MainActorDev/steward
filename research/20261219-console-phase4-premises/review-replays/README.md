# Phase-4 plan review — probe replays and the reviewer's own probes

Reviewer's evidence for `reviews/20261219T000000Z-butler-console-v1-phase-4-plan-review.md` (plan r2,
sha256 `59ecfd64e6ac51fbeaf0a7f2a5096086727e08c2ea904496be96204db5198b84`), against `main` @ `2f0dc52`.
Every probe is a model of a seam unless it says it runs the real code; secret-shaped values are assembled at run time.

## Setup used

- Node 24.20.0 (nvm) for every replay; Node **24.24.0** (the image's version, official darwin-arm64 tarball, sha256
  checked against `SHASUMS256.txt`, unpacked into a scratch dir, nothing installed) for p1, p5 and r4.
- PostgreSQL 17.7 (Homebrew binaries), a throwaway cluster: `initdb -U postgres --auth=trust`, started in the
  background with `pg_ctl -o "-p <port> -k <dir> -c listen_addresses=127.0.0.1" -w -t 60 start`, removed afterwards.
- `<repo>` = the steward checkout; `<pg>` = `postgres://postgres@127.0.0.1:<port>/postgres`.

## Commands

| Probe | Command (cwd = `<repo>` unless noted) | Output |
|---|---|---|
| p1 (author) | `node --import tsx research/…/p1-seams-probe.mts <repo>` on 24.20 and 24.24 | `out/r-p1-seams.archived.v24.20.txt`, `out/r-p1-seams.v24.24.txt` |
| p3 (author) | `node research/…/p3-redact-builtins-probe.mjs {none,no-card-check,no-private-key-eof}` | `out/r-p3-redact.*.v24.20.txt` |
| p4 (author) | `node …/p4-linear-regex-probe.mjs plain`, `… runtime`, `node --enable-experimental-regexp-engine … flag` | `out/r-p4-linear-regex.v24.20.txt` |
| p5 (author) | `node …/p5-worker-redact-probe.mjs` on 24.20 and 24.24 | `out/r-p5-worker-redact.txt` |
| p6 (author) | `node …/p6-content-bench.mjs <repo> <pg with db p6> 1` | `out/r-p6-content-bench.scale1.v24.20.txt` |
| r1 (real 0.1.0 server) | `PATH=<pg17 bin>:$PATH node r1-console-010-ingest.mjs <repo> <pg>` | `out/r1-console-010-ingest.v24.20.txt` |
| r2 (PG 17 + node-pg) | `node r2-pg-content-chars.mjs <repo> <pg db>` | `out/r2-pg-content-chars.v24.20.txt` |
| r3 (real exporter + real 0.1.0 server) | `node --import tsx r3-exporter-poison.mts <repo> <pg>` | `out/r3-exporter-poison.v24.20.txt` |
| r4 (K12 worker loading) | see below | `out/r4-worker-main.txt`, `out/r4-worker-vitest.v24.2{0,4}.0.txt` |
| r5 (D5 window edge) | `node r5-window-edge.mjs research/…/p3-redact-builtins-probe.mjs` (loads the author's patterns) | `out/r5-window-edge.v24.20.txt` |
| r6 (K3 delta after `modify`) | `node --import tsx r6-delta-after-modify.mts <repo>` | `out/r6-delta-after-modify.v24.20.txt` |

r4 needs a scratch copy of the repo, because the worker must import the SDK through a package subpath:
`git archive HEAD | tar -x -C <scratch>`; symlink `<scratch>/node_modules` to the checkout's root `node_modules`; make
`<scratch>/console/server/node_modules` a directory of symlinks to the checkout's entries, except
`@mainactordev/steward` → `<scratch>`; add `"./console/redact": "./src/console/redact.ts"` to the scratch root
`package.json` `exports`; copy `r4/model-src-console-redact.ts` to `<scratch>/src/console/redact.ts`,
`r4/r4-{checks,redact-worker,main}.ts` to `<scratch>/console/server/test/fixtures/` and `r4/r4-worker.test.ts` to
`<scratch>/console/server/test/`. Then, in `<scratch>/console/server`: `node --import tsx test/fixtures/r4-main.ts`
(the image's CMD shape), `node test/fixtures/r4-main.ts` (no tsx), and
`R4_OUT=<file> NO_COLOR=1 node node_modules/vitest/vitest.mjs run test/r4-worker.test.ts` (the package's own Vitest
config), each on 24.20 and 24.24.

## Author's result vs replay

| Probe | Author (`../out/`) | Replay | Match? |
|---|---|---|---|
| p1 | 1b decisions ×2 per span; 1e `HOOK_DENIED`; 2 raw stored `true`; 3 sizes 65,767 / 131,303 / 393,447 B | byte-identical on 24.20 and 24.24 | yes |
| p3 none | 25/25; 0/21,009; Visa-like 9.9 %; costs ≤ 0.73 ms | 25/25; 0/21,009; 10.1 % (random sample); costs ≤ 0.70 ms | yes |
| p3 no-card-check | 10,003 false redactions | 10,006 (random epoch values) | yes |
| p3 no-private-key-eof | cut-first leaks; BEGIN×2000 7.46 ms | identical; 7.61 ms | yes |
| p4 (24.20 rows) | `l` needs the flag; 6 refusals; linear 494.4 / 485.8 ms vs 6.1 / 6.4 ms | identical non-timing lines; 464.7 / 479.6 ms vs 2.9 / 3.6 ms | yes |
| p5 | 1 MiB × 20 rules 2.7–24.9 ms; evil ends at 501–502 ms; loop ≤ 5.2 ms; fresh worker 0.7–0.9 ms; main-thread mutation 5.3–5.5 s | 24.20: 2.6–22.4 ms, 502 ms, loop ≤ 2.1 ms, 0.7 ms, 5,446 ms; **24.24**: 2.7–15.8 ms, 501 ms, loop ≤ 2.2 ms, 0.7 ms, 5,405 ms | yes |
| p6 | 180,000 items, 1,065 MB; Q1 p95 0.51; Q2 0.39; Q3 0.11; Q4 3.42; Q5 124.7 ms; Q6 14.49; Q6r 3.33, 0 rows | same seed and sizes; Q1 0.23; Q2 0.97; Q3 0.13; Q4 2.92; Q5 315.6 ms; Q6 8.50; Q6r 2.46, 0 rows | yes (all far inside targets) |

## Reviewer's probes (headlines)

- **r1**: the real 0.1.0 server stores a `content` item raw in `unknown_events` (secret included, also in `pg_dump`);
  any item holding U+0000 or a lone surrogate (content, or today's `tool` / `sessionId` fields) answers **503 on every
  retry**, and the valid events in the same batch are not stored; content in a separate top-level body array is
  accepted and stored nowhere by 0.1.0.
- **r2**: PG 17: `text` with U+0000 → 22021; `jsonb` with `\u0000` → 22P05; `jsonb` with a lone surrogate → 22P02; the
  error's `where` (and the server log's CONTEXT line) quotes the JSON around the bad character; a lone surrogate in
  `text` is stored silently changed (U+FFFD).
- **r3**: the real exporter against the real 0.1.0 server with one such event at its head: after 8 s, 0 of the 50
  valid events behind it stored, 8 retries, still retrying (5xx is retried forever).
- **r4**: under `node --import tsx` (the image) the worker inherits tsx on 24.20 and 24.24; **under Vitest it does not**
  (execArgv `--conditions node --conditions development`) and loads only through Node's type stripping, which refuses a
  module with non-erasable syntax (`hooks.ts` parameter property: `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`); `terminate()`
  stops a catastrophic regex (≈16 ms process CPU in the next second, i.e. idle); the progress messages name the rule;
  one worker shared by projects: a second project's batch queued behind a catastrophic one is refused at the same
  deadline (from submission) or waits out the whole deadline (from start).
- **r5**: with four PEM keys earlier in the item, a quoted password value and a card number split by the 73,728-unit
  window edge are **stored in part** after window → redact → cut; without the earlier redactions the cut never
  reaches the edge.
- **r6**: with an app interceptor that trims the messages it sends, the count-based model-input delta never captures
  two tool results of the transcript.

## Diff check of plan r3 (sha256 `b56319f9361c288382f5629f9ae0a56e9aef7eca14555ad6f4a446d0a7880f3b`)

Outputs in `out-r3/`. Same setup as above (Node 24.20.0 and 24.24.0, PostgreSQL 17.7 throwaway cluster).

| Probe | Command (cwd = `<repo>` unless noted) | Output |
|---|---|---|
| p7 (author, real 0.1.0 server) | `PATH=<pg17 bin>:$PATH node research/…/p7-poison-fields-probe.mjs <repo> <pg>` on 24.20 and 24.24 (24.24 twice) | `r-p7-poison-fields.v24.2*.txt` |
| p8 (author) | `node …/p8-pg-log-probe.mjs <repo> <pg db p8> <cluster log>` | `r-p8-pg-log.session.v24.20.txt` |
| p9 (author, model) | `node …/p9-scheduler-probe.mjs {planned,single-shared-fifo,shared-fifo-no-budget,no-project-limit}`; `planned` on 24.24 | `r-p9-scheduler.*.txt` |
| p10 (author, model) | `node …/p10-window-cut-probe.mjs …/p3-redact-builtins-probe.mjs {none,cut-at-window-edge,no-marker-guard}` on 24.20 and 24.24 | `r-p10-window-cut.v24.2*.txt` |
| p11 (author, real `runLoop`) | `node --import tsx …/p11-delta-probe.mts <repo>` | `r-p11-delta.v24.20.txt` |
| r7 (p9 loaded unchanged, scenario lines replaced) | `node r7-scheduler-n-bad.mjs …/p9-scheduler-probe.mjs planned <bad projects> [workers]`: 1, 2, 3 bad at 2 workers; 2 bad at 3 workers; 2 bad on 24.24 | `r7-scheduler-n-bad.txt` |
| r8 (cluster restarted with the plan's four Compose flags server-wide; a non-superuser role) | `node r8-pg-log-serverwide.mjs <repo> <pg db p8> <fresh cluster log>` | `r8-pg-log-serverwide.v24.20.txt` |
| r9 (replacement-worker boot time) | cwd `<repo>/console/server`: `node --import tsx r9-worker-boot.mjs <repo>` and `node r9-worker-boot.mjs <repo>`, 24.20 and 24.24 | `r9-worker-boot.txt` |

Headlines:
- p7: identical to the author's on 24.20 (33/40 → 503; check flags 40/40; refuses index 0 only; walk 1.70 ms). On
  24.24 the single-field rows are identical, but the batch case answers **429 RATE_LIMITED** on both runs (the 41st
  quick post on one key meets the per-key bucket), so its "0/50" is then the rate limit, not the poison.
- p8: byte-identical (5 quoting lines → 0). r8: the four flags set server-wide hold for a non-superuser (it cannot SET
  them back, 42501) and remove the 5 lines, but **primary** messages of type-conversion errors still quote the input
  (3 lines: integer, uuid, timestamptz casts).
- p9: reproduces on 24.20 and 24.24 (B 119/119, ack p99 6–10 ms). r7: with **2 bad projects at the default 2 workers**
  the innocent B and C each lose 15–19 of 119 batches' content to `REDACTION_BUSY` (ack p99 ≈ 270 ms, scaled); 3 bad →
  15 each; 1 bad or 3 workers → 0.
- p10: byte-identical on 24.20 and 24.24 (0/9 leaks; the edge-cut mutation 4/9); the `no-marker-guard` mutation stays
  at 0 leaks and "marker split: false", so p10 does not exercise the marker guard.
- p11: identical (trimmer: nothing missed; 30-turn dated system prompt 1,860 → 149).
- r9: a replacement worker under `node --import tsx` is ready in 52–55 ms warm (71–114 ms cold) on 24.20 and 24.24;
  with plain type stripping it **fails**, because `src/provider/types.ts:3` (where `messageText` lives) has parameter
  properties, like `hooks.ts:183`.
