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
- [x] B4 break round for chunk B: `mutations-b.json`, `run-breaks-b.py`, `break-b-results.json` — **10/10 red**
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
| 4 | Approved: info notice "Approved <tool>" / "The app continues the run with the original arguments." | same; focus on the notice | D16, D19 |
| 5 | Deny dialog: "Reason (optional)" textarea (3 rows, maxlength 500), hint "The model sees “denied by <me>” and this reason. N / 500", Cancel · Deny (danger); busy "Denying…" | same; `<me>` = the actor label; toast "Denied" | D16 |
| 6 | Edit dialog (wide): "Arguments (JSON object)" textarea (7 rows, mono) prefilled, hint "The tool runs with these arguments instead of the model's. At most 64 KiB.", Cancel · "Approve with edits"; errors invalid JSON / not an object / over 64 KiB / secret pattern | same; server `APPROVAL_INVALID` on the field too | D20, D21 |
| 6 | Edit disabled with its reason on redacted or cut arguments | same (chunk A) + the page refuses to open it | — |
| 7 | 409: warning "Already approved by <X>" / "<tool> was decided N s ago, before your answer. The row moved to History." | same (`decidedAt` added server-side) | D14 |
| 7 | Expired while open: warning "<tool> expired while the dialog was open" / "Nothing was sent; …" | same, from a 409 or the countdown reaching 0:00 | — |
| 7 | Cancelled: info "<tool> was cancelled: the run was stopped" / "The app stopped the run while it waited, …" | same, from a 409 or the live refetch | D18 |
| 7 | Decision on an app-gone row: info "Approved <tool>" / "Recorded and audited. The app was not waiting, …" | same | D16 |

(Rows 8–12 — History, run page and peek, System, webhook events, delivery label — in chunk C.)

## Commits

- `3e95ea9` docs: chunk plan
- `3a2f12b` server schemas (A1)
- `13822d1` web client, types, helpers (A2)
- `4ef4113` page, drawer, nav + badge (A3, A4)

- `1b80903` fix: owner corrections D8, D9 (B0)
- `19bffb7` server 409 `decidedAt` (B1)
- `58a8532` decision client, refusal rules, live event (B2)
- `e6e4406` decision dialogs and races (B3)
- next commit: chunk B break round + this progress (B4)

## Next

Chunk C, first step: the History section under Waiting, test-first in `components/approvals.test.ts`
(`keys.approvals(pid, 'decided', cursor)`; "History · newest first · kept up to 30 days"; Tool · Result · By · When ·
Note · Run; pills Approved / Edited / Denied / Expired / Cancelled and "Approved, too late" / "Edited, too late" from
`outcome`; notes truncated with a title; "Load more" while `next`; the empty line "Nothing decided yet. …"; hidden while
the inbox is loading or failed). Then the run page / peek notes from the trace's `approval`, System long-polls, the
webhook event checkboxes, the delivery log "Approval" label and the `approval_decided` audit phrase.
