# Review: Steward Console build plan (Draft r1)

- Plan: `plans/20261216T045901Z-butler-console-v1-plan.md`, **Draft r1**, sha256 `cc140f179619df5aad74b850247db0f41328620706a595ab16e4146b796f0635` (618 lines), branch `docs/console-plan` @ `3136664`. Base `origin/main` = `3595d42` (fetched 2026-12-17; nothing has merged since the plan was written).
- Reviewer: an independent pass following `hms-review-detailed-plan` (plus the `butler` repo skill). This review does not approve the plan, and it is not the owner's approval. I did not edit the plan, as the task required.
- Sources of truth read in full: design `docs/design/20261216T092837Z-steward-console.md` rev 2 (sha256 `d73116f6…`), ADRs `docs/adr/0001`–`0006`, brainstorm decision log `brainstorm/20261216T045901Z-butler-console-v1.md` (C1–C11, sha256 `ff9bc345…`), and the evidence folder `research/20261216-console-plan-premises/` (README, FACTS, every prototype, `MANIFEST.sha256`).
- Code read on `3595d42`: `package.json`, `pnpm-workspace.yaml`, `vitest.config.ts`, `.github/workflows/check.yml`, `src/index.ts:1-20`, `src/telemetry/{events,ids,hooks,pricing}.ts`, `src/telemetry/sinks/{otlp,sqlite}.ts` (cited lines), `src/workflow/run.ts:100-125`, `src/orchestrate/supervisor.ts:66`, `src/loop.ts` (event timing lines), `test/{telemetry-loop,telemetry-propagation,version,storage-contract}.test.ts` (the setups the plan reuses), `pnpm-lock.yaml` (the locked versions). I also read lionidas-web `d2019e33`, read-only: `server/src/db/{backup.ts:120-136,migrate.ts:24-47}` and `.github/workflows/check.yml:18-30`.

## Verdict

**Needs revision.** I found no Critical or High findings. I found **6 Medium** and **13 Low**.

- Three of the Medium findings are acceptance checks that would fail on a correct build, or that can never fail: R1, R2 and R3.
- One Medium finding is a security control from the approved design that the plan dropped without saying so: R5.
- All 19 findings can be fixed inside the approved design. None needs an owner decision. **I have no questions for the owner.**
- F1–F8 are all engineering choices that fit inside the approved design. None needs the owner's approval. F1 and F4 need wording fixes, which are listed in the table below.

## What I replayed (scratch only; nothing was installed into the project)

Setup:

- PostgreSQL 17.12 came from the author's npm-packed `@embedded-postgres/darwin-arm64@17.12.0-beta.19`. Its tarball sha256 `5a435d53…` matches `FACTS.md`. I started a fresh cluster, ran the replays, then stopped and deleted it.
- Node 24.24.0 came from the author's official tarball (sha256 `a729e07b…`, which matches `FACTS.md`). Node 24.12.0 came from nvm.
- The `MANIFEST.sha256` check over the evidence folder passed: every file is OK.
- The worktree's frozen install was the only project dependency used.

| Prototype (author's file, unchanged) | Runs | Result vs the archived output |
|---|---|---|
| `argon2-proto.mjs` | Node 24.12 baseline; Node 24.24 baseline; Node 24.24 `sync` | 24.12: **RED 6/7**, 8 parallel hashes stall the event loop **153.5 ms** (archived 176.8). 24.24: **GREEN 7/7**, p50 16.0 ms, 8 parallel = 43 ms with **0.7 ms** lag (archived 18.4 ms / 54 ms / 0.9 ms). `sync` on 24.24: RED, 123.8 ms lag. The F1 premise holds. |
| `argon2-loop-probe.mjs` | 24.12, 24.24 | 24.12: async ×8 max timer gap 189 ms. 24.24: 17 ms. Same picture as the archive. |
| `ingest-proto.mts` (PG 17.12) | baseline; `no-sort`; `no-dedupe`; `span-key-only` | baseline **GREEN 12/12**. `no-sort` RED (**30** deadlocks in 30 rounds; archived 29). `no-dedupe` RED (21000). `span-key-only` RED (S6b, the other project's rows overwritten). Matches the archive. |
| `exporter-proto.mts` | baseline; `close-break`; `drop-on-401` | 13/13 GREEN. `close-break` RED on T10 only. `drop-on-401` RED on 3 T4 checks. Matches the archive. |
| `backup-snapshot-proto.mts` (pg_dump 18.4 client → PG 17.12) | baseline; `no-snapshot` | baseline GREEN (recorded = restored = 200,000 / 50,000 while 64,400 rows were written meanwhile). `no-snapshot` RED (recorded 222,000 vs restored 225,400). The F2 premise holds. |
| `seams-probe.mts` | once | Fastify 5.12.5: 1.2 MB body → 413. `X-Forwarded-For` from outside the trusted range is ignored. **A body labelled `gzip` is parsed as plain JSON (200).** pg_dump → pg_restore counts are equal. The F6 premise holds. |

Extra measurements (my own scratch scripts; none of them changed the project):

- **Real event size.** 40 runs of `runLoop` + `MockProvider` (6 hops, 2 tools, the prototype's shape) produce 1,360 events. The average event is **360 B** (234–478 B). A 200-event request body, with the `exporter` block included, is **72.4 KB**. This feeds R2.
- **Project delete on a big project.** I seeded one project with 325,000 spans and 550,000 usage rows, with the plan's 0002 schema and every index, and ran `DELETE FROM projects` with `ON DELETE CASCADE`. It took **0.55 s**. So the 10 s pool `statement_timeout` does not threaten E23 at the planned volume. This is not a finding.
- **`engines.node >=24.16` in a workspace member under Node 24.12.** pnpm 10.34.10 and pnpm 11.24.0 both only **warn**, and `pnpm install --frozen-lockfile` exits 0. So E1 does not break the SDK CI job that stays on 24.12. This is not a finding.
- **Node changelog.** In the author's archived `CHANGELOG_V24.md`, #62863 ships in **24.16.0**. Two later entries also touch Argon2: "fix Argon2 validation errors" (#64852) in **24.20.0**, and "derive Argon2 without worker threads" in **24.23.0**. This feeds R18.

Numbers I re-checked against the archived outputs: every figure in plan §2's prototype table matches its `out/*.txt` file (176.8 ms; 18.4 / 19.3 ms; 54 ms / 0.9 ms; 29 deadlocks; 110,600 rows; 237,000 vs 242,800). **One exception:** the T7 number in §5.7 (R3).

## F1–F8: engineering choice, or an owner decision?

| # | Plan's resolution | Verdict | Why |
|---|---|---|---|
| F1 | Console on Node ≥ 24.16 (image 24.24.0). The SDK stays on 24.12. | **Engineering**, wording fix R18 | The design says "Node 24" and names Node's built-in Argon2id (ADR-0005). 24.24 is still Node 24 and still the built-in API. My replay confirms the stall on 24.12 and its absence on 24.24. Docker installs are not affected, and pnpm only warns. The floor should be a version that was actually measured (R18). |
| F2 | The restore check compares against counts taken inside the dump's snapshot. | **Engineering** | The design says "compares row counts" and does not say against what. This only makes the comparison exact. Replay: green with the snapshot, red without it. |
| F3 | An optional `exporter.instanceId`, merged with a per-instance maximum. | **Engineering** | The design's change rule allows adding a field in the same version. The exporter has no installed users yet, so the field costs nothing. It realises the design's "counts per key" without double counting. |
| F4 | An unknown `v` is stored raw in `unknown_events`. | **Engineering**, disclosure fix R19 | The design is silent on unknown versions. Its own trace row ("events from a newer SDK are lost silently") argues for storing them, not refusing them. However, the brainstorm's exploration section proposed "unknown `v` refused with a clear error". That was a proposal, not a C-decision, and the approved design supersedes it. The plan should still say so by name. |
| F5 | An injected clock replaces global fake timers in A1. | **Engineering** | A1's pass threshold (0 lost, 0 duplicated, a simulated hour) is unchanged; only the mechanism is. Record it as a deviation from the design's A1 wording, which §9 already does. |
| F6 | `/v1/events` answers 415 to any non-identity `Content-Encoding`. | **Engineering** | Proven by the seams probe. The SDK never compresses. The design's gzip support covers only `/otlp` (phase 9). |
| F7 | In logins-off mode, a request whose `Host` is not loopback gets 421. | **Engineering**, scope fix R12 | This hardens the owner's C4 rule ("off = localhost only") against DNS rebinding. It removes no confirmed behaviour. |
| F8 | The runs index includes `span_id`. | **Engineering** | Required by the design's own cursor `(started_at, span_id)`. |

## Coverage

- **Brainstorm C1–C11.** C3, C4, C5/C6, C7, C8, C10 and C11 all map to arc rows. C1, C2 and C9 are superseded entries. The UI sketch round is phase 2. The brainstorm's "one-command start (npx/Docker)" is met by Docker. npx needs Steward to be published, which the brainstorm itself calls a separate follow-up (plan §3.5).
- **Design SDK changes.** All 7 rows map to a phase/PR in §3.3.
- **A1–A14.** All of them map to a phase.
- **Elements E1–E14.** All mapped.
- **Failure-mode table.** Every "now" row is in phase 1 or named for phase 3/5/6.
- **Data-model tables.** Each one has a creating phase (E30).
- **Missing.** The design's T12 control "update bot" (R5). The Operations row "Postgres `shared_buffers` 1 GB" and "retention hourly" (R9, R10).
- **Negative claims I tried to falsify:**
  - `exports` exists in `package.json` with `"."`, so adding subpaths does not break the barrel.
  - The root `vitest.config.ts` includes only `test/**`, so the console suites cannot fail the SDK job under `CI=1`.
  - `hooks.ts` and `events.ts` import only types plus `ids.ts`, so the E13 subpath imports really avoid `better-sqlite3` and tree-sitter.
  - `runId` is a span id, so it is renumbered with the other ids.
  - The spawn fixture's child `sessionId` is deterministic (a sha256 of the goal, `supervisor.ts:66`).
  - The workflow `sessionId` is **not** deterministic (R1).

## Findings

| ID | Sev | Where (plan) | Evidence | Consequence | Correction | Verify |
|---|---|---|---|---|---|---|
| R1 | Medium | §5.7 Files (`test/contracts/record.ts` normalisation), done-when 3 | `src/workflow/run.ts:109` makes the workflow run id `wfr_${randomUUID().slice(0,12)}`, and `:120`/`:80` emit it as `sessionId`. The plan only renumbers trace/span ids, `ts` and `ms`. | The `workflow-pause-resume` fixture changes on every run. `test/contracts-events.test.ts` fails on a correct build, or the fixture gets dropped quietly. | Normalise `sessionId` too: each distinct value becomes `sess_<n>` in order of first appearance. Alternatively, record that scenario with a fixed workflow run id. Then list every field the normaliser rewrites. | Run the regenerate test twice in a row; it is green both times. A mutation that removes the `sessionId` rewrite turns it red. |
| R2 | Medium | §5.10 done-when 1 (A1: "413 to bodies over 100 KB") | Measured: 200 real events = **72.4 KB** of body (average event 360 B). The default `batchSize` is 200. | A1's 413 leg never fires, so the split path is never proven against the real Console. A1 passes even with "drop on 413". | Put the test threshold below a real batch (for example 40 KB), and assert `stats().splits > 0` and `dropped === 0` after the 413 period. | Add an A1-level mutation, "exporter drops on 413", which must turn A1 red. |
| R3 | Medium | §5.7 Tests ("T7 asserts the newest 800 of 1,300 are delivered when `maxQueue` is 1,000") | The prototype's T7 asserts `dropped === 300` and `stored === 1000` (`exporter-proto.mts:209`; `out/exporter.none.txt`: "dropped 300 stored 1000"). | A correct exporter fails the planned test, or the bar gets changed during the build. | Change the line to "the newest 1,000 of 1,300 delivered, 300 counted as dropped", which matches the proof. | T7 is green on the ported exporter, and the `drop-newest` mutation turns it red. |
| R4 | Medium | §5.11 Deployment shape (`POSTGRES_USER=steward` = superuser "so `CREATEDB` holds") | The design's failure-mode row says "the Console role has `CREATEDB`". Nothing in phase 1 needs more: `gen_random_uuid()` is built in, and the backups use `pg_dump`/`pg_restore --no-owner`. | The internet-facing app connects to Postgres as a superuser. Any SQL-injection bug in hand-written SQL then reaches `COPY … PROGRAM`, which gives a shell in the Postgres container (threats T3 and T5). | In Compose, give the superuser its own password, and add an init script that creates a login role `steward_console` with `CREATEDB` (not superuser) that owns the `steward` database. The external-Postgres block documents the same role. | Compose smoke test: `SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user` returns `f, t`. The A5/restore-check tests run as a non-superuser `CREATEDB` role in CI. |
| R5 | Medium | §3 arc, §5.11, §6 (absent) | Design §Security, T12: "frozen lockfile, **update bot**, pinned image tags, build provenance attestation". `.github/` holds only `workflows/check.yml`, and the plan never mentions an update bot. | The plan drops an approved security control without saying so. Pinned images (`node`, `postgres`, `caddy`, PGDG client) and the pinned Action SHA go stale with known CVEs and nothing to flag them. | Add `.github/dependabot.yml` (ecosystems npm, docker for `console/deploy`, github-actions) to stage 1.5, the first stage that pins images. Or name it explicitly for phase 3 with the image publishing. | The file exists, and a run of GitHub's Dependabot config check passes. |
| R6 | Medium | §4 E28 (`login`, `login_failed` in `audit_log`); 0001 `audit_log.ip inet` | The design's privacy table keeps the audit log forever "(small)", with actor names. Failed logins come from the internet, and the throttle allows up to 50 per IP per 15 min from every IP. | `audit_log` stops being small: it grows without limit, driven by attackers. It also keeps personal data the design never listed, such as the email someone tried and their IP address, forever. | Give login events their own retention class (for example 90 days, matching `job_runs`) in the 1.5 retention job and the A11 list. Write the IP only on these rows, and disclose it in `docs/console.md` privacy notes. Alternatively, count failed logins only and don't write rows for them. | An A11 test: login rows older than 90 days are deleted and change rows are kept. A scripted 200-attempt flood grows the table by at most the throttle's admitted count. |
| R7 | Low | §5.10 Request flow ("per-type Zod 4 `looseObject`s as in the prototype") | `ingest-proto.mts` validates `status` with `z.enum([...])`. Plan 0002 removes CHECKs on `kind`/`status` on purpose, so that a later value never needs a rebuild. | A newer SDK that adds a status value in the same `v` (the design allows "add a field = same version") gets those items rejected one by one as `INVALID_EVENT`. They are lost, which goes against Q6. | Validate `status`, `kind`-like fields and `errorCode` as bounded strings (≤ 32/128 chars), not enums, to match the schema's no-CHECK rationale. | Route test: a `tool.end` with `status: 'cancelled'` is stored with that status. |
| R8 | Low | §5.11 (pre-migration dumps; restore-check scratch DBs) | `pre-migration.<from>-<to>.<stamp>.dump` is outside the "keep 14" rule. A crash during the restore check leaves `steward_restore_check_<stamp>` behind. | Two stores grow with nothing to prune them: one full dump per upgrade, and orphan databases on the same disk. | Keep the newest 3 pre-migration dumps. At the start of each restore check, drop any `steward_restore_check_%` database older than 1 day. Add both to the A11 list. | Tests: 5 seeded pre-migration dumps leave 3, and a stale scratch database is dropped. |
| R9 | Low | §5.11 Objective / done-when 2 | The design's Operations row says "retention hourly, backup daily 03:00 UTC, restore check weekly". The plan names only 03:00. Its edge case covers "no double dump" but not catching up. | If the server is off or restarting at 03:00, Q5's "≤ 24 h loss" fails for a day. The retention and restore-check schedules are left to the implementer. | Write the schedule down: retention hourly; restore check weekly (name the day); backup at 03:00 UTC, plus at start and on each tick when the newest good dump is more than 24 h old. | A schedule test with an injected clock and a "last dump 30 h ago" fixture causes one dump. |
| R10 | Low | §5.11 compose / Dockerfile | `depends_on: postgres: condition: service_healthy` needs a `healthcheck` on the `postgres` service, because the official image has none. The design's `shared_buffers` 1 GB is absent. Install with `--filter …...` also pulls the SDK's native `better-sqlite3`, which the Console never loads. | `docker compose up` refuses to start the console ("no healthcheck"). Postgres runs on the 128 MB default. The image build may need a compiler or a prebuild download it does not use. | Add `healthcheck: pg_isready -U … -d …` and `command: postgres -c shared_buffers=1GB`. State how the image install treats native builds (for example `--ignore-scripts`, or `pnpm deploy` of the console package). | The CI Compose smoke test (already planned) reaches healthy. `SHOW shared_buffers` returns 1GB. |
| R11 | Low | §4 E20; §5.10 step 1 ("parse `stw_<id>_<secret>`") | The secret is base64url, whose alphabet contains `_` and `-`. About 49% of 43-character secrets contain at least one `_`. | A `split('_')` parser refuses about half of the valid keys with 401, and the exporter then holds their queues forever. | Specify the parser as `^stw_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$`. | Key test: a generated key whose secret contains `_` and `-` authenticates. Add a mutation for the split-based parser. |
| R12 | Low | §4 E9, §5.6 (421) | The plan does not say whether the `Host` check also covers `/v1`. The exporter maps an unknown 4xx to "drop as rejected" (§5.6). | If it covers `/v1`, a local app using a hosts-file alias silently drops every batch. | Limit 421 to `/api` (keys already protect `/v1`), and list the loopback names (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`) with the port. | Logins-off tests: `/api` with `Host: evil.example` → 421; `/v1/events` with a valid key and that Host → 200 (or a decision documented if not). |
| R13 | Low | §5.10 Request flow (auth → bucket → media type → body) | Fastify parses the body before `preValidation`/`preHandler`. Only `onRequest`/`preParsing` hooks run before parsing. | If the key check lives in a preHandler, every unauthenticated 1 MiB body is parsed before the 401 (threat T4). It also comes back as Fastify's own 415/400 instead of the plan's codes. | Put the key auth, the bucket and the `Content-Encoding`/type check in `onRequest` hooks on the `/v1` scope. | Test: a bad key plus a malformed 1 MiB body → 401 `KEY_INVALID` (not 400). |
| R14 | Low | §5.9 done-when 12 vs done-when 3; §5.11 done-when 6 | The logs "never contain … token", yet the claim token is printed once to stdout and must appear in `docker compose logs`. | The two checks contradict each other unless the plan names the exception. | The claim token is written by one dedicated stdout writer, outside pino, exactly once. The log-scan test allows exactly that one line and nothing else. | The log-scan test and the claim test are both green. A mutation that logs the token through pino turns the scan red. |
| R15 | Low | §5.10 done-when 6 (`rejected_items`) | The prototype adds `rejected.length` on every write (`ingest-proto.mts:186`). A resent batch after a lost ack is written again. | The per-key rejected count is inflated by retries, which is the same double counting F3 fixed for the exporter's own counts. | Either document `rejected_items` as an attempt counter (not unique items), or skip the increment when the batch had nothing new (accepted rows all conflicted). | A replay test: the same batch with 1 invalid item posted twice; the documented count is asserted. |
| R16 | Low | §4 E10 | The prototype opens the counting transaction as `REPEATABLE READ READ ONLY` (`backup-snapshot-proto.mts:27`). Under `READ COMMITTED`, each count takes a fresh snapshot. | An implementer who leaves out the isolation level gets the red result the plan's proof exists to prevent. | Name `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` in E10, and add "count under READ COMMITTED" to 1.5's deliberate-break round. | The mutation turns A5 red under a concurrent writer. |
| R17 | Low | §6 | The owner's rule is "new runtime dependencies need explicit owner OK rows". The plan says "this plan's approval covers them". `@fastify/cookie ^11.1.6`, but Fastify-5 support was read from 11.1.5 (`FACTS.md`); latest is 11.1.6 (`npm-view-versions.txt`). Its `cookie@^2` is also new to the lockfile (it holds 0.7.2/1.1.1). | A general "go" could be read as approving 1 npm package, tsx as a runtime dependency, 3 images, 1 apt package and 1 Action without anyone ticking them. | Add an "Owner OK" column (empty), or one line in the handoff asking for an explicit OK of the §6 phase-1 rows. Re-read `peerDependencies`/`fastify` in 11.1.6 at stage 1.3. | The column exists, and the stage 1.3 PR body quotes the 11.1.6 manifest line. |
| R18 | Low | §4 E1 | Measured non-blocking on 24.20, 24.24 and 26.5. No measurement exists for 24.16–24.19. Argon2 changed again in 24.20 (validation errors) and 24.23 (derivation without worker threads). | The `>=24.16` floor rests on one changelog line and no measurement. | Either measure 24.16.0 with `argon2-loop-probe.mjs`, or set the floor to the lowest measured version (`>=24.20`). Keep the boot warning matched to the same number. | The archived probe output exists for the chosen floor. |
| R19 | Low | §4 E5 / §9 F4 | Brainstorm "Security shape (proposal)": "schema-version check (unknown `v` refused with a clear error)". | A reader cannot tell that the plan departs from the brainstorm on purpose. | Cite that line in F4, and say the approved design's Q6/trace row supersedes it (store raw, count, show on the System page). | — |

Also checked and accepted, with no finding:

- E23 deletes `project_keys` together with the project, while the design's table says keys are "kept (audit)". The `audit_log` still holds every `key_created`/`key_revoked` row. The delete is fast at the planned size (0.55 s, measured). Suggestion: put the deleted key ids in the `project_deleted` audit detail.
- Stage 1.3 is large: 13 test files and the whole accounts module. Splitting projects and keys into their own PR is optional; the review does not require it.

## Questions for the owner

None. Every finding above has a fix inside the approved design and C1–C11.

## Edits the plan needs (author to apply in r2)

1. §5.7 normalisation: add the `sessionId` rewrite (R1). Change the T7 line to "newest 1,000 of 1,300, 300 dropped" (R3).
2. §5.10 done-when 1: set the 413 threshold below a real 200-event body, which is 72.4 KB measured. Assert `splits > 0`. Add the A1-level "drop on 413" mutation (R2). Request flow: name the `onRequest` hooks (R13), the key regex (R11), and the string-typed `status` (R7). Done-when 6: say what `rejected_items` counts (R15).
3. §5.11: add the non-superuser `CREATEDB` role (R4), `dependabot.yml` (R5), the job schedule with backup catch-up (R9), pre-migration and scratch-DB pruning (R8), the Postgres healthcheck and `shared_buffers`, and the native-build note (R10).
4. §4: E9 scope and the loopback names (R12). The E10 isolation level (R16). The E28 retention class (R6). The E1 floor (R18).
5. §5.9: the claim-token exception in done-when 12 (R14).
6. §6: an "Owner OK" column or an explicit ask (R17).
7. §9: cite the brainstorm's "unknown `v` refused" proposal in F4 (R19).
8. Status and Review lines: point at this file and set r2 to "awaiting re-review".

## What this review cannot certify (needs execution)

- The real exporter and Console code. Every prototype is a model of the seam, and the stage tests must re-prove it.
- Docker image builds, the Compose smoke test, Caddy certificates, and Vitest on Node 24.24 x64 runners. Docker was down here; CI is the only proof.
- Argon2 timing on the 6-vCPU server, the A2 server measurements (phase 3), and the restore-check duration against Q5's ≤ 1 h on real data.
- The lionidas-web citations other than the ones read above (`sessions.ts`, `setup.ts`, `audit.ts`, the Dockerfile lines) were not re-read.

## Revision history

- 2026-12-17: review of Draft r1 (sha256 `cc140f17…`). Needs revision: 0 Critical / 0 High / 6 Medium / 13 Low; no owner questions; F1–F8 all engineering choices inside the approved design.
