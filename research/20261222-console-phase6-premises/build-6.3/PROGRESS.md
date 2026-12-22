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
- D8 (A4) The empty state's link goes to `docs/console.md#approvals` on GitHub (the sketch's placeholder links to
  Runs). Chunk E must give `docs/console.md` an `## Approvals` heading so the anchor resolves.
- D9 (A4) Error state uses the shared `ProblemBlock` (title/fix from the code's problem text, the server's detail,
  status code, request id, Retry), as every other list page does; the sketch's screen-specific title "Couldn't load
  approvals" is not hard-coded (it would replace the server's detail).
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

## Sketch shows | built | why

| Row | Sketch shows (A1, approvals.js / approvals.css) | Built | Why / note |
|---|---|---|---|
| 1 | Nav "Approvals" under Control (Later tag gone), default + active | `nav.ts` entry enabled, `matches: ['approvals']` → `aria-current` | D6 |
| 1 | E1: warning-toned count pill at the item's right, `title="N waiting"`, sr-only " waiting" | `.ap-badge` in `ShellLayout.vue` from the inbox `total` | D6, D7 |
| 2 | Header "Approvals" + sub "Tool calls waiting for a person · live" | same (`PageHeader`) | — |
| 2 | Member: "Members can view the queue. Admins decide." | `MemberNote` with the page's wording | — |
| 2 | "Waiting (n) · soonest expiry first", table Tool · Time left · Waiting · Run · Arguments, server order | same; "(500 of N)" past the cap | D4 |
| 2 | Loading: 4 skeleton rows × 5 cells, no count | `SkeletonRows rows=4 cols=5` | — |
| 2 | Error: problem block with Retry | `ProblemBlock` | D9 |
| 2 | Empty: "No tool calls are waiting" + how apps gate tools + docs link | same text; link to the docs | D8 |
| 2 | 503 busy callout over the list | same (from a failed refetch) | D10 |
| 3 | Row: mono tool, app-gone pill, m:ss (warn + sr "under a minute" < 1 min, title "expires … (server clock)"), waited, run mid-id, arg note | same | D3, D4 |
| 3 | Drawer (wide, run-peek grammar): tool icon + name + pill, Close; actions Approve (primary, check) · Deny · Edit arguments (disabled + reason); app-gone callout; facts Time left · Waiting · Run (link) · Session (link or —); "Arguments · verbatim, as the app sent them" + Copy; pre with marked markers; notes "N values redacted" / "cut at 64 KiB (… shown)" | same | D5, D12 |
| 3a | App-gone line: "The app stopped checking <rel>; a decision will probably not be used. It expires in m:ss." | same; `<rel>` from `lastPolledAt` (or `createdAt` if it never polled) on the server clock | — |

(Rows 4–12 — dialogs, races, history, run page, System, webhook events, delivery label — in chunks B and C.)

## Commits

- `3e95ea9` docs: chunk plan
- `3a2f12b` server schemas (A1)
- `13822d1` web client, types, helpers (A2)
- `4ef4113` page, drawer, nav + badge (A3, A4)

## Next

Chunk B, first step: `ApprovalDecisionDialog.vue` (approve confirm: "Approve <tool>?" / "The app runs <tool> with the
arguments as shown. m:ss left." / Cancel ghost + Approve primary) wired from the drawer's `approve` event to
`POST …/decision`, test-first in `components/approvals.test.ts`; then deny, edit, the 409/expired/cancelled notices,
and the SSE `approvals` event (`live/client.ts` parses it; `useLive.touches` learns the `approvals` key).
