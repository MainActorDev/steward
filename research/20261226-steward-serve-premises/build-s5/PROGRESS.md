# steward serve S5 — Console web for serve callers (plan §12e; contract §22; sketch `?v10=a`)

Worktree: steward-wt-serve-s5, branch `wt/serve-s5` from origin/main 0a1cb4ba. Node 24.24, TMPDIR=a scratch folder.
Rules: related tests + vue-tsc per change; full suites ONCE at the end (E2). One Chromium, ≤ 2 pages. Postgres only
if console/server is touched (cluster 55435 under serve-s5/pg, `b5_`). Leak sweep per commit.

## Chunk plan

- [x] **A — API client + project keys page** (ff6782e2; usage/runs client additions moved to C/D where they are used) (§22.4 table part)
  - A1 api: `KeyRow` already from `KeysResponse` (S4 fields); `updateKeyLimits` mutation (`PATCH …/keys/:keyId`),
    `UsageByCallerResponse` type + query (for D); runs `serveKey` param (for C). Unit tests for the pure helpers.
  - A2 pure helpers `serveKeys.ts`: limits summary parts ("$20 / month", "$15 / month (alert only)", "60 runs/min · 4 at
    once", "No limits"), state pill (soft → warn "Over soft limit"; hard → danger "Hard limit reached" + "runs refused
    until {d Mon yyyy}" from `refusedUntil`), spend cell (`usd` shared formatter; "—" for ingest/evals). Tests first.
  - A3 `KeysTable.vue`: Spend this month column (after Status), label cell with limits lines, Status pill, health
    truncation 110 px, actions "Edit limits" above Revoke (disabled for revoked serve key with title), hint paragraph
    under the table. Member: no Edit/Revoke/Create. Without serve keys: earlier screens identical? (contract: the
    column appears always? check sketch: the sketch adds the column whenever ON; a project with no serve keys still
    shows "Spend this month" with "—" rows → decide from sketch; record).
  - A4 component tests (admin/member, revoked, hard/soft, ingest row "—").
- [x] **B — Edit limits dialog** (afbbf3fa) (§22.4 dialog): wide dialog grammar, two fieldsets, field hints, empty/edit/saving
  read-only/`400 VALIDATION` fields → messages (`above_hard`, `min_0`, `min_1`, `whole_number`, `max`,
  `max_6_decimals`, `not_a_number`), `409 KEY_REVOKED` race (fields disabled, Close only, closing refreshes), other
  errors (released callout); toast on save; row refresh (invalidate keys). Tests.
- [x] **C — Runs Caller column + filter + run page caller line**: column after Version/Agent; filter select after
  Agent/Version ("Any caller", keys in table order, " · revoked"), `?serveKey=` in URL + read, cursor reset, Clear all;
  running rows filtered too (live runs list: check S4 server filters `?serveKey` on running rows); run page "Caller: …"
  line + no-caller state. Tests.
- [x] **D — Usage "By caller"** (E3) after "By agent", rows add up to Cost KPI, revoked muted, "No caller" row, empty
  range → not rendered; e2e journeys (§18 of the plan) + axe; sketch-vs-built pairs (fullPage both sides, same state,
  every spec sheet state incl. dialogs, 375, dark).
- [ ] **E1** — re-shoot all pairs full-page; own vision literal-inventory per pair; break round (mutations JSON first).
- [ ] **E2** — docs (docs/console.md), CHANGELOG under Console 0.9.0 (unreleased), plan Implementation record S5, PR
  body in research/…/build-s5/, final suites once (web unit, `typecheck` script, g1.sh origin/main, vite build;
  server suite vs Postgres only if server touched).

## Decisions

- C/D (owner rulings 2026-12-26 accepted A/B choices; recorded for the Implementation record):
  - Page URL parameter is ?serveKey= (contract §22 route table); the sketch's own hash uses ?caller=.
  - The caller filter narrows the running group too (contract §22.2): server gap fixed in 814841b6 (other filters
    still leave the running group whole, as released).
  - Run page: the caller line is a second .a-sub between the title and the ids (PageHeader `line` slot), as drawn.
  - Usage By caller rows in the server's order (cost, then runs), not the sketch's keys-table order.
  - A failed by-caller read shows the released problem block inside the section (undrawn; the page keeps the rest).
  - key_limits_updated had no words on the Audit page although the dialog promises the audit log: fixed (d6a5d1fb).
- RULED (owner, STACK): caller under the agent, spend as the Status cell's last line; was OPEN (D33 fit at 1280, measured with fit.spec, darwin, 60 px Linux spare):
  - runs: natural 1044 (no callers) / 1092 (callers) vs 954 allowed; squeezing Caller 96 px, Session 72 px,
    Agent 88 px reaches 1046 at best. Options: (a) Caller as a second line under the agent (D33 precedent: the error
    code under the pill), (b) keep the column and let the runs table scroll at 1280 (the sketch's own state: S0
    measured it already overflowing), (c) trim another column.
  - keys: project (no serve keys) 956 vs 954 (Spend column, 2 px); sv-keys 1038 vs 954 (Status 191 with the hard
    sentence, Label 155 with the limits lines, Actions 99). Wrapping the hard sentence saves ~12 px only.
  - fit.spec additions (sv-runs, sv-keys) are NOT committed until this is decided; runs and project fail the gate now.
- RULED (owner): delete exactly the changed Linux G5 baselines (measured: 43, 1908f988); was OPEN: released Linux G5 baselines that S5 changes (runs*, trace*, project*, usage*, rc-*, ag-runs-ver, ap-trace-waiting,
  content-*, bu-trace-*): propose deleting them in the PR so CI's first Linux run attaches fresh captures for review.
- RULED (owner): keep; was OPEN: a project without serve keys shows "By caller" with only "No caller" (contract §22.5 as written).

- No server gap so far: the key answer carries every drawn keys-table field (limits, budgetState, refusedUntil for the
  "until" date, spentUsd for the spend; owner-accepted in S4: spend from the key answer, not usage?by=serve_key).
- Spend column, health truncation (110 px, title) and the hint line apply to every project's keys table (contract
  §22.4 lists them unconditionally); the phase-9 150 px wrapping rule for health is replaced.
- The hard pill and its sentence get a space text node between them (screen readers read two words, not one run-on).
- Curly apostrophe in "this key’s spend" as the sketch draws it (the contract's markdown shows a straight one).
- Field rules the sketch doesn't draw (min_0, max, max_6_decimals, not_a_number) use the drawn wording style.
- The dialog does not check values itself: typed non-numbers go to the server as typed; 400 VALIDATION names them.
- Limits summary: whole dollars without cents ("$20"), other amounts through the shared usd() (4 decimals under $1;
  the sketch's own helper shows 2; undrawn case).
- The PATCH answer is not read (the dialog refreshes the keys query), so no answer type is written for it.
- Sample rows in src/components/serveSample.ts (reused by the sketch-vs-built stubs in D).

## Commits

- c54d4c75 test: the D33 fit check covers the serve screens (red on purpose)
- ee7c6d65 feat: STACK (caller under agent, spend in Status), Fallback config wraps, agent 90 px; fit 13/13
- 5fe865da test: only serve keys carry a spend line (break e6 survived first)
- 1908f988 test: drop the 43 Linux G5 baselines whose screens change (measured main vs branch)
- 143176b8 test: runs pairs draw the sketch's own rows; no-caller run v3

- 814841b6 fix(console): the runs list's caller filter narrows the running group too (S5) [server gap]
- 9a1fe120 feat(console-web): runs Caller column and filter, the run page's caller line (S5)
- d6a5d1fb fix(console-web): the Audit page words a serve key's limits change (S5)
- 353b4530 feat(console-web): Usage 'By caller' (S5)
- 5c595bdf test(console-web): serve caller e2e: G4/G5 screens, §18 journey, pairs (S5)

- ff6782e2 feat(console-web): serve keys on the project keys table: spend, limits, budget pill (S5)
- afbbf3fa feat(console-web): the Edit limits dialog for a serve key (S5)

## E1/E2 notes

- Breaks: c1 1/1, c2 8/8, d1 8/8, e1 8/8 (e6 survived first, red after 5fe865da), ab 11/11, fit 5/5 → 41, 40 red at once.
- G5: main build 181/181 vs darwin baselines; branch 149/181 at 2% (32 fail); pixel diff main vs branch: 43 screens
  > 0.05% (noise ≤ 0.003%, System 0.013% = live stream count).
- Pairs: 17 re-shot after STACK; literal inventory on all 17; findings: runs rows diverged (seed ≠ sketch) → feed the
  sketch's rows; no-caller run lacked v3 → stub fixed.
- Final suites (00:08 WIB, load ~5): server 152/1448, scheduler 4/4, web 64/555, typecheck, g1, build OK; e2e below.
