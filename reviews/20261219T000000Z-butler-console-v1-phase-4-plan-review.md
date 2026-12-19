# Review — Steward Console phase 4 stage plan (G3 run content), r2 — independent

- Plan reviewed: `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md` **r2** (untracked), sha256 `59ecfd64e6ac51fbeaf0a7f2a5096086727e08c2ea904496be96204db5198b84`. The verdict applies to that snapshot only.
- Reviewer: an independent pass (not the author), `hms-review-detailed-plan` lenses plus `butler` console pitfalls, `ui-design-system` and `security-audit` (guidance mode). Ground truth: `main` @ `2f0dc52` (Console 0.1.0).
- Sources read: the whole plan; brainstorm C4, C5, C8, C11 and T3; design `docs/design/20261216T092837Z-steward-console.md` §Content and redaction, §Ingest, §Data model, §Accounts (roles, audit), §Privacy, T10/T13/T14, A8; ADR-0006; arc plan §3.1 item 4, §3.2 phase-4 row, §7; the phase-3 plan and its review (format and rigour bar); `sketches/console/` (README pick and recommendation, `blocks.js:173,191`, `admin.js:40`). Code: `src/telemetry/{hooks,events}.ts`, `src/loop.ts:160-500`, `src/provider/types.ts`, `src/console/exporter.ts`, `src/telemetry/sinks/sqlite.ts`; `console/server/src/ingest/*`, `jobs/{retention,backup,prune,restore-check}.ts`, `read/{subtree,trace}.ts`, `projects/*`, `accounts/audit.ts`, `web.ts`, `config.ts`, migrations 0001–0002; `console/deploy/{Dockerfile,compose.yml}`.
- Replays and new probes: `research/20261219-console-phase4-premises/review-replays/` (README = commands and the plan-vs-replay table; scripts; `out/`; MANIFEST). Node 24.20.0, plus **Node 24.24.0** (the image's version, official tarball unpacked into scratch) for p1, p5 and the worker probe; PostgreSQL 17.7 on a throwaway cluster; the real 0.1.0 server started from the checkout.

## Verdict: **needs revision** (3 High, 6 Medium, 8 Low)

All five author probes reproduce. The plan is careful and well evidenced. Its main premise also holds: a 0.1.0 Console does store a content item raw. I proved this against the real 0.1.0 server (r1), not only the validator. The High findings come from what the probes did not model:

- **H1.** One NUL character or one broken surrogate in a tool result makes the batch fail on **every** retry, and the app's whole telemetry stream stops behind it. This is reproduced end to end with the real exporter and the real server.
- **H2.** The single shared redaction worker lets one project's slow rule hold up, or wrongly refuse, every other project's content, and the spans that ride in the same requests. An app's end users can trigger the slow path, because their messages are the content.
- **H3.** Pre-migration dumps keep every stored content row until three later upgrades have run, with no age limit. The plan's (and the design's) "deleted content lives at most 14 more days in backups" is therefore false.

Each High has a small, testable fix inside the accepted scope.

## Findings

| ID | Sev | Finding | Evidence | Required fix (and how to verify) |
|---|---|---|---|---|
| H1 | High | **A NUL (U+0000) or a lone surrogate in content makes the whole batch fail forever, and the app's telemetry stops behind it.** Both characters are legal in JSON and common in tool output (a binary file read as text, a model's broken surrogate pair). PostgreSQL refuses them: NUL in `text` gives 22021, `\u0000` in `jsonb` gives 22P05, a lone surrogate in `jsonb` gives 22P02. The ingest then rolls the batch back and answers 503. The exporter retries a 5xx without end, so the same head batch fails every time. Every valid event behind it, spans included, never arrives until the queue overflows. K10 (`text` any string), K14 (`text text`, `tool_calls jsonb`) and §15 "Size bombs" do not cover this. A lone surrogate in `text` is also stored silently changed (U+FFFD), which breaks 12.2-5's "byte for byte" check. Two more leaks: PostgreSQL's own server log quotes the JSON around the bad character (`CONTEXT: JSON data, line 1: …"text":"binary\u0000…`), outside K20's reach. The bug already exists today for known fields (`tool`, `sessionId`), but phase 4 makes it routine. | r1 (b): content with U+0000, content with `\ud800`, a `tool.end` whose tool name holds U+0000, a `run.start` whose `sessionId` holds U+0000 → `503 DB_UNAVAILABLE` ×3 each; the valid `run.start` in the same batch is not stored. r3 (the real `consoleExporter` against the real 0.1.0 server): after 8 s, `sent=0 retries=8 queued=51`, and **0/50** valid events behind the bad one were stored. r2: the three error codes and the `where` text quoting the content. Code: `ingest/route.ts:31-37` (any write error → 503 + retry), `src/console/exporter.ts:6-7,201-203` (5xx retried, no cap). Server log: 14 `CONTEXT: JSON data` lines in the scratch cluster's log. | Sanitise or refuse **per item, before any SQL** (validate-then-write, E3). In the SDK (K5, before redaction) and again in the Console validator (K10, so a hand-written client cannot wedge the ingest): replace U+0000 and every unpaired surrogate in every content string (`text`, `toolCalls[].{id,name,arguments}`, `toolCallId`, `role`) with U+FFFD, and count each replacement in a `sanitized` field. For the existing known types, refuse an item whose strings hold either character as `INVALID_EVENT` per item; the rest of the batch is stored. Tests: each character in `text` and in `toolCalls[].arguments` → 200, stored as U+FFFD, the spans in the same batch stored; a `tool.end` with U+0000 → that item `INVALID_EVENT`, the others stored; an exporter test against the real route shows no 503 loop. Break round: remove the sanitiser → 503 (red). Add a §15 row ("poison item") and a K20 note that, with no DB error, the PostgreSQL log no longer sees content. |
| H2 | High | **One project's slow rule stalls content ingest for every project, and can be blamed on the wrong project.** K12 runs one worker per instance with a queue and "deadline 2 s per batch", and K11 calls it **before** the write transaction, so the spans of a content-carrying request wait for it too. The rule stays active after a timeout (`redaction_failed_at` is only a banner, §18 journey 5). Content is end-user text, so a data-dependent catastrophic rule, which K13's fixed self-test can miss, can be triggered by anyone who chats with a content-on app, as often as they like. Then two things happen. (a) If the deadline counts from submission, a second project's batch queued behind it is refused `REDACTION_FAILED` at the same moment, in the other project's name. (b) If it counts from start, each queued batch waits out the whole deadline. At 3 queued batches the ack passes the exporter's 5 s timeout, and retries add more work. The K13 save check and the 4.3 "test a rule" route use the same worker. This breaks D6 and §20.6 ("never freezes the Console"). | r4 items 4/4b on 24.20 and 24.24, under Vitest and under `node --import tsx`: "A refused at 501 ms; B refused at 501 ms" (deadline from submission); "B answered after 532–543 ms" (from start, B waited out A's deadline). Plan K11 (plan:136, worker before the transaction), K12 (plan:137), §18-5 (plan:344). `exporter.ts:34,108` (5 s per POST). | (1) Count the deadline from when the worker **starts** the batch. When the worker is terminated, re-send the batches still queued to a fresh worker, and refuse and blame only the batch that was running (the rule named by a per-rule progress signal, as r4 does). (2) Give each project a time budget on the worker (for example ≤ 2 s per minute). A project over its budget has its content refused without running, and its spans are stored at once. (3) Cap the time a request waits in the queue (for example 1 s): past it, that batch's content is refused and its spans are written. Ingest acks then stay well under the exporter timeout. (4) Run admin rule checks (K13 save, the 4.3 test route) in a separate worker. Test: project A has a catastrophic rule and receives a crafted item every 100 ms while project B ingests normally; B's ack p99 < 1 s, B's content stored, A's spans stored, and only A's batches are refused. Break: a single shared FIFO with no budget → red. Owner question 1 decides what A's admins see. |
| H3 | High | **Content lives in pre-migration dumps with no age limit, so the "14 more days in backups" bound is false.** Before every pending migration the Console dumps the whole database and keeps the newest **3** pre-migration dumps by count, never by age. Every later phase adds a migration (0006 onward), so each upgrade writes a dump holding all stored content. That dump stays until three more upgrades with migrations have run, which can take months, and the operator copies it off the server (E14). The plan cites the 14-day bound as the T13 control (§15) and in user-facing docs (12.2-14). The Q1 purge ("stops a leak at once") does not reach these dumps. Separately, restoring a daily dump taken before a delete brings the deleted content back. The tombstones and audit rows written after that dump are not in it. | `jobs/prune.ts:9-10` (`PRE_MIGRATION_KEEP = 3`), `:15-22` (count only); `jobs/backup.ts:73-93` (`preMigrationDump` before migrating). Design §Privacy:436 and T13:412 ("dumps hold content ≤ 30 days + 14 days of backups"); ADR-0006 Consequences; plan §15 T13 row (plan:325), 12.2-14 (plan:268). r1 (c): `pg_dump --data-only` holds the raw content. | In 4.2, prune pre-migration dumps by age as well as by count: delete those older than `STEWARD_CONSOLE_BACKUP_KEEP` days (default 14), because the downgrade path is meant for the days right after an upgrade. Alternative: take the pre-migration dump with `--exclude-table-data=content`, keeping the tombstones. Test: a 15-day-old pre-migration dump is removed by the next backup run, and a 13-day-old one is kept. Break: prune by count only → red. Correct §15 T13 and the docs line to name both dump kinds. Add a runbook line: after restoring an older dump, repeat the content deletes listed in the audit log since that dump. Also say it in the delete and purge dialogs' copy ("backups keep it up to 14 days"). |
| M1 | Medium | **Redact-then-cut can still store part of a secret split by the window edge.** D5 redacts only the first 73,728 code units. Redactions earlier in the same item shrink the text, so after the cut the stored text can reach that edge. A secret the edge splits fails its pattern: an unterminated quoted value, a 12-digit card fragment that fails Luhn, a bearer token shorter than 16. That fragment is then stored. Without earlier redactions the cut never reaches the edge, so the author's single-key test (p3) cannot show this. | r5 (loads the author's own patterns from p3): with four PEM keys (13,247 chars) earlier in the item, "quoted password value … secret fragment in the stored text: **true**", "card number … **true**"; with no earlier keys: false. The API-key case is safe because its pattern still matches the fragment. | State the invariant: no stored character may come from the last M code units of the window (M ≥ the longest bounded built-in match, for example 4 KiB; PEM already runs to the end of the text). When the source is longer than the window, keep a map from output index to input index during redaction and cut the redacted text at the output index of input `W − M` before the size cut. Or make the window `W = cap + M` and cut there before redacting. Test: r5's shape (four keys, then a password and a card split by the edge) → neither fragment stored. Break: keep everything up to the window edge → red. |
| M2 | Medium | **Tombstones do not cover runs that arrive after the delete.** D14 and K18 tombstone the run ids found in `spans` or `content` at the moment of the delete. A run delete finds sub-runs through stored parent spans, so a child spawned after the delete is not covered: the agent still running, `agent.spawn` with a new run id. A content event carries no `parentSpanId` (§6.1), so ingest cannot connect it later. That child's content is stored, which breaks D9 ("covers its sub-runs") and D14's "a run still in flight cannot bring deleted content back". Sessions have the same gap: a run that started before a session delete but is still in the exporter's backlog counts as a "new run" (the queue holds up to about 2 days in an outage, design). | `read/subtree.ts:1-3` (child only through a stored `run`/`tool` parent span); `read/trace.ts:26-30`; `loop.ts:266` (a spawned run joins under the tool span); plan D14 (plan:41), K18 (plan:143), §6.1 (no `parentSpanId`). Reasoned from code, not run. | (a) Inherit at span ingest. When a `run` span is written whose parent span's run id is tombstoned, insert a tombstone for the new run in the same transaction, before the content statement (the order is already spans → … → content). (b) Session delete: store `(project, session_id, deleted_at)` and refuse content of that session whose event `ts` (app clock) ≤ `deleted_at`. Runs started after the delete still pass, and the skew note goes into the docs. Tests: delete a running run, then post the child's `run.start` and content → `CONTENT_DELETED`; delete a session while the exporter holds a backlog of that session's earlier run, then deliver it → nothing stored, while a run started afterwards is stored. Break: drop the inheritance → red. |
| M3 | Medium | **The model-input delta under-captures when an app interceptor changes the messages it sends.** K3 keeps a per-run **count** and captures the messages at indexes ≥ count from the value the passive tap sees. Under K2 that value is the **final** one, after deciding interceptors. A context trimmer or any `modify` that changes the length breaks the index arithmetic, so messages are never captured, and nothing reports it. The same mismatch affects `seq` ("transcript index"). | r6 (real `runLoop`, a trimming interceptor, a model of K3's counter as the last interceptor): "transcript inputs 8, captured 4, never captured: tool:result:v2, tool:result:v3"; without the trimmer, 8/8. `loop.ts:217-227` (`before.value.messages` is what the provider gets). | Use D16's mechanism inside the run too: per run, keep the hashes of the last captured input by position and store from the first position that differs. That is one rule for both cases, and a reordered or trimmed list is stored again, never skipped. Say whether `model.input` shows what was **sent** (final value, recommended because it is what the model saw) and define `seq` as the index in that list. Test: r6's trimmer → every message the provider received is captured once. Break: the counter → red. |
| M4 | Medium | **K12's worker-loading premise is wrong under Vitest; the right constraint is unstated.** In the image the worker does inherit `--import tsx`. Under the server's Vitest config it gets only `--conditions node --conditions development` and loads through Node's type stripping, which refuses a module with non-erasable syntax. The existing `telemetry/hooks.ts` already fails that way (parameter property). The plan's fallback (a generated `.mjs` plus a drift test) is sound, but heavier than needed, and the decision point is wrong. The real rule is "the worker's whole import graph is erasable TypeScript". | r4: `node --import tsx` on 24.20 and **24.24** → worker execArgv `["--import","tsx"]`, both subpaths load. Under Vitest (24.20 and 24.24) and plain `node`: the erasable `console/redact` model loads, while `telemetry/hooks` fails with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX: TypeScript parameter property is not supported in strip-only mode` (`hooks.ts:183`). | Rewrite K12: `src/console/redact.ts`, the worker and everything they import at run time use erasable syntax only (no enums, namespaces or parameter properties; `import type` for types, which `verbatimModuleSyntax` already enforces). Then the worker loads the same way under tsx, under Vitest and with plain `node`, and no generated `.mjs` is needed. Add a test that spawns `node <worker>` **without** tsx and gets a reply, so a later edit that brings in non-erasable syntax fails CI, not production. Keep the `.mjs` route only if that graph cannot be made erasable. |
| M5 | Medium | **After a rollback to 0.1.0, the first content batches are stored raw.** D3 learns the Console's content state from acks. An app process that has seen `on` keeps sending content, and the first batch after an operator downgrades (plan §17-3: previous image plus the pre-migration dump) reaches 0.1.0. 0.1.0 stores it raw in `unknown_events`, in dumps, outside the switch, the rules and the deletes. The SDK only learns `unsupported` from that batch's own ack. Content is never stored if it travels in its own top-level array of the body, which 0.1.0 ignores (it reads only `events`). | r1 (a): `{"accepted":1}`, `unknown_events` holds the raw item with the secret, and so does `pg_dump`. r1 (c): `{ events:[run.start], content:[item] }` → `{"accepted":1}`, `pg_dump --data-only` holds the content secret: **false**. `ingest/route.ts:22-29` (reads only `body.events`). | Send content as `{ events, content, exporter }`. K10/K11 validate `content[]` as its own list, `rejected` gains a list marker (or a separate `contentRejected`), and the exporter counts both. Keep D3's hold-until-`on` (content should not leave the app). Add a §6.5 row ("SDK in state `on` → a 0.1.0 Console after a rollback: nothing stored") with a test against 0.1.0's `validate`/route (or the 0.1.0 image in the smoke test). |
| M6 | Medium | **Several done-when items have no deliberate break that would turn them red** (the phase-3 bar: every guard has a mutation). 4.1: the hold-buffer overflow (`holdBytes`), the run-counter and session LRU caps, `close()` finishing deferred capture work, the D16 prefix cleared after a rejection in an ack, `appFn` returning a non-string. 4.2: the server-side content page cursor (K17; only the web "Load more" has one), the worker **crash** path (only the timeout path has one), `RULE_TOO_SLOW`, `TOO_MANY_RULES`, saving rules clearing `redaction_failed_at`, the tombstone retention class, the `deleted` state for a session delete. 4.3: the 6a error callout. The new tests that H1–M5 need, each with its break, are not there yet. | plan §11.2 vs §11.4 (plan:232-247), §12.2 vs §12.4 (plan:255-275), §13.2-6a vs §13.5 (plan:289,301). | Add one mutation per item to §11.4, §12.4 and §13.5 (for example: `holdBytes` ignored → overflow test red; K17 cursor ignored → walk test red; worker `exit` not handled → crash test red; tombstone class missing → A11 red; the callout reads the wrong kind → 6a spec red). |
| L1 | Low | Done-when 1 compares two live runs, but span, trace and run ids are random and `ts`/`ms` differ, and with content on the batch boundaries move. Without a stated normaliser, the "equal posted events" check is either impossible to pass or will be loosened during the build. | `test/contracts/record.ts` already normalises fixture runs; plan:96. | Say: compare the flattened sequence of non-content events across all posts, normalised by the contract recorder's rules (ids by first appearance, `ts`/`ms` zeroed). Compare exporter stats except the `content*` fields. |
| L2 | Low | The 4.0 sketch round has no recommendation. The arc's standing rule and the `ui-design-system` greenfield step 3 want 2 variants **plus one recommendation**, and phase 2 had one. | arc plan:26; `sketches/console/README.md` "Recommendation"; plan §10.2-4 (plan:220). | Name a recommended variant with its reason (likely A2 compact for long runs, or A1 for readability) and the comparison row (rows above the fold at 1280). |
| L3 | Low | Redaction rule patterns are treated as secret in logs (K20) but shown to every member (`GET /api/projects`) and kept forever in `audit_log` (`redaction_rules_changed` holds old and new lists; the audit page is member-readable). An admin who writes a literal value as a rule (`hunter2`, a customer's name) publishes it permanently. | plan K13, K20, §9; `accounts/routes.ts:208` (`/api/audit` member); design §Privacy (audit forever). | Pick one rule. Either patterns are not secret (drop them from K20, and the rules editor says "visible to members and kept in the audit log; never put a real secret in a rule"), or store a hash in the audit detail. The first fits C4. |
| L4 | Low | D16 saves storage only while the leading messages are byte-stable. A system prompt carrying the date, the time or retrieved context changes position 0 in every run, so the whole history is stored again (the plan's 1,860 → 120 then becomes 1,860). The Content tab also cannot point to the run that holds the earlier messages, because K16 returns no such reference. | plan D16 (plan:43), K16 (plan:141). | Compare system messages separately: store a changed system message, then keep comparing the rest by position. Measure on one real chat transcript. Return `earlierFrom: { runId, count }` (or the session link) for the "stored with another run" line. |
| L5 | Low | Inherent limit to disclose: the Console's project rules run on text the SDK already cut, so a value only a project rule matches (a customer number) that is split by the SDK's 64 KB cut is stored in part. Fixing M1 does not cover this. | §6.2 order (plan:165). | Add it to §15 "Pattern limits" and the docs. Optionally make the SDK cut fall back to the last whitespace within 256 code units. |
| L6 | Low | `tool.args` is serialised in the deferred macrotask (K3), after the tool may already have run and changed its own `args` object in place. The captured arguments can then differ from what the tool received. | plan K3 (plan:128); `loop.ts:266` (the tool gets `before.value.args` by reference). | `JSON.stringify(args)` inside the hook (cheap next to redaction), and defer only the redaction. |
| L7 | Low | K7 bounds content by bytes, but the existing count cap (`maxQueue`, 10,000) still drops "the oldest event not in flight", which can be a telemetry event pushed out by a burst of content (a 100-message first call). The plan's own test would catch it; the mechanism is not specified. | `exporter.ts:150`; plan K7 (plan:132). | On count overflow, drop the oldest content item first, and a telemetry event only when no content is queued. |
| L8 | Low | K11 reads `content_enabled` before the transaction and re-checks only the tombstones under `FOR SHARE`. A batch redacted just before an admin turns content off can commit afterwards, so content is stored after "off". | plan K11 (plan:136). | Re-read `content_enabled` in the same `FOR SHARE` statement and refuse `CONTENT_OFF` there. A test that races a PATCH with an ingest 30 times → no row after the switch. |

### Questions the review was asked to settle

**(a) 0.1.0 stores content raw.** Confirmed against the real server (r1):
- it answers 200 `accepted: 1`;
- it stores the item raw in `unknown_events`, which is kept 30 days (`retention.ts:16`) and also appears in `pg_dump`;
- `/api/system` shows only counts.

Gaps: a rollback (M5) and NUL characters (H1).

**(b) Worker with a deadline.**
- Confirmed: `terminate()` stops a catastrophic regex. Process CPU in the following second is about 16 ms, which is idle.
- Confirmed: the main loop stays responsive (≤ 3.8 ms, or 23 ms once while plain node stripped types) and the progress signal names the rule.
- This holds on 24.20 and 24.24, and under tsx, plain node and Vitest.
- Under Vitest it works only for an erasable import graph (M4). The fallback is sound but not needed.
- The single shared queue is the defect (H2).

**(c) Redact-then-truncate.**
- Correct at the cut itself: nothing inside the window is cut before it is redacted.
- Not at the window edge (M1).
- The Console's re-cut after its own markers is sound.
- A value only a project rule catches can still be split (L5).

**(d) "Off means off".** Testable once a normaliser is named (L1). The passive design (D2) holds by `hooks.ts:125-158`: a passive tap adds no note, so the spans' `decisions` stay unchanged.

**(e) Delete is final.**
- Resends are covered (K11 lock and re-check inside the transaction).
- Sub-runs and session runs that arrive after the delete are not covered (M2).

**(f) D16 under edits, compaction and steering.**
- Correct: a positional prefix plus clearing on any drop or rejection never skips a message the Console lacks before the ack arrives.
- Steered messages (`loop.ts:490-496`) and `capImages` placeholders (`types.ts:40-60`) change positions or text, so they are stored again rather than skipped. That is safe.
- The intra-run delta is the weak part (M3), and the storage saving depends on stable system prompts (L4).

**(g) Authorization.**
- Matches the sources: members read content (design §Accounts:230 "member views everything (incl. content)"; brainstorm C4).
- Previews are member, as in phase 3; deletes, rules and the switch are admin; CSRF applies to the DELETE bodies.
- Exception: rule patterns' visibility (L3).

**(h) Sketch round.**
- D13 follows arc §7 and S1/S2: 4.3 waits for the pick, and 4.2 builds only routes the design mandates.
- The routes that exist only for a drawn control wait for the pick.
- No recommendation is given (L2).

**(i) Stage order.**
- Sound: 4.1 sends nothing to a Console that is not 0.2.0, and 4.2 needs no visual choice.
- Gaps in the break rounds: M6.

**(j) Security.**
- XSS: text interpolation only, the existing `no v-html` check (grep: 0 hits), and the CSP owned by the server (`web.ts:14`). Fine.
- Console logs carry no content (r1: 13 failure lines, no secret). PostgreSQL's own log does (H1).
- Backups: H3.
- Size and rate: a key is bounded to 20 requests/s × 1 MiB (`bucket.ts:5`). That is the same ceiling `spans.attrs` and `unknown_events` already have, so phase 4 adds no new flood path. The worker is the new choke point (H2).

## Checked and found correct (no finding)

- Every author probe reproduces (table below), including p5 on the image's Node 24.24.0.
- §2 citations sampled and correct: `validate.ts:22,26-29`, `schema.ts:63`, `retention.ts:16`, `0002_telemetry.sql:33`, `projects.ts:54-64`, `audit.ts:19-26`, `exporter.ts:150`, `sqlite.ts:157`, `blocks.js:173,191`, `admin.js:40`. `docs/telemetry.md:41` is `:42`.
- D7 and K15: the `LEAST` update before the CHECK, and the create default `min(30, span days)`, close the 500 the author found (`routes.ts:16-17`).
- D11: refusing an unknown content version is right. The design's raw path would otherwise hold content forever-ish.
- D12: images become placeholders through `messageText` (`types.ts:28-32`).
- V1–V8 are recorded as deviations, with reasons.
- Q1 and Q2 are genuine product choices, and their recommendations fit C4 and the design.
- Nothing over-engineered: no new dependency; in-house tabs follow the `ui-design-system` reuse order.

## Questions for the owner

1. **A project's own redaction rule keeps timing out on some messages** (H2). Today's plan keeps applying the rule and refuses each batch that times out. A person chatting with an app can trigger that again and again. After the fix, other projects are unaffected either way. The choice is what this project's admins see:
   - **(a) Recommended:** refuse only the batches that time out, and limit how much redaction time the project gets each minute. Most of the project's content is still stored, and a banner names the rule.
   - (b) Stop storing that project's content entirely until an admin fixes the rule. This is simpler to reason about, but one crafted message can switch off content capture for the project.

   I recommend (a): it keeps the content that redacts fine, and the banner already tells the admin to act.
2. No other new owner questions. The plan's Q1 and Q2 stand. If Q1 is (b), the purge dialog should also say that backups keep the content up to 14 days (H3).

## Necessary edits to the plan (for r3)

- **H1:**
  - K5 and K10 (sanitise or refuse per item);
  - §6.1 (a `sanitized` count);
  - §15 (new row);
  - K20 (the PostgreSQL log);
  - the tests in §11.2 and §12.2, and the breaks in §11.4 and §12.4.
- **H2:**
  - K11 and K12 (deadline from the start of a batch, re-send of queued batches, per-project budget, cap on queue wait, a separate admin worker);
  - D6 and §20.6 wording;
  - §12.2-3 test, §12.4 break, §14 bench leg (one bad rule in project A while B is measured);
  - owner question 1 into §20.
- **H3:**
  - pre-migration prune by age in 4.2 (§12.3 files gain `jobs/prune.ts` and `jobs/backup.ts`);
  - §15 T13;
  - docs and dialog copy;
  - runbook line.
- **M1:** D5, K5, done-when 4.1-3 (the r5 shape).
- **M2:** D14, K11 (span-time inheritance), K18 (session cut-off), the §12.2-2 tests.
- **M3:** K3 (positional hashes within the run; `seq` defined on the sent list).
- **M4:** K12 (erasable graph; a test without tsx).
- **M5:** §6.1, §6.4, §6.5, K10, K11, exporter K1/K6.
- **M6:** §11.4, §12.4, §13.5.
- **L1–L8:** as listed.

## Probe replay (author vs reviewer)

| Probe | Author result (`out/`) | Reviewer result (`review-replays/out/`) | Match? |
|---|---|---|---|
| p1 seams | allow-only adds 2 `allow` notes per model/tool end; throwing capture → `HOOK_DENIED`; 0.1.0 validator stores content raw (`true`); 64 KiB text → 65,767 / 131,303 / 131,303 / 393,447 / 65,767 B, all `TOO_LARGE` | byte-identical on 24.20.0 and 24.24.0 | yes |
| p3 none | 25/25 caught; 0/21,009 false; Visa-like 9.9 %; ≤ 0.73 ms per 72 KiB | 25/25; 0/21,009; 10.1 % (random sample); ≤ 0.70 ms | yes |
| p3 no-card-check | 10,003 false redactions; 100 % Visa-like | 10,006 (random epochs); 100 % | yes |
| p3 no-private-key-eof | cut-first leaks the key; BEGIN×2000 7.46 ms | same; 7.61 ms | yes |
| p4 linear regex (24.20 rows) | `l` refused without the flag; 6 constructs refused with `gul`; 20 rules/1 MiB 494.4/485.8 ms linear vs 6.1/6.4 ms | identical non-timing lines; 464.7/479.6 ms vs 2.9/3.6 ms | yes |
| p5 worker | 2.7–24.9 ms per 1 MiB; evil rule ends at 501–502 ms; loop ≤ 5.2 ms; fresh worker 0.7–0.9 ms; main-thread mutation 5.3–5.5 s | 24.20: 2.6–22.4 ms, 502 ms, ≤ 2.1 ms, 0.7 ms, 5,446 ms; **24.24.0**: 2.7–15.8 ms, 501 ms, ≤ 2.2 ms, 0.7 ms, 5,405 ms | yes |
| p6 content bench | 180,000 items, 1,065 MB (toast 873); Q1 p95 0.51; Q2 0.39; Q3 0.11; Q4 3.42; Q5 124.7 ms; Q6 p95 14.49 (6,000 rows); Q6r 3.33 (0 rows) | same seed and sizes; 0.23; 0.97; 0.13; 2.92; 315.6 ms; 8.50 (6,000); 2.46 (0) | yes (all far inside the targets) |
| r1–r6 (new) | — | see README: r1 real 0.1.0 server (raw store; 503 loop; separate array stores nothing); r2 PG errors; r3 exporter stall 0/50; r4 worker loading, terminate, head-of-line; r5 window-edge fragment; r6 delta after `modify` | n/a |

## What stays unverified

- The built image itself (the Docker engine is off on this machine). The worker in the image is modelled by `node --import tsx` on 24.24.0 on macOS. tsx's cache on the image's read-only root with a `/tmp` tmpfs (`compose.yml:37-38`) was not exercised with a worker.
- The A2 content leg on the full seed and on the owner's server.
- The Playwright hostile-content and CSP spec.
- Every r-probe models a seam of code that does not exist yet (K3, K12, D5); the real stages must re-run them as tests.

---

## Diff check (r3)

- Plan checked: r3, sha256 `b56319f9361c288382f5629f9ae0a56e9aef7eca14555ad6f4a446d0a7880f3b` (532 lines; "Review response" table at plan:507-532). `main` still at `2f0dc52`.
- Method: every r2 finding checked against the r3 text and the code it cites. Author probes p7, p8, p9 and p10 replayed (p11 too, since it is cheap) on Node 24.20.0, and on 24.24.0 (the verified tarball from the first round) for p7, p9 and p10. Three new probes:
  - **r7:** the author's p9 scheduler model, loaded unchanged, run with more than one bad project.
  - **r8:** PostgreSQL restarted with the four Compose flags server-wide, under a non-superuser role.
  - **r9:** how long a replacement worker takes to boot.
- Commands, scripts and outputs: `research/20261219-console-phase4-premises/review-replays/` (README section "Diff check of plan r3", `out-r3/`, refreshed MANIFEST).

### Per-finding status

| ID | r3 status | Evidence | Remaining note |
|---|---|---|---|
| H1 poison item | **fixed** (one new Medium, N1) | New stage 4.0b: per-item refusal before SQL of NUL / unpaired surrogates in every key and value at any depth, the exporter block included (D17 plan:53, K10 plan:161). The real-route tests cover all 40 fields, high and low surrogates, emoji and the literal text `\u0000` (10b.2-2). The real exporter against 0.1.1 (10b.2-3) and the break round (10b.4) are covered too. Content is sanitised to U+FFFD with a count in both the SDK and the Console (K4, K10, 11.2-3, 12.2-2). Console DB errors are logged by code only (K20). PG log flags (D18). p7 replays on 24.20 (identical) and 24.24 (single-field rows identical). | N1: free-text fields should be sanitised, not refused. N6: p7's batch case on 24.24 is rate-limited. N3: D18 wording. |
| H2 shared worker | **partly** (new Medium N2) | D6/K12: a pool of 2 workers, one batch per worker, per-project round-robin with ≤ 1 running batch, deadline from start, 15 s/min budget, 1 s queue cap, separate rule-check worker. Test 12.2-3a and breaks in §12.4. p9 replays (B 119/119, ack p99 6–10 ms on 24.20 and 24.24). r9: a replacement worker is ready in 52–55 ms under tsx, so the "≈ 3 s worst-case ack" holds. | Holds for one bad project only. Two bad projects at the default 2 workers starve every other project (r7, N2). |
| OD1 | **recorded** | §1 (plan:30), K23, §20 item 22, 12.2-3a, 13.2-6c | K23's banner would also list innocent projects refused `REDACTION_BUSY` (N2) |
| H3 backups | **fixed** (Low notes, N5) | D19/K24: pre-migration dumps pruned by age (`STEWARD_CONSOLE_BACKUP_KEEP`) and still at most 3 by count; `restore` re-applies tombstones from the live database; design, ADR and dialog wording; tests 12.2-12a with breaks. Checked the "deletes the only backup" worry: the age rule in `preMigrationDump` runs after the new dump is written (`backup.ts:88-90` pattern), and daily dumps are count-pruned only after a successful dump (`backup.ts:54`). So a running install always keeps a newer daily dump than any pre-migration dump it deletes. | N5: say "after a successful dump" for the daily-job leg; daily dumps are kept by count, not age; session re-apply scope on restore |
| M1 window edge | **fixed** | D5/K4/K5: output built from input [0, W − M) with M = 4,096, and credential values bounded to 1,024. p10 byte-identical on 24.20 and 24.24: 0/9 leaks, edge-cut mutation 4/9. Test 11.2-3 uses the r5 shape, with its break. | p10's `no-marker-guard` mutation stays green (0 leaks, "marker split: false"), so p10 is not evidence for the marker guard; 11.2-3's marker test and its break are the only proof (N8) |
| M2 late runs | **fixed** | D14/K11: inheritance at span ingest (late child; content-first then `run.start`), session tombstones with a skew-corrected start, tests 12.2-2 and breaks | Within one batch, a grandchild's `run.start` next to its parent child's needs the inheritance applied to a fixed point (or batch order). Add it to the child test (folded into N8). |
| M3 delta by count | **fixed** | D16/K3: positional hashes within the run and across the session, on the sent list; `seq` = index in the sent list. p11 replay identical: trimmer → nothing missed. | — |
| M4 worker loading | **fixed** (Low note) | K12: erasable graph rule, a no-tsx spawn test (12.2-3) and a no-tsx import test (11.2-5a), with breaks | r9: `src/provider/types.ts:3` (where `messageText` lives, D12) is non-erasable too. `redact.ts` must not value-import it (N8). |
| M5 rollback | **fixed** | D3/K6/K10: body `{ events, content, exporter }`; 0.1.x reads only `events` (`route.ts:22-27`); content-only batches send `events: []` → 400 on 0.1.x and are dropped; §6.5 rollback row; done-when 7 | — |
| M6 breaks | **fixed** | every listed guard has a mutation (§10b.4, §11.4, §12.4, §13.5, read in full) | — |
| L1 twin normaliser | fixed | done-when 1 names the recorder's rules | — |
| L2 sketch recommendation | fixed | §10.2-5: A1, with a measured comparison row and the condition that reverses it | — |
| L3 rule visibility | fixed | D20; patterns not secret; editor note; test 12.2-4 | — |
| L4 system prompt / prefix link | fixed | D16 (system message compared on its own; p11: 1,860 → 149); `model.input.prefix` item; K16 `prefix` | — |
| L5 project-rule split | fixed | disclosed (§15); whitespace back-off | — |
| L6 `tool.args` timing | fixed | serialised inside the hook; mutating-tool test | — |
| L7 count overflow | fixed | content dropped first; burst test | — |
| L8 switch race | fixed | `content_enabled` re-read under `FOR SHARE`; race test | — |

### New findings (r3)

| ID | Sev | Finding | Evidence | Required fix (and how to verify) |
|---|---|---|---|---|
| N1 | Medium | **0.1.1 refuses a whole event when only a free-text field is broken, so its cost data is lost.** D17 refuses any event whose strings hold a NUL or an unpaired surrogate, "ids and names" and display text alike. A `model.end` carries the call's usage and cost (`write.ts:10,142`). If its `decisions[].reason` holds a broken surrogate, the whole event is refused, and both the span and the usage row are lost. The same applies to `stopReason` and extra attribute values. Interceptors write those reasons and often build them by slicing text (`reason: \`blocked: ${text.slice(0, 100)}\``), which leaves a lone surrogate whenever the cut lands inside an emoji. Phase 5's hard budget sums usage rows, so this undercounts spend. D17's own rule ("refuse ids and names, sanitise content: … content is display text") already argues for sanitising these fields. | p7: `decisions.0.reason`, `stopReason`, `extraField` are poisonable (503 on 0.1.0); D17 plan:53; K10 plan:161; risk row plan:427 covers only the 7 stored-as-U+FFFD fields | Split the walk. **Identity fields** are refused: `type`, `v`, the envelope ids, `sessionId`, `agent.*`, `name`, `tool`, `invocationId`, `workflowId`, `requestedModel`, `served.*`, `status`, `errorCode`, and every **key**. **Free-text fields** are sanitised to U+FFFD and counted: `decisions[].reason`, `stopReason`, extra attribute values. Test (10b.2-2): a `model.end` whose `decisions[0].reason` holds a lone surrogate → 200, nothing rejected, the usage row stored, the reason stored with U+FFFD. Break: "refuse every poisoned string" → that test red. Optional, same stage or 4.1: the SDK exporter runs the same walk before enqueueing (about 1.7 ms per 1,000 events, p7), so a 0.10.0 app is safe against a Console still on 0.1.0 (§6.5 row 3). |
| N2 | Medium | **Two projects with slow rules starve every other project.** The pool has 2 workers and each project runs ≤ 1 batch at a time, so two bad projects can hold both workers for a full deadline at once. Their budgets refill on the same rolling window, so this repeats. An innocent project's batch then waits past the 1 s queue cap and loses its content as `REDACTION_BUSY`. K23 then shows the innocent projects under "Redaction is limited for project X" although their rules are fine. This breaks done-when 7b in spirit, D6 ("no project can monopolise") and §20 item 20 ("One project's slow rule never slows other projects") as soon as a second project goes bad: for example, one admin copies a rule to two projects, or the same crafted input reaches two content-on apps. 12.2-3a and the A2 isolation leg test one bad project only. | r7 (p9's code unchanged, scenario widened, times scaled 4×): 1 bad → B 0, C 0 refused. **2 bad → B 19/119, C 19/119 `REDACTION_BUSY`** (24.20); B 15, C 15 on 24.24. 3 bad → 15 each. 2 bad with 3 workers → 0. | Reserve capacity for well-behaved projects. A project with a `REDACTION_FAILED` in the current budget window (or over half its budget) is "suspect"; suspect projects together may hold at most `workers − 1` workers, or they share one quarantine worker. Count `REDACTION_BUSY` against the project whose batch held the worker, and have K23 list a project only for its own `FAILED`/`BUDGET` refusals; a pool-wide "busy" figure can go on the System page. Test 12.2-3a gains two bad projects A1, A2 plus B: B's content all stored, ack p99 < 1 s, B not in `redaction`. Break: no reservation → red. The A2 isolation leg uses two bad projects. Update D6, K12, §20 item 20 and 7b to say "any number of projects". |
| N3 | Low | **D18 overstates what the flags do.** D18 says PostgreSQL's log "never quotes stored values". The four flags remove DETAIL, CONTEXT, STATEMENT and parameter lines, but a **primary** error message still quotes the input of a failed cast. `log_error_verbosity=terse` keeps primary messages. Validation before SQL keeps content away from casts, so this is a wording and test fix, not a leak today. | r8: server-wide flags, non-superuser role (cannot SET them back, 42501); 5 → 0 for p8's cases; 3 lines still quote planted values (`invalid input syntax for type integer: "MARKSRVint"`, likewise `uuid` and `timestamptz`) | Reword D18 and §15: "removes DETAIL, CONTEXT, STATEMENT and parameters; primary messages of cast errors still quote their input, which validation before SQL prevents". Add a cast case to 12.2-12's forced-DB-error test (Console log by code only). Docs for an external PostgreSQL: same. |
| N4 | Low | The budget headroom figure leaves out D15's built-ins. "≈ 3.6 s per minute at the per-key ceiling" counts only the 20 rules (3 ms per MiB). The Console also runs the built-ins (p3: 0.21–0.70 ms per 72 KiB, about 3–10 ms per MiB), so the ceiling is about 7–16 s per minute, at or above the 15 s budget. At the owner's sizing (about 10 projects, about 100 runs a day: tens of MB of content a day, well under a second of worker time) neither number is reached. | K12 plan:163; `p3-redact.none.txt` cost table; `p5` | Correct the figure in K12 and the §19 row, and have the A2 content leg report worker ms per MiB (built-ins plus 20 rules). |
| N5 | Low | Backup wording and two edge cases. (a) K24 says the daily job applies the pre-migration age rule; specify that it runs only after a successful daily dump, like `pruneFiles` today (`backup.ts:54`), so failing backups never delete the last good dump. (b) Daily dumps are kept by **count** (the newest 14), so after days without a backup (server off) the oldest can be older than 14 days. T13, §15 and the dialog copy say "≤ 14 days". (c) K24's restore "deletes the content of those … sessions"; deleting a session's content wholesale would also remove runs of that session that started after the delete and were rightly stored. | K24 plan:175; D19 plan:55; `prune.ts:15-22`; `backup.ts:54` | (a) One clause in K24. (b) Prune daily dumps by age too (always keeping the newest), or word it "the newest 14 daily dumps". (c) Re-apply session deletes with D14's rule (start ≤ `deleted_at`, or the run tombstones written then), and add a case to 12.2-12a. |
| N6 | Low | p7's batch evidence depends on timing. On Node 24.24.0, both runs answered the [poisoned, 50 valid] batch with **429 RATE_LIMITED**: it is the 41st quick post on one key, past the bucket's burst of 40. So "0/50 stored" came from the rate limit. 10b.2-2 posts about 120 cases plus resends on real routes and will meet the same bucket. | `review-replays/out-r3/r-p7-poison-fields.v24.24.0*.txt`; `bucket.ts:5` | In p7, use a fresh key for the batch case or wait out `Retry-After`. In 10b.2-2, use an injected clock or one key per case. r1/r3 already prove the batch case on the real server. |
| N7 | Low | Housekeeping before the 4.0b docs commit. Plan:9 and 10b.2-1 say p7–p11 "are still in the scratch folder a local scratch folder"; they are already in `research/…`. That line also names a local tool path in a file to be committed. `research/…/` holds `plan-r2-backup.md` and `r3_edit_1.py`–`r3_edit_4.py`, which are not in its MANIFEST, and two of them repeat that path. | plan:9, plan:273; `research/…/MANIFEST.sha256` (23 entries, none of these files) | Fix plan:9 and 10b.2-1 to say the probes are in `research/` already. Delete the backup plan and the edit scripts before any commit. |
| N8 | Low | Two test gaps behind fixed findings. (a) M1: p10's `no-marker-guard` mutation does not go red, so 11.2-3's marker test must be built so that the cut lands inside a marker; check this in its break round. (b) M4: `src/provider/types.ts:3` has parameter properties, so `redact.ts` must take `messageText`-style helpers from an erasable module, or keep D12's placeholders in `content.ts` only. (c) M2: the inheritance must reach a grandchild whose `run.start` arrives in the same batch as its parent's. | `out-r3/r-p10-window-cut.*`; `out-r3/r9-worker-boot.txt` (plain-node boot fails: `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`); K11 | (a) Name the constructed input in 11.2-3. (b) One sentence in K4/K12. (c) One case in 12.2-2. |

The checks you asked for:
- **U+FFFD hiding data:** no new risk. Content is display text, `bytes` keeps the original size, `sanitized` counts each replacement, and the replacement only shrinks an item (a 6-byte escape becomes 3 bytes), so the 64 KiB check cannot be pushed over. A broken character inside a secret breaks its pattern with or without sanitising.
- **Pruning by age deleting the only backup:** not reachable with jobs on (see H3 row); N5 (a) pins it down.
- **The 1 s queue-wait refusal under normal load:** not an issue at the owner's sizing:
  - batches cost milliseconds (p5: 2.6–25 ms per MiB);
  - a replacement worker boots in about 55 ms (r9);
  - each exporter has one POST in flight, so a project rarely has more than one batch queued.

  It bites only under N2.
- **Budget numbers vs owner sizing:** fine for legitimate use; the documented headroom figure is low (N4).

### 4.0b completeness

- **Done-when:**
  - probes;
  - real-route poison test (40 fields × NUL / high / low surrogate, emoji and `\u0000` text accepted, batch 50/50, resend counted once, exporter block, no `ingest write failed` line);
  - the real exporter against 0.1.1: all 50 delivered in one flush, `retries` 0, `rejected` 1, i.e. **no loop**;
  - walk cost bound;
  - deploy test for the four flags;
  - CHANGELOG and upgrade note;
  - release sequence (image green on main → tag → anonymous pull; Compose default tag `0.1.1`);
  - break round;
  - checks green with a real PG.

  Complete, apart from N1 (the free-text split and its test and break) and N6 (rate limit in the test).
- **Break round** (plan:286): covers the walk, keys, unknown types, NUL-only, high-only, paired surrogates, whole-batch refusal, the exporter block and the Compose flags.
- Still open, as the plan says (§6.5 row 3): an SDK talking to a Console still on 0.1.0. N1's optional SDK-side walk closes it.

### Verdict (r3): **approve with notes**

- No High remains. All 3 High, 6 Medium and 8 Low findings of r2 are fixed or (H2) fixed for the case the r2 review tested. New in r3: 0 High, 2 Medium (N1, N2), 6 Low (N3–N8).
- Two new Mediums must be folded in before the stage they touch starts; neither changes the plan's structure, and each comes with its test and break:
  - **N1** before 4.0b: sanitise free-text fields instead of refusing the event.
  - **N2** before 4.2: reserve worker capacity so that two bad projects cannot starve the rest.
- The Lows can be fixed during the stages (N3, N4, N5, N8 are one sentence or one test each). N7 must be done before the first commit.
- No new owner question: N1 and N2 are engineering fixes within D17 and OD1.

#### Replays (diff check)

| Probe | Author result | Reviewer result | Match? |
|---|---|---|---|
| p7 poison fields (real 0.1.0) | 33/40 → 503; check flags 40/40; batch → 503, 0/50; refuses index 0 only; walk 1.72 ms | 24.20: identical (walk 1.70 ms). 24.24 (×2): single-field rows identical; batch → **429** (rate limit), 0/50 | yes on 24.20; batch row timing-dependent (N6) |
| p8 PG log | defaults 5 quoting lines → planned 0 | byte-identical; r8 server-wide with a non-superuser: 0 of those, but 3 cast-error primaries still quote (N3) | yes |
| p9 scheduler (model) | planned B 119/119, p99 ≤ 11 ms; shared FIFO without budget B p50 ≈ 5 s / p99 ≈ 9.5 s; no per-project limit B loses 4–7 | 24.20: B 119/119, p99 10 ms; 5,034 / 9,553 ms; B loses 4. 24.24: B 119/119, p99 6 ms | yes; r7 adds the two-bad-projects case (N2) |
| p10 window cut (model) | 0/9; edge-cut 4/9; no-marker-guard 0 | byte-identical on 24.20 and 24.24 | yes (marker-guard mutation not exercised, N8) |
| p11 delta (real `runLoop`) | trimmer: nothing missed; 1,860 → 149 | identical | yes |
| r7 / r8 / r9 (new) | — | two bad projects starve others; cast messages quote input; worker boot 52–55 ms under tsx, plain node fails on `provider/types.ts` | n/a |
