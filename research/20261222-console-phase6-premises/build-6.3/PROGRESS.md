# Stage 6.3 build progress (Console web: approvals, release 0.4.0)

Resume point for builder chunks. Branch `console/6.3-web-approvals` (the 6.2 server branch + the 6.0 sketch branch,
merge `dae9e28`). Nothing pushed. Spec: sketch A1 (list + right drawer, Approve → confirm) with extra E1 (nav waiting
count) only; E2/E3/E4 not built (`sketches/console/README.md`, Phase 6 "Pick (owner)"). Plan:
`plans/20261222T101016Z-butler-console-v1-phase-6-plan.md` §13b (Done-when 1–11, breaks), §11.1, §6.4, §18. Model: stage
5.3 (`research/20261221-console-phase5-premises/build-5.3/`).

Rules: Node v24.20.0 for console/web (`export PATH=~/.nvm/versions/node/v24.20.0/bin:$PATH`), server tests on 24.24.0;
web typecheck `npx vue-tsc --noEmit -p tsconfig.json` and `-p tsconfig.node.json`; gate commits on the tools' exit
status (output to a file, never a pipe before `&&`); every blocking command under `timeout`; Postgres DB prefix `b63_`
(never DROP; stop the cluster at the end); no new dependencies; grep added lines for local paths before each commit.

## Chunk plan

- **A** — web API client + types for the approvals routes (list pending/decided, decision); the server's
  `read-schemas` gain `ApprovalRow` / `ApprovalsResponse` zod schemas (the web imports their types, a server test parses
  the real answers); `longPolls` (System) and webhook `events` made required (6.2 handoff); route
  `/p/:projectId/approvals` (the webhook `inboxUrl`); nav "Approvals" enabled under Control with the E1 waiting-count
  badge (from the inbox query's own `total`, the same query key the page uses); the inbox page's Waiting section in
  every list state (normal, one row, empty, loading, error, 503 busy over stale data, member view, "500 of N"); the
  countdown from the server's `now` (skew taken when the answer arrives); the read-only drawer (`?ap=<id>`: title,
  app-gone pill + line, facts, verbatim args with markers, redaction/cut notes, Copy; action buttons rendered for
  admins only and wired in B); unit tests.
- **B** — decision dialogs: Approve confirm (Cancel ghost / Approve primary, "m:ss left"), Deny (reason ≤ 500, counter,
  busy), Edit (JSON object editor prefilled, invalid JSON / not an object / over 64 KiB / `APPROVAL_EDIT_SECRET` errors,
  disabled with its reason on redacted or cut args); 409 `APPROVAL_ALREADY_DECIDED` ("Already approved by X" notice +
  refetch), `APPROVAL_EXPIRED` while a dialog is open (dialog closes, notice), `APPROVAL_CANCELLED`, decision on an
  app-gone row (notice), approved notice; SSE `approvals` event → refetch (live client parses the event; `touches`
  learns `approvals` keys); the countdown reaching 0:00 refetches; unit tests.
- **C** — History section (newest first, Load more by keyset `next`, state pills incl. "Approved, too late" / "Edited,
  too late", expired, cancelled, app gone note, empty line); run page + run peek "waiting for approval" and decision
  notes from the trace's `approval` field; System "Approval long-polls" section (+ the cap banner); webhook event
  checkboxes on Budgets (Save disabled when both unticked, events-only `PUT`, member read-only, no webhook); delivery log
  "Approval" label; audit phrase `approval_decided`; unit tests.
- **D** — Playwright journeys §18 (1–11, incl. races, expiry, app gone, member), history order, 0 CSP violations, a11y
  (axe) on the new screens, G5 baselines, sketch-vs-built pairs (full page, same state, 1600/1280/760/375 × light/dark,
  dialog-open states) against `sketches/console/shots/a6-a1-*`.
- **E** — E1: full-page re-shoot, one complete background e2e run, break round (§13b list + chunk spot lists,
  `mutations.json` saved first). E2: `docs/console.md` web half, CHANGELOG, versions 0.4.0 (console/server +
  console/web; the SDK is already 0.12.0), the plan's implementation record with the "sketch shows | built | why" table,
  gates, PR body.

## Chunk A status (done)

- [x] A1 server read-schemas: `ApprovalState`, `ApprovalRow`, `ApprovalsResponse`; System `longPolls` and webhook `events`
      required (`SystemDeps.waiters` required too); `approvals-api.test.ts` parses every list answer — `3a2f12b`
      (server tsc 0; 6 files / 41 tests on Node 24.24 + PG)
- [x] A2 web client + types (`fetchApprovals`, `keys.approvals(pid, state, cursor)`), helpers `src/approvals.ts`
      (+ `approvals.test.ts`, 7 tests); webhook test fixture gains `events` — `13822d1`
- [x] A3 + A4 route `/p/:projectId/approvals` (name `approvals`), nav entry enabled (Control, `matches: ['approvals']`)
      with the E1 badge in `ShellLayout.vue`; `ProjectApprovals.vue`, `ApprovalDrawer.vue`, `ArgsBlock.vue`, status
      `app-gone`, `MemberNote` slot, `.ap-*` CSS ported from approvals.css; `components/approvals.test.ts` 13 tests —
      `4ef4113`. Gate: vue-tsc ×2 clean, web vitest **24 files / 231 passed**, G1 0 hits on the changed files, local
      path grep 0.

## Decisions / deviations

- D1 (A1) The trace span's `approval` field stays OPTIONAL in `SpanRow`: it is present only on gated tool spans (one
  per approvals row, §6.4), so "required" would mean sending `approval: null` on every span of every trace; the 6.2
  handoff's "make it required" is read as "the web relies on it" (chunk C reads it). `longPolls` and webhook `events`
  are required as handed off.
- D2 (A1) The approvals list answers get zod schemas in the server's `read/schemas.ts` (`ApprovalsResponse`), as 5.3
  did for budgets (its D11); the web imports the types only. `editedArgs` is `z.unknown()` (the edit is any JSON object).
- D3 (A2) Countdown on the server clock (Done-when 5): `serverNow = answer.now + (local now − dataUpdatedAt)` using
  TanStack's own `dataUpdatedAt` (local time the answer arrived), so no wrapper around the answer; a browser clock that
  jumps back never adds time. Test: server an hour behind the browser → the row still reads `0:48`.
- D4 (A2) The Arguments column's size for clean arguments is the UTF-8 length of the stored text (the list answer has
  no `argsBytes`; the sketch sample has one). For clean args the stored text is what the app sent. The drawer's cut
  note reads "cut at 64 KiB (<size of the stored text> shown)".
- D5 (A2) Redaction markers are matched as `[REDACTED:<a-z0-9_:->]` (the sketch's regex lacks digits and `:`), and
  rendered as `<mark class="ap-mark">` text nodes (no v-html, K21 test still green).
- D6 (A3) E1 badge: the shell runs the current project's inbox query (`keys.approvals(pid, 'pending')`, the same key
  the page uses, so the two always agree); count = the answer's `total` (so "812" past the 500 cap); hidden at 0 and
  with no answer; a failed refetch keeps the last count (as the page keeps the last list under the busy callout).
  Approvals is always in the nav (no feature probe): 0.4.0 ships server and web together (§11.1 row 1).
- D7 (A3) Badge line box: the sketch's `line-height: 18px` is a type literal (G1 hit); built as `--leading-small`
  (16 px) + 1 px vertical padding, the same 20 px pill.
- D8 (A4, REJECTED by the owner, fixed in B `1b80903`) The empty state's link goes where the sketch links: the
  project's Runs, text "See docs/console.md, Approvals" (approvals.js:121). No docs-anchor dependency.
- D9 (A4, revised in B `1b80903`) Error state: the shared `ProblemBlock` (the server's detail, fix, status code,
  request id, Retry) with the sketch's title "Couldn't load approvals" through a new optional `title` prop (keeps the
  detail; other pages may use it).
- D10 (A4) 503 "database busy" callout: shown when a refetch fails with 503 and the last list is still there; the title
  names the real code ("The database is busy (503 DB_BUSY)"; `DB_UNAVAILABLE` would show its own code), the body says
  "Showing the list from <rel> ago." from `dataUpdatedAt`.
- D11 (A4) Plan §13b names `components/ApprovalRow.vue`; A1 rows are plain `<tr>`s in the page (the RunsTable
  grammar), and the drawer is `components/ApprovalDrawer.vue` (the run peek's file pattern). `ApprovalDecisionDialog.vue`
  comes in B.
- D12 (A4) Drawer action buttons are rendered for admins and emit `approve` / `deny` / `edit`; the page does not wire
  them yet (chunk B). Members never mount them (Done-when 4); the app-gone row keeps them enabled (row 3a).
- D13 (A3, for chunk D) `e2e/shell.spec.ts:82` still says "Control hidden until its phase": Control now always shows
  (Approvals); update that spec and any group-list expectation in D.

## Chunk B status (done)

- [x] B0 owner corrections D8, D9 — `1b80903`
- [x] B1 server: 409 `APPROVAL_ALREADY_DECIDED` carries `decidedAt` (+ test) — `19bffb7`
- [x] B2 `ApiProblem.body`; `decideApproval`; helpers `checkEdit`, `refusal`, notices; live `approvals` event parsed
      (`live/client.ts`) and applied (`useLive.approvalsTouch`) + tests — `58a8532`
- [x] B3 `ApprovalDecisionDialog.vue` (approve / deny / edit), page wiring: notices, races, 0:00 expiry, live drop,
      focus, double-click guard; 13 new page tests (incl. the nav badge following a live event) — `e6e4406`. Gate:
      vue-tsc ×2 clean, web vitest **24 files / 248 passed**, G1 0 hits, local-path grep 0; server approvals-api 13/13.
- [x] B4 break round for chunk B: `mutations-b.json`, `run-breaks.py`, `break-b-results.json` — **10/10 red**
      (B-W1 approve without confirm, B-W2 deny reason not sent, B-W3 edit on redacted (button + page guard), B-W4
      browser-clock countdown, B-W5 SSE event ignored, B-W6 event not parsed, B-W7 double click (all three guards),
      B-W8 0:00 watcher, B-W9 409 as a generic error, B-S1 server 409 without decidedAt).

## Decisions / deviations (chunk B)

- D14 (B1) The sketch's "decided 3 s ago" needs the decision time; the 6.2 409 body had `state` + `decidedBy` only, so
  `APPROVAL_ALREADY_DECIDED` now also carries `decidedAt` (server test + break B-S1), as 5.3 added fields the sketch
  drew. Without it the notice reads "was decided, before your answer".
- D15 (B2) `ApiProblem` keeps the whole problem body (`body`), so a 409's extra fields reach the page.
- D16 (B3) Success feedback follows the drawing per decision: Approve → info notice "Approved <tool>" / "The app
  continues the run with the original arguments."; Deny → toast "Denied"; Edit → toast "Approved with edits"
  (approvals.js:183-188). A decision on an app-gone row shows the sketch's "Recorded and audited …" notice; the sketch
  draws it for Approve only, Deny and Edit use the same text with their own verb.
- D17 (B3) Busy labels: Deny "Denying…" (drawn); Approve and Edit "Approving…" (A1 draws no busy confirm; A2's
  "Approving…" wording reused). Fields are disabled while busy.
- D18 (B3) Decided elsewhere while a dialog is open: when the live refetch drops the dialog's row, the page reads
  History's first page to name the outcome (decided by X with when / expired / cancelled); fallback "<tool> is no
  longer waiting" / "The row moved to History." (not drawn). A drawer open without a dialog just closes (its row is
  gone), no notice.
- D19 (B3) Focus: Cancel/Esc returns to the drawer's button (Reka); after a decision or a race the dialog and drawer
  close and focus moves to the notice (`role=status`, `tabindex=-1`), else the Waiting heading.
- D20 (B3) `APPROVAL_INVALID` / `APPROVAL_EDIT_NOT_ALLOWED` on the edit field: the server's detail (it names the field,
  never a value) sentence-cased + "(CODE)"; the sketch draws only the four client errors and the secret one. Other
  refusals (403, 5xx, network) show the shared `FormAlert` inside the dialog, which stays open.
- D21 (B2) The over-64-KiB message keeps one decimal ("71.3 KB"), as drawn (the shared `bytes()` would say "71 KB").
- D22 (B2) The live `approvals` event also refetches the project's open traces (their `approval` field) and System
  (long-poll counts), for chunk C; History refetches page 1 only, never an older page (as Runs does).

## Chunk C status (done)

- [x] C1 webhook events (`WebhookEvents.vue`, `putWebhookEvents` sends `{ events }` only), delivery label "Approval",
      audit phrase `approval_decided` — `db173f8`
- [x] C2 History section (pill from `outcome` then `state`, notes cut + `title`, Load more, empty line, live refetch of
      page 1) — `532097b`
- [x] C3 System: Long-polls tile in Ingest + "Approval long-polls" section (`LongPollsSection.vue`) — `f2c2ec7`, page
      test `5db5a8b`
- [x] C4 server: trace `approval` gains `decidedBy` + `expiresAt` — `dc101db` (approvals-api + a9 + read-trace 27/27)
- [x] C5 `ApprovalNote.vue` on the run page (above the tree), the run peek (before the content box) and the gated
      span's detail — `f8c1647`. Gate: vue-tsc ×2 clean, web vitest **26 files / 266 passed** (+1 System page test
      after: longPolls 4/4), G1 0 hits.
- [x] C6 break round C: `mutations-c.json`, `break-c-results.json` (runner renamed `run-breaks.py`, takes the round
      letter) — **11/11 red**: C-W1 too-late from state only (History + run note), C-W2 events-only save with a URL,
      C-W3 Save enabled with no events (button + guard), C-W4 History note wraps, C-W5 run page / peek / span ignore
      `approval`, C-W6 History not refetched live, C-W7 tile reads the SSE count, C-W8 History order reversed, C-W9
      no "Approval" label, C-W10 existing webhook loads with Approval requests on, C-S1 server trace without decidedBy.

## Decisions / deviations (chunk C)

- D23 (C4) The run notes need who decided ("Approved by X") and the expiry ("m:ss left"); the 6.2 trace field had
  id/state/outcome only, so it gains `decidedBy` + `expiresAt` (test + break C-S1). The reason still never travels
  there (D20): the denied note takes it from the span's own SDK decision note ("denied by X: reason"); without one it
  reads "Denied by X".
- D24 (C5) The waiting note counts down on the server's clock from the inbox answer (the badge's query); if the call is
  not in that answer yet, from `expiresAt` on the browser's clock (off by the clock skew only until the next refetch).
- D25 (C2) History's own loading (3 × 6 skeleton rows) and failure (problem block + Retry) are not drawn; History is
  hidden while the inbox loads or fails, as drawn. Rows are de-duplicated by id across pages.
- D26 (C2) The sketch's History note "the app was not waiting; nothing ran" (h-8) is not built: the server does not
  record whether the app was waiting when the decision was made (history rows always carry `appGone: false`).
- D27 (C3) One warning per project at its cap (the sketch draws one); project names are plain mono text as drawn; the
  table lists projects with open polls only (the server sends busiest first).
- D28 (C1) The events fieldset sits at the end of the Webhook section as drawn, whenever the webhook read succeeds
  (no webhook or the secret key missing → both disabled, "Add a webhook first."). A failed events save shows the shared
  `FormAlert` (not drawn).
- D29 (C1) Audit: "Decided a tool call" + "<decision> <tool>[, with a reason] (<project>)" — not drawn; worded like
  the existing phrases; never args or the reason text (the detail has neither).
- D30 (C1) `budget.test.ts` member case: members now see the two event checkboxes, disabled, as drawn; "no input"
  became "no input except the disabled event boxes".
- D31 (C2) The History overlap fix (300 px cut, Run ≥ 104 px) is asserted by class/title in unit tests; the measured
  no-overlap check (6.0 drill's painted-text test) goes into chunk D's real-browser run.

## Chunk D status (run 1)

- [x] D0a owner change D26 → built: `decided_app_gone` in 0007 (edited in place, unreleased; `migrate-0007` 0.3.0 →
      0007 test green), set by the decision UPDATE from D11's rule on the database clock (`NOT isParked AND
      coalesce(last_polled_at, created_at) < now() - 30 s`), carried by `/api` rows (`decidedAppGone`) and the trace
      `approval`; History "the app was not waiting; nothing ran" (approved/edited), the run note "The app was not
      waiting, so <tool> did not run." — server `e75843e` (7 files / 50 tests), web `d6d5ff9`
- [x] D0b owner change D24: the trace answer has no `now`, but every `/api` answer carries the `Date` header; the API
      client records the offset (`lib/serverClock.ts`, whole seconds) and the waiting note uses it when there is no inbox
      answer, then the browser clock — `d6d5ff9`. Breaks D-S1 (flag not written), D-S2 (parked ignored), D-W1 (History
      ignores it), D-W2 (Date offset ignored): **4/4 red** — `5724611`
- [x] D1 (`0fbed9f`; run: approvals + shell **25 passed**, workers 1) `e2e/approvals.spec.ts` (live project, own project "Tool approvals (e2e)" sorted last): journeys 1–11
      (incl. 5 via the logins-off Console as the second decider, 6 with a 6 s expiry, 9 by SQL-aged polls, 11 with the
      delivery read by SQL and the log), History order vs SQL, the History overlap measured in the browser at
      1600/1280/760/375 (D31: text nodes clipped by overflow ancestors, pairwise per row; no wrap), axe on drawer,
      approve/edit dialogs, inbox + history, member; CSP by the shared fixture. `e2e/shell.spec.ts:82` fixed (3 groups,
      Control = Approvals [+ count] · Budgets).
- [x] D2 (run 2) `fixtures/approvals-screens.ts` + 29 `ap-*` screens: G4 sweep `-g "G4 ap-"` 124 tests, **4 failed
      first** (axe `link-in-text-block` on the empty state's inline link, 1280/375 × both themes) → underlined
      (`012a011`), then 4/4 green
- [x] D3 (run 2) `e2e/approvals-vision.spec.ts` (VISION=1): **41 pairs** (run 1 said 42: a miscount of the list) →
      `build-6.3/vision/a6-a1-*.{sketch,built}.png`; `compare.py` writes side-by-side sheets to `vision/compare/`
      (git-ignored, regenerate). Vision pass on every pair (literal inventory per side, then diff; crops where a full
      sheet was misread). Fixes, each with a test that failed first where one can:
      - the deny counter broke across lines (`.ap-count` nowrap; e2e journey 3 counts its line boxes, red first) — `502426b`
      - an edit error left focus on the button: the field takes focus back, for the client checks (e2e journey 4
        `toBeFocused`) and for the server's refusal once the field is enabled again (unit, red first) — `502426b`, `0c295e8`
      - a run waiting on a gated call showed "Still running" above the approval note; the sketch shows the note alone
        (unit, red first) — `89adc5b`
      - stubs: the decided row tops History in the race / expired / cancelled / app-gone states; the waiting run is
        `running` (sketch `runById`) — `502426b`, `89adc5b`
      Pairs re-shot after the fixes (`f1821b8`).
- [x] D32 (owner ruling) deciders by name, full label in `title` (`personName`, unit test; History By, run notes, the
      409 notice; e2e journey 2 reads "Ana Lima") — `13edf82`
- [x] D4 G5: **14 baselines** (darwin): ap-normal, ap-x-1, ap-approve at 1280 × both themes; ap-normal, ap-x-1 at 375;
      ap-member, ap-empty, ap-edit-invalid, ap-trace-waiting, ap-system-polls-full, ap-events at 1280 light. The mask
      adds `[data-ap-left]`, `[data-ap-dialog-left]`; waited cells carry `data-elapsed`. History times are not masked
      (the stub's times are relative to its own clock; masking that column painted over the dialog). Minted, then
      compared twice (a minute apart): 14/14 — `d5d0e1f`
- [x] D5 one full e2e run (all projects). First run: **209 passed, 3 failed, 1040 did not run**. The g6 project stopped
      on three System G5 baselines that predate 6.3 (no Approvals nav item, no long-polls tile or section), so the
      projects that depend on it did not run. Re-minted after looking at actual vs expected; the only changes are those
      two 6.3 additions (`19cc24e`). Second full run: **1174 passed, 1 failed, 55 skipped, 22 did not run** (15.6 min).
      - The failure was `system.spec.ts:13`, a pre-6.3 assertion of "no Long-polls tile". It now expects the tile and
        the section (`a2e4347`); 6/6 on re-run.
      - The 22 that did not run are the `live` project, blocked by that failure. Run on their own: first 21/22, because
        `budget.spec.ts:125` (5.3) expected no inputs for a member, but since 6.3 the event checkboxes show disabled
        (sketch approvals.js:254). Now it checks for no *enabled* input plus the two disabled boxes; **22/22**
        (`budget.spec` fix in the same commit as this note).

## Decisions / deviations (chunk D)

- D32 (owner ruling, replaces run 1's) History's By, the run notes and the 409 notice show the name ("Ana Lima": the
  label before " <", the whole label without one, "local (logins off)" as is) with the full label in `title`.
- D33 (D1) The e2e's own project is named "Tool approvals (e2e)" so it sorts after the seeded ones.
- D34 (kept, owner ruling in chunk E) Dialog focus on open: the sketch's rule (core.js:151) skips every
  `data-action=close-dialog` button, the footer's Cancel included, so its approve dialog opens on **Approve**. The
  shared `AppDialog` (phase 4) opens on **Cancel**, and it stays so: the confirm exists to stop an accidental approve,
  and opening on Approve would make Enter approve at once (the WAI-ARIA dialog guidance for actions with effects); the
  4.x/5.x confirms stay as they are. The "outlined" Cancel in the 375 pair is the ghost button's focus ring (same
  `btn-ghost` class and CSS as the sketch; e2e journey 2 asserts the class and the focus).
- D35 (kept) The deny hint quotes what the model is told: "denied by Ana Lima <ana@example.org>" (the server writes
  the actor label into the decision note), so it is longer than the sketch's and the counter sits on its own line, kept
  whole. D32 covers names shown to people; this line quotes the model's text.
- D36 (kept) Sample-data differences that are the sketch's: hand-typed sizes (`74 B` for 73 bytes; "cut at 64 KiB
  (66 KiB shown)") where the build measures the text; the invalid-JSON message is the engine's (`JSON.parse`); run ids,
  start times and durations on run pages come from the e2e seed (earlier stages); the sketch's peek lists `send_email`
  as Denied while its note says waiting (its peek reads base data); the build's peek reads the same trace as its note.
  **The waiting run's timeline axis:** the sketch's axis ends at 18.4 s while its own Duration says 47m 00s; the build
  runs the open `send_email` span to now (48m 17s), which is the 3.x behaviour (`openEnd` in `TracePage.vue`, unchanged
  since 3.3, the `trace-running` screen) — 6.3 changed only the stub (the run is `running`, as the sketch's `runById`).
- D37 (kept, earlier stages) Outside 6.3: the "Later" Agents/Evals nav items (hidden since S2), the soft-limit banner on
  Budgets, `http_5xx` vs the sketch's `http_status`, the drawer at 544 vs 560 px (the 3.x drawer). System's wide tables
  at 375 scroll sideways inside their own wrapper, as since 3.3 (the G4 no-overflow check holds); the 6.3 long-polls
  table fits at 375.

## Chunk E status

- [x] Owner rulings: D34 kept (dialogs open on Cancel; Enter must not approve; the 375 "outline" is the ghost
      button's focus ring, same class and CSS as the sketch; e2e journey 2 asserts both). The waiting run's axis is the
      3.x `openEnd` behaviour, unchanged by 6.3 (D36). System's wide tables at 375 scroll in their wrapper as since 3.3
      (D37).
- [x] E1 break round: `run-breaks-all.py` (resumable, merges `mutations-{b,c,d,e}.json`) → **37/37 red**
      (`break-all-results.json`). New E list: E-W1–W11, E-S1. First pass 33/35: E-S1 green (the trace test only had
      `false` rows → test with a stored `true`), E-W4 an equivalent mutant (replaced by the pre-fix code); E-W10/W11
      added for §13b's "app gone pill" and "args parsed" — `cb97a0f`
- [x] E2 release: versions 0.4.0 (server, web, compose default image, `.env.example`, version tests); CHANGELOG one
      `[0.4.0]` Console section; `docs/console.md` web half; Linux System G5 baselines removed for CI — `8f9f4b8`
- [x] E3 implementation record in the plan (final table, D1–D37, breaks, gates) and `pr-body.md` — next commit
- [x] E4 gates: root check (Node 24.12) 73 files / 644 passed / 6 skipped; server tsc clean, 92 files / 900 passed +
      content-scheduler 4 passed (PG 17.12, `STEWARD_TEST_PG_LOG` set, PG-log legs ran); web vue-tsc ×2 clean, 26 files
      / 270 passed, build clean, G1 0; no local paths since `origin/main`
- [ ] E5 one complete e2e run — started after the gates (log outside the repo); result below when it ends

## Sketch shows | built | why

| Row | Sketch shows (A1, approvals.js / approvals.css) | Built | Why / note |
|---|---|---|---|
| 1 | Nav "Approvals" under Control (Later tag gone), default + active | `nav.ts` entry enabled, `matches: ['approvals']` → `aria-current` | D6 |
| 1 | E1: warning-toned count pill at the item's right, `title="N waiting"`, sr-only " waiting" | `.ap-badge` in `ShellLayout.vue` from the inbox `total` | D6, D7 |
| 2 | Header "Approvals" + sub "Tool calls waiting for a person · live" | same (`PageHeader`) | — |
| 2 | Member: "Members can view the queue. Admins decide." | `MemberNote` with the page's wording | — |
| 2 | "Waiting (n) · soonest expiry first", table Tool · Time left · Waiting · Run · Arguments, server order | same; "(500 of N)" past the cap | D4 |
| 2 | Loading: 4 skeleton rows × 5 cells, no count | `SkeletonRows rows=4 cols=5` | — |
| 2 | Error: problem "Couldn't load approvals" with detail, fix, request id, Retry | `ProblemBlock` with `title="Couldn't load approvals"` | D9 (revised) |
| 2 | Empty: "No tool calls are waiting" + how apps gate tools + "See docs/console.md, Approvals" linking to Runs | same text, same link (Runs) | D8 (reverted) |
| 2 | 503 busy callout over the list | same (from a failed refetch) | D10 |
| 3 | Row: mono tool, app-gone pill, m:ss (warn + sr "under a minute" < 1 min, title "expires … (server clock)"), waited, run mid-id, arg note | same | D3, D4 |
| 3 | Drawer (wide, run-peek grammar): tool icon + name + pill, Close; actions Approve (primary, check) · Deny · Edit arguments (disabled + reason); app-gone callout; facts Time left · Waiting · Run (link) · Session (link or —); "Arguments · verbatim, as the app sent them" + Copy; pre with marked markers; notes "N values redacted" / "cut at 64 KiB (… shown)" | same | D5, D12 |
| 3a | App-gone line: "The app stopped checking <rel>; a decision will probably not be used. It expires in m:ss." | same; `<rel>` from `lastPolledAt` (or `createdAt` if it never polled) on the server clock | — |
| 4 | Approve → dialog "Approve <tool>?" / "The app runs <tool> with the arguments as shown. m:ss left." / Cancel ghost · Approve primary | same (`ApprovalDecisionDialog.vue`); one POST per click series | D17 |
| 4 | The dialog opens focused on its primary action (core.js:151 skips Cancel) | opens on Cancel (shared `AppDialog`) | D34 (owner ruling: kept — Enter must not approve) |
| 4 | Approved: info notice "Approved <tool>" / "The app continues the run with the original arguments." | same; focus on the notice | D16, D19 |
| 5 | Deny dialog: "Reason (optional)" textarea (3 rows, maxlength 500), hint "The model sees “denied by <me>” and this reason. N / 500", Cancel · Deny (danger); busy "Denying…" | same; `<me>` = the actor label ("Ana Lima <ana@example.org>"), so the counter moves to its own line, kept whole; toast "Denied" | D16, D35 |
| 6 | Edit dialog (wide): "Arguments (JSON object)" textarea (7 rows, mono) prefilled, hint "The tool runs with these arguments instead of the model's. At most 64 KiB.", Cancel · "Approve with edits"; errors invalid JSON / not an object / over 64 KiB / secret pattern | same; server `APPROVAL_INVALID` on the field too | D20, D21 |
| 6 | Edit disabled with its reason on redacted or cut arguments | same (chunk A) + the page refuses to open it | — |
| 6 | Edit error: the field stays focused with its message | same (focus returns to the field after a client check or the server's refusal) | vision pass |
| 7 | 409: warning "Already approved by <X>" / "<tool> was decided N s ago, before your answer. The row moved to History." | same (`decidedAt` added server-side) | D14 |
| 7 | Expired while open: warning "<tool> expired while the dialog was open" / "Nothing was sent; …" | same, from a 409 or the countdown reaching 0:00 | — |
| 7 | Cancelled: info "<tool> was cancelled: the run was stopped" / "The app stopped the run while it waited, …" | same, from a 409 or the live refetch | D18 |
| 7 | Decision on an app-gone row: info "Approved <tool>" / "Recorded and audited. The app was not waiting, …" | same | D16 |
| 8 | History By: the decider's name ("Ana Lima") | the name; the full label ("Ana Lima <ana@example.org>") in `title` | D32 (owner ruling) |
| 8 | History: "History · newest first · kept up to 30 days"; Tool · Result · By · When · Note · Run; pills Approved / Edited / Denied / Expired / Cancelled / "Approved, too late" / "Edited, too late" (warn); notes cut with a title; Run link; Load more; empty line | same; pill and note from `outcome` first | D25, D26, D31 |
| 9 | Run page / peek / span: info "Waiting for approval: <tool>" / "m:ss left. The run continues when an admin decides. Open in Approvals"; decided notes (approved, edited, denied + reason, too late, timed out, cancelled) + "History" | `ApprovalNote.vue` in all three places; a waiting run shows the note in place of "Still running" | D23, D24 |
| 9–12 | Sample data (sizes, run ids, seed runs, peek spans) | measured / seeded | D36, D37 |
| 10 | System: Ingest tile "Long-polls n / cap · approvals, cap N"; section "Approval long-polls" (cap warning naming STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT, lead line, Project · Open polls · Project cap, none line) before Jobs | same | D27 |
| 11 | (not drawn) delivery log row for `approval.requested` | "Approval" in the Threshold column | §11.1 row 11 |
| 12 | Budgets › Webhook › Events: "Budget alerts" / "Approval requests" with hints; none ticked → Save disabled + "Pick at least one event, or remove the webhook."; Saving… / ✓ Saved; no webhook → disabled + "Add a webhook first."; member read-only; help line | same; `{ events }` only | D28 |

## Commits

- `3e95ea9` docs: chunk plan
- `3a2f12b` server schemas (A1)
- `13822d1` web client, types, helpers (A2)
- `4ef4113` page, drawer, nav + badge (A3, A4)
- `1b80903` fix: owner corrections D8, D9 (B0)
- `19bffb7` server 409 `decidedAt` (B1)
- `58a8532` decision client, refusal rules, live event (B2)
- `e6e4406` decision dialogs and races (B3)
- `ecc97ae` chunk B break round + progress (B4)
- `db173f8` webhook events, delivery label, audit phrase (C1)
- `532097b` History (C2)
- `f2c2ec7`, `5db5a8b` System long-polls (C3)
- `dc101db` server trace approval decidedBy/expiresAt (C4)
- `f8c1647` run page / peek / span notes (C5)
- `d78b0c5` chunk C break round + progress (C6)
- `e75843e` server `decided_app_gone` (D26); `d6d5ff9` web D26 + Date-header clock (D24); `5724611` breaks 4/4 red
- `0fbed9f` e2e journeys + shell fix; `bb0138b` approvals screens + vision spec (D run 1)
- `13edf82` D32 names; `012a011` a11y link; `502426b`, `89adc5b`, `0c295e8` vision-pass fixes; `d5d0e1f` G5;
  `f1821b8` vision pairs (D run 2)

## Next

Read the complete e2e run (E5) and record it here and in the plan's 6.3 gates (`E2E_HERE`); on a failure, fix and
re-run the failing spec. Then the owner reviews the diff and opens the PR with `pr-body.md` (no push from here). After
merge: tag `console-v0.4.0` once `console-image` is green, then SDK `v0.12.0`; commit the Linux G5 baselines from CI's
first run after review.
