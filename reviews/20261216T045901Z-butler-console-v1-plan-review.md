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


---

# r2 re-review (2026-12-17)

- Plan: **r2**, sha256 `94a71ed01484250f0b26248fed2b98e417bc8ea5a022a679f3801e594b52d1be` (691 lines). Plan commit `b9d95b3`; evidence commit `a94eb73`. Base `origin/main` is still `3595d42` (fetched again; nothing has merged since).
- Scope (loop mode):
  - the r1 → r2 diff of the plan (479 diff lines, read in full);
  - the r2 research changes: `FACTS.md`, `README.md`, the one-line change to `exporter-proto.mts`, and five new probe files: `event-size-probe.mts`, `onrequest-probe.mts`, `role-restore-probe.mts`, `replay-extras-probe.mts`, `native-build-probe.sh`.
  - Settled r1 text was not reopened, except where an r2 fix interacts with it (N5).
- The r1 verdict above stays as the record for r1. The plan was not edited.

## Verdict on r2

**Needs revision (small).**

- All 19 r1 findings are closed in the plan text, and every one that has a probe was replayed green.
- The new content brings in **3 Medium and 5 Low** findings (N1–N8). N5 is pre-existing text that review r1 missed; I found it while checking the R10 fix.
- Every fix fits inside the approved design.
- **Owner question:** only the dependency OK the plan already asks for in §6 and §10. There is no other question.

## Replays (scratch only; nothing installed into the project)

Setup:

- PostgreSQL 17.12, the same embedded tarball (sha256 `5a435d53…`). A fresh cluster with `--auth-host=scram-sha-256`, matching the r2 probes. It was stopped and deleted afterwards, and the dump file left in `/tmp` was removed.
- Node 24.16.0: the author's tarball, sha256 `39189dab…`. I checked it myself against `nodejs.org/dist/v24.16.0/SHASUMS256.txt`, and it matches.
- `MANIFEST.sha256`: every file OK.

| Probe (author's file, unchanged) | Runs | My result | Matches archive? |
|---|---|---|---|
| `argon2-proto.mjs` on Node **24.16.0** | baseline | GREEN 7/7. p50 16.8 ms; 8 parallel hashes 49 ms, event-loop lag **0.8 ms** | yes (archive: 2.2 ms lag, p50 16.6) |
| `argon2-loop-probe.mjs` on 24.16.0 | 2 rounds | async ×8 max timer gap 12–13 ms | yes (archive 8–18 ms) |
| `exporter-proto.mts` (T7 tightened) | baseline; `drop-newest` | 13/13, T7 "dropped 300 stored 1000 newest kept true". `drop-newest`: T7 FAIL, "newest kept false" | yes |
| `event-size-probe.mts` | threshold 40,000 | events 1,360, avg 352 B; 200-event bodies 70,703–70,840 B; 100-event bodies 35,347–35,487 B; GREEN | byte-identical |
| `onrequest-probe.mts` (Fastify 5.12.5) | baseline; `prehandler` | GREEN 4/4. `prehandler` RED 1/4: 400 with parsed=1; 413 instead of 401; 415 but parsed=1 | yes |
| `replay-extras-probe.mts` | baseline; `counter`; `serial-unknown` | GREEN 2/2; counter → 3 (RED); serial → 6 (RED) | yes |
| `role-restore-probe.mts` (pg_dump 18.4 client) | baseline; `read-committed`; `no-createdb` | GREEN 5/5: `rolsuper f, rolcreatedb t`; `COPY … TO PROGRAM` → 42501; stale scratch database dropped; recorded = restored = 200,200 while 77,400 rows were written. `read-committed` RED: 218,600 vs 200,200. `no-createdb` RED: 42501 "permission denied to create database" | yes (numbers differ by run, verdicts identical) |
| `native-build-probe.sh` | not replayed | — | Accepted on the archive. It is a darwin-only probe; the Linux image build in CI is the real proof. |

Other checks:

- **`@fastify/cookie` 11.1.6.** The tarball's sha256 `91c13fba…` matches `FACTS.md`. `index.js:223` reads `fastify: '5.x'`. There are no `peerDependencies`, and the dependencies are `cookie ^2.0.0` and `fastify-plugin ^6.0.0`.
- **My own probes, written for the new content** (scratch `rej-probe.mts`, plus a `pg-connection-string` parse check):
  - Two identical rejected items in one batch under the r2 `ingest_rejections` upsert give **21000** ("ON CONFLICT DO UPDATE command cannot affect row a second time"). The same case on `unknown_events` (`DO NOTHING`) is fine.
  - 30 rounds of two concurrent batches with the same items in opposite order, with no sort, give **29 deadlocks on `ingest_rejections` and 30 on `unknown_events`**. Sorted by `item_sha256`, they give **0 and 0**.
  - `DATABASE_URL` built with the r2 probe's own password `p@ss&word:/x` parses as host `ss&word`, database `x@postgres:5432/steward`. Passwords containing `#` or `?` throw "Invalid URL".
  - The official `postgres:17` `docker-entrypoint.sh:297` starts the init-time temporary server with `listen_addresses=''`, so it listens on the unix socket only. The Dockerfile has no `HEALTHCHECK`.

## R1–R19: closed or not

| R | Closed? | Evidence in r2 |
|---|---|---|
| R1 | **Closed** | §5.7 Files lists the exact fields the normaliser rewrites, including `sessionId → sess_<n>`. There is a byte-equality test on every other field, a "green twice in a row" check, and a break-round item for the missing rewrite. |
| R2 | **Closed** | A 40,000 B limit, plus `splits > 0` and `dropped 0`, and an A1 drop-on-413 mutation. Replayed byte-identical. Any 200-event body is at least 200 × 226 B, which is over 40 KB, so A1's different run shape still splits. |
| R3 | **Closed** | The T7 text is "newest 1,000 of 1,300, 300 dropped". The prototype now checks all 1,000 (replayed). |
| R4 | **Closed**, with a new issue N3 | E35 and the init script; the superuser has its own password; the smoke test checks `rolsuper/rolcreatedb`; CI runs as a non-superuser. Replayed. |
| R5 | **Closed**, with a new issue N8 | E36 `dependabot.yml` with 4 ecosystems, a test, and a §6 row. |
| R6 | **Closed**, with a new issue N7 | E28 `login_events` (90 days); `audit_log.ip` removed; flood ≤ 50 rows; privacy notes; §10 note to the owner. |
| R7 | **Closed** | E31; the request flow says the validator uses bounded strings, not enums; a `cancelled` test and an enum mutation. |
| R8 | **Closed** | E38: keep 3; scratch databases older than 1 day dropped; digits-only names (with a recorded failure as the reason); tests. |
| R9 | **Closed**, with a new issue N2 | E37 schedule with catch-up; injected-clock tests. |
| R10 | **Closed**, with new issues N4 and N5 | E39 healthcheck, `shared_buffers`, `shm_size`, `--ignore-scripts`. |
| R11 | **Closed** | E20 regex; a test with a key holding `_` and `-`; a `split('_')` mutation. |
| R12 | **Closed** | E9 limited to `/api`; loopback names listed; a `/v1` test and mutation; §5.6 row updated. |
| R13 | **Closed** | E32 `onRequest` hooks; a bad key with a malformed 1 MiB body → 401 test; mutation. Replayed. |
| R14 | **Closed** | E33 dedicated writer; the scan covers pino and stdout; mutation. |
| R15 | **Closed**, with new issues N1 and N6 | E34 `ingest_rejections` rows and `unknown_events` unique hash. Replayed. |
| R16 | **Closed** | E10 names `REPEATABLE READ READ ONLY`; READ COMMITTED mutation. Replayed RED as intended. |
| R17 | **Closed** | §6 "Owner OK" column (empty); §5.12 asks before stage 1.2; the 11.1.6 manifest line was verified above. |
| R18 | **Closed** | 24.16.0 measured and replayed green. The floor `>=24.16` and the boot warning use the same number. |
| R19 | **Closed** | E5 and F4 cite the brainstorm's line 111 as superseded by the design. |

Superseded-wording grep, plan body above `## Review`:

- `100 KB`, `POSTGRES_USER`, `this plan's approval covers`, `split('_')`: 0 hits each.
- `rejected_items`: 1 hit (E34, saying it is removed).
- `newest 800`: 1 hit (§2, recorded as the r1 history).
- `ip inet`: 1 hit (`login_events` only, which is intended).
- `as in the prototype`: 1 hit (§5.8 migrator race, unrelated).

## New findings in r2's content

| ID | Sev | Where (r2) | Evidence | Consequence | Correction | Verify |
|---|---|---|---|---|---|---|
| N1 | Medium | E34; §5.10 migration 0002 (`ingest_rejections`, `unknown_events`); E3 | Replayed: two identical rejected items in one batch → **21000** under `ON CONFLICT (key_id, item_sha256) DO UPDATE`. Opposite-order concurrent batches → 29 / 30 deadlocks; 0 / 0 when sorted by hash. E3 de-duplicates and sorts **spans** only, and the plan's own S3 treats "a batch holding the same events twice" as a real input. | A batch carrying a duplicate rejected item (for example, an app with the wrong `projectId` whose batch holds a resent event, or two `{}` items) fails whole with 503. The exporter keeps that head batch and retries it forever (E18), so the key's ingest stalls until overflow drops events. Concurrent overlapping batches hit 40P01 → 503. | Extend E3 to these two tables: de-duplicate rejected and unknown items by `item_sha256` in memory, and sort both arrays by `item_sha256`, before their statements. | §5.10 tests: (a) one batch with the same `PROJECT_MISMATCH` item twice → 200, one `ingest_rejections` row; (b) the S9 opposite-order test extended to unknown and rejected items → 0 deadlocks. Break round: "no dedupe of rejected items" (21000) and "unsorted unknown items" (deadlocks). |
| N2 | Medium | E37; §5.11 done-when 7, edge cases | E37 runs a backup "on **any tick** when the newest good dump is more than 24 h old", and a restore check "on any tick when the last good one is more than 7 days old". The plan's own edge cases include persistent failures: backup directory not writable, disk full, restore check without `CREATEDB`, and restore check with no dump yet (`skipped`). | A persistent failure starts a full `pg_dump` (or a full restore) **every minute**: about 1,440 runs and `job_runs` rows a day. That loads the database, rewrites `.part` files on a full disk, and buries the System page's last-failure line. | Catch-up runs only when the last **attempt** of that job, whatever its outcome, is more than 1 h old (backup) or 6 h old (restore check). A `skipped` run counts as an attempt. With backups off (`STEWARD_CONSOLE_BACKUP_DIR` unset), neither job is scheduled. | Injected-clock test: an unwritable backup directory over 3 h → at most 3 backup attempts. No dump yet over 24 h → at most 4 `skipped` restore-check rows. Break-round item: "catch-up keyed on the last good run only". |
| N3 | Low | §5.11 compose (`DATABASE_URL` uses the role; init script with `${STEWARD_DB_PASSWORD}`) | Measured: `pg-connection-string` parses `postgres://steward_console:p@ss&word:/x@postgres:5432/steward` (the r2 probe's own password) as host `ss&word`, database `x@postgres:5432/steward`. `#` and `?` throw "Invalid URL". A shell-built `CREATE ROLE … PASSWORD '${…}'` breaks on `'`. | A password that `role-restore-probe` "proved" works for `pg_dump` stops the Console itself from connecting, with a confusing DNS error. A quote in the password breaks first-time init, or allows SQL in the init script. | `console.env.example` generates the password as hex (`openssl rand -hex 32`) and documents the allowed characters. The init script passes it with `psql -v pw="$STEWARD_DB_PASSWORD"` and `PASSWORD :'pw'`. Compose builds `DATABASE_URL` only from that hex value, or the Console reads `PG*` variables. | A config test: a password with `/ # ? @ '` is either refused at config load with a clear message, or connects. The Compose smoke test uses a generated password. |
| N4 | Low | E39 healthcheck `pg_isready -U steward_console -d steward` | `docker-entrypoint.sh:297` (postgres 17 bookworm): the init-time temporary server uses `listen_addresses=''`. `pg_isready` without `-h` checks the unix socket, so it reports ready **while the init scripts are still running**. | On first install, `service_healthy` can fire before `steward_console` exists or TCP is open. The 60 s boot retry (§5.8) usually covers this, but only if authentication errors (28P01/28000) are retried too, and the plan does not say so. | Use `pg_isready -h 127.0.0.1 -p 5432 -U steward_console -d steward`; TCP is closed during init. State in §5.8 that the boot retry also retries authentication errors for its 60 s. | The Compose smoke test runs on a fresh volume (it already does). A §5.8 unit test: a 28P01 on the first 2 attempts, then success → boot continues. |
| N5 | Medium | §5.11 compose (all services); §5.8 edge case "exit 1 (Compose restarts it)" | **Pre-existing r1 text that review r1 missed.** No service has a `restart:` policy. The Compose default is `"no"`. | The plan's own boot path (exit 1 after 60 s) never comes back. After a host reboot or a crash, Caddy, Console and Postgres stay down until someone runs `compose up`. Apps queue events and then drop them past `maxQueue`. | Add `restart: unless-stopped` to `caddy`, `console` and `postgres`. | The Compose smoke test: `docker compose kill -s SIGKILL console` → the console is healthy again within 60 s. `docker compose config` shows the policy on all three services. |
| N6 | Low | E34 ("the per-key rejected number … is the count of those rows (kept 30 days)") | The design stores a per-key rejected count (`§Data model` `project_keys` "dropped and rejected counts"; failure row "`rejected` per key"). r2's number is a rolling 30-day window that **goes down** as rows age out. | A UI or API reader sees "rejected: 0" for a key that rejected thousands of items 31 days ago. The meaning changed silently. | Keep the rows for idempotence, but also add `project_keys.rejected_total bigint`, raised in the same transaction by the number of rows actually inserted (`INSERT … ON CONFLICT … DO UPDATE … RETURNING (xmax = 0)`, or a separate `DO NOTHING` insert counting `rowCount`). Alternatively, name the field "rejected items, last 30 days" everywhere and record it as a deviation. | Resend test: the total stays 1 after 3 posts. A retention test: the total is unchanged after the rows age out. |
| N7 | Low | §5.9 migration 0001 `login_events.email_typed CHECK (length ≤ 320)`; login route | The plan caps the column, but no login body schema caps `email`; nothing else in §5.9 bounds it. | An attacker-typed 10 KB email fails the insert's CHECK. The failed login answers 500 instead of 401, and no row is written. | The login, setup, invite and reset bodies cap `email` at 320 and `password` at a stated maximum (for example 1,024), with 400 `INVALID_INPUT` before any hash or insert. | Tests: a 321-character email → 400 and no row; a 2 MB password → 400 (or 413), never an Argon2 run. |
| N8 | Low | E36 `dependabot.yml` | E36 groups minor and patch updates only, so **majors arrive as their own PRs**. DC1 says Postgres 17 only; E1 says Node 24. A `postgres:17.12 → 18.x` bump cannot start on an existing 17 data volume (it needs `pg_upgrade`), yet the Compose smoke test uses a fresh volume and goes green. | The owner merges a green Dependabot PR, and the production database container then refuses to start. | Add `ignore: [{ dependency-name: "postgres", update-types: ["version-update:semver-major"] }]` and the same for `node`. Major upgrades become planned work with a runbook. | `dependabot.test.ts` asserts both ignore rules. |

## Questions for the owner

Only one, and the plan already asks it. Before stage 1.2 starts, please give an explicit OK, row by row, for the phase-1 dependencies in §6:

- one new npm package, the cookie plugin (which brings a newer `cookie` library with it);
- the TypeScript runner moving from a development tool to something the server runs on;
- three Docker images (Node 24.24, Postgres 17.12, Caddy 2.11.9);
- the Postgres 17 client from the PostgreSQL apt repository;
- one pinned GitHub Action for Postgres in CI;
- Dependabot opening update PRs.

My recommendation: OK all of them. Each one is required by the approved design or replaces something weaker, and all versions are pinned.

The sign-in records note in §10 (logins kept 90 days with the email typed and the IP address) is an engineering choice disclosed for information. It is not a blocking question.

## Edits r3 needs

1. E3 and E34: de-duplicate and sort rejected and unknown items by hash; add the two tests and two mutations (N1).
2. E37: catch-up rate keyed on the last attempt; skipped runs count; no schedule when backups are off; add the tests (N2).
3. §5.11: a hex password, the psql `-v` quoting and the URL rule (N3); TCP `pg_isready` plus an auth-error retry in §5.8 (N4); `restart: unless-stopped` on all services, with a smoke check (N5).
4. E34 / migration 0001: `rejected_total`, or the renamed field plus a deviation note (N6).
5. §5.9: body caps for `email` and `password` (N7).
6. E36: major-version `ignore` rules for `postgres` and `node` (N8).

Each fix is stated word for word above, so a further full pass is not needed. A diff-only check of r3 against N1–N8 is enough.

## Still to validate during implementation

The Linux image build with `--ignore-scripts`; the Compose smoke test (Docker is down here); Dependabot's first run on GitHub; Vitest on Node 24.24 x64 runners. Server-side Argon2 and A2 timings remain open as in r1.

## Revision history (review)

- 2026-12-17: r1 reviewed: Needs revision (6 Medium, 13 Low).
- 2026-12-17: r2 re-reviewed (sha256 `94a71ed0…`): R1–R19 all closed. New: 3 Medium (N1, N2, N5), 5 Low (N3, N4, N6, N7, N8). Needs revision (small). Owner question: the §6 dependency OK only.


---

# r3 diff check (2026-12-17)

- **Plan reviewed:** r3, sha256 `2645448d78f4ce2e1f9136b01e60f76c1cb480269ca92f50540dbef988f5309a` (716 lines). Plan commit `bca6f99`; evidence commit `e90b4e0`. Base `origin/main` is still `3595d42`.
- **Scope (diff only, as proposed in the r2 re-review):** `git diff 96cd415..bca6f99`.
  - Plan: 210 diff lines, read in full.
  - Research: the `FACTS.md` and `README.md` additions, the six new probes (`rej-dedupe-probe.mts`, `schedule-probe.mts`, `role-init-probe.sh`, `db-url-probe.mts`, `isready-probe.sh`, `pgcodes.mts`, all read in full), their 14 output files, and `MANIFEST.sha256`.
  - Unchanged text was not reopened. The plan was not edited.

## Verdict on r3

**Ready for owner approval.**

- N1–N8 are all closed. Each fix is in the plan text, it is tied to a test and a mutation that must fail, and every probe replays as the author claims.
- The changed lines add **2 Low** findings (P1, P2). Both are wording fixes that can go into the stage 1.2 and stage 1.5 PRs; neither needs an r4. P1 would also be caught by the planned Compose smoke test on a fresh volume.
- **Owner question:** only the §6 dependency OK, unchanged from r2.

## Replays

- **Setup.** PostgreSQL 17.12 from the same embedded tarball (sha256 `5a435d53…`). A fresh cluster with scram-sha-256 auth and a random superuser password. It was stopped and deleted afterwards, together with the socket-only cluster the readiness probe creates. Node 24.12.0, using the worktree's frozen install only. `MANIFEST.sha256`: every file OK.

| Probe (author's file, unchanged) | Runs | My result | Matches archive? |
|---|---|---|---|
| `rej-dedupe-probe.mts` | baseline + 4 mutations | baseline GREEN 6/6: one row each for the same rejected or unknown item twice; total 1 after 4 posts, still 1 after retention; **0 deadlocks**; total 1,201 = distinct items. `no-dedupe` → 21000. `unsorted` → **16** deadlocks. `total-per-request` → 4. `upsert-counts-all` → 3. All red. | yes; the archive has 21 deadlocks, and only the count varies between runs |
| `schedule-probe.mts` | baseline; `last-good-only` | GREEN 5/5: 3 attempts in 3 h; 4 skipped checks in 24 h; catch-up at `10:00` then `03:00`; 0 runs with backups off; 7 dumps and 1 Sunday check. Mutation RED: **181** attempts, **1,441** skipped. | identical |
| `role-init-probe.sh` | baseline; `shell` | GREEN: both the hex password and `p@ss&w:rd/x#y?z'q` create the role and log in. `shell` RED: `unrecognized role option "q"`. | identical |
| `db-url-probe.mts` | baseline; `no-check` | GREEN 4/4. `no-check` RED 3/4: host `ss&word`, database `x@postgres:5432/steward`, password `"p"`. | identical |
| `isready-probe.sh` | once | Socket-only server: `pg_isready` on the socket exits 0; with `-h 127.0.0.1` it exits 2 ("no response"). A missing role and a wrong password both give `password authentication failed`. | identical |
| `pgcodes.mts` | once | missing role **28P01**; wrong password **28P01**; missing database **3D000** | identical |

My own checks on the changed lines (scratch only):

- `psql -v pw="ab'c" -c "CREATE ROLE … PASSWORD :'pw'"` gives **syntax error at or near ":"**, because psql does not substitute `:'pw'` inside a `-c` string. The same SQL fed on stdin (heredoc) works. This feeds P1.
- The URL rule's regex copied from `db-url-probe.mts` **refuses** `…/steward?sslmode=require` and `…?sslmode=verify-full&sslrootcert=…`, and accepts `[::1]:5432`. node-postgres 8.23.0 also reads `PGSSLMODE` (`connection-parameters.js:26`). This feeds P2.
- `INVALID_REQUEST` is the plan's existing 400 code (§5.3 line 244); my r2 text said `INVALID_INPUT`, and the plan was right to keep its own code.

## N1–N8: closed or not

| N | Closed? | Where in r3 |
|---|---|---|
| N1 | **Closed** | E3 now covers the hash-keyed tables: de-duplicate and sort by `item_sha256`. E34 is a single upsert statement run after that step. §5.10 done-when 4 adds the same-item-twice test and the extended S9 (40 + 40 items, 0 deadlocks). The break round adds no-dedupe and unsorted. Replayed. |
| N2 | **Closed** | E37 throttles on the last **attempt** (1 h / 6 h); `skipped` counts as an attempt; nothing is scheduled with backups off. §5.11 done-when 7 covers persistent failures. The break round adds "last good only" and "backups off". The edge case says "retried at most once an hour". Replayed. |
| N3 | **Closed**, see P1 and P2 | E40: hex passwords, `psql -v … :'pw'`, the `DATABASE_URL` rule that never echoes the value. §5.5 table; §5.8 config test; §5.11 done-when 2/6; §7 journey 1. Replayed. |
| N4 | **Closed** | E39 / §5.11 TCP `pg_isready -h 127.0.0.1 -p 5432`. §5.8 boot retry covers 28P01/28000/3D000/57P03, with a unit test and a mutation. The codes were replayed. |
| N5 | **Closed** | `restart: unless-stopped` on every service (E39, deployment shape). The smoke test checks `compose config` and the SIGKILL recovery; break-round item. |
| N6 | **Closed** | `project_keys.rejected_total`, raised only by `RETURNING (xmax = 0)` rows; retention does not lower it. Migration 0001 column; done-when 6; two mutations. Replayed (total 1,201 = distinct items under concurrency). |
| N7 | **Closed** | E41 caps email, password, name and tokens, with `/api/auth/*` `bodyLimit` 16 KiB. Done-when 9 adds a hash spy that counts 0; two break-round items. |
| N8 | **Closed** | E36 adds `ignore` for semver-major on `postgres` (docker-compose) and `node` (docker), with the reason. Done-when 9 asserts both; break-round item. |

**Superseded wording.** Each of the six phrases the author lists has 0 hits above `## Review`; the only hits are in the response table at line 702. Also 0 hits: `rejected counts: ingest_rejections` (the r2 comment in 0001). Socket-only `pg_isready` now appears only in the break round, as the mutation.

## New findings (changed lines only)

| ID | Sev | Where (r3) | Evidence | Consequence | Correction | Verify |
|---|---|---|---|---|---|---|
| P1 | Low | E40; §5.11 deployment shape ("the init script runs `psql -v ON_ERROR_STOP=1 -v pw=…` with `CREATE ROLE … PASSWORD :'pw'`") | Replayed: in a `-c` string, `:'pw'` → `syntax error at or near ":"`. The same SQL on stdin works, and `role-init-probe.sh` pipes it on stdin. | An implementer who writes the natural `psql … -c "CREATE ROLE … :'pw'"` gets a `postgres` container whose first init fails. The fresh-volume smoke test would catch it, but only in CI. | State that the SQL goes to psql on **stdin** (a heredoc with a quoted delimiter, `<<'SQL'`, so the shell does not expand it), never in `-c`. | Already covered by the Compose smoke test on a fresh volume. Optionally, add a unit check that the init script contains no `-c` near `:'pw'`. |
| P2 | Low | E40 `DATABASE_URL` rule ("exactly one `@` and one path segment"); §5.5 | `db-url-probe.mts`'s regex ends `\/([^/?#@]+)$`, so it refuses any query string. Replayed: `?sslmode=require` and `?sslmode=verify-full&sslrootcert=…` are refused. The plan's own external-Postgres block (§5.11) is where TLS options matter. | An owner who points the Console at an external Postgres with the usual `?sslmode=require` gets a boot refusal (clear, not silent), and the plan offers no supported way to require TLS. | Either allow a query string after the database segment (parse it with WHATWG `URL` and pass it through to pg), or document `PGSSLMODE`/`PGSSLROOTCERT` in the external-Postgres block and in the config error text. node-postgres 8.23 and libpq (`pg_dump`) both read `PGSSLMODE`. | Config test: `…/steward?sslmode=require` is either accepted with `ssl` set, or refused with a message naming `PGSSLMODE`. |

Also checked and fine:

- The `rejected_total` update and the existing `last_used_at` update both touch one `project_keys` row, in one fixed statement order per transaction. The extended S9 test would show any lock-order deadlock.
- The healthcheck runs inside the container, where the image listens on TCP after init.
- A wrong `DATABASE_URL` password now retries for 60 s, exits, and is restarted by `unless-stopped`: a visible restart loop with the 28P01 error named. That is acceptable.
- The weekly restore-check slot can be skipped by a recent attempt, but the 7-day catch-up still runs it within 6 h.

## Questions for the owner

Only the dependency OK from §6, before stage 1.2 starts (unchanged from r2): the cookie plugin (and the newer `cookie` library it brings), the TypeScript runner as something the server runs on, the three Docker images (Node 24.24, Postgres 17.12, Caddy 2.11.9), the Postgres 17 apt client, the pinned Postgres GitHub Action in CI, and Dependabot. Recommendation: OK all of them. There are no other questions; the 90-day sign-in records note is for information only.

## What remains for implementation

- P1 and P2 wording, in the stage 1.2 and stage 1.5 PRs.
- The CI-only proofs: the Linux image build with `--ignore-scripts`, the Compose smoke test (Docker is down here), and Dependabot's first run.
- Server-side Argon2 and the A2 timings.

## Revision history (review)

- 2026-12-17: r3 diff-checked (sha256 `2645448d…`). N1–N8 all closed; new: 2 Low (P1, P2). **Ready for owner approval** (the §6 dependency OK is the only open item).
