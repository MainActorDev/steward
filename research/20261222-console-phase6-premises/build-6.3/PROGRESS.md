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

## Chunk A status

- [ ] A1 server read-schemas: `ApprovalRow`, `ApprovalsResponse`; `longPolls` + webhook `events` required; server test
      parses the list answers
- [ ] A2 web client + types (`fetchApprovals`, `keys.approvals`, server-now skew), helpers (`approvals.ts`) + tests
- [ ] A3 route + nav entry + E1 badge + tests
- [ ] A4 inbox page Waiting section (all list states) + read-only drawer + tests

## Decisions / deviations

(none yet)

## Sketch shows | built | why

| Row | Sketch shows (A1, approvals.js / approvals.css) | Built | Why / note |
|---|---|---|---|

## Commits

## Next

A1.
