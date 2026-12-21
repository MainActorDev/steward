Console 0.2.0: run content screens (phase 4, stage 4.3)

## Summary
Stage 4.3 of the Console phase-4 plan (`plans/20261219T000000Z-butler-console-v1-phase-4-plan.md` §13): the web half of
run content, built 1:1 from the owner's sketch pick A1 (transcript), and the release prep for Console **0.2.0**
(server half landed in 4.2; needs the Steward SDK 0.10.0 or newer with `content: true`; off by default per project).

- **Span drawer Content tab** (Details | Content, APG tablist): messages sent to the model by role and position, the
  earlier-messages line with a link to the span that holds them, the reply and tool calls; tool arguments and result
  (red with the Error pill); redaction markers as `<mark>` with an accessible name; Load more; every state (off, kept,
  expired, deleted, not stored, loading, error, member, logins off). Content is rendered as text only (no `v-html`, K21).
- **6a:** a failed tool span's error callout shows the first line of its stored result under the code and meaning.
- **Deletes** for a run (span drawer, run peek), a session (session drawer) and a whole project (danger zone): counts
  from the preview, typed confirmation, the backups line with the configured keep days, audited.
- **Project page "Run content"**: switch with confirm, keep days, redaction rules (inline add/edit, Test against a
  sample, move, remove), always-on built-ins, the app snippet, the failing-rule banner and "Timed out" pill.
- **System page**: `REDACTION_LIMITED` banner; key health "Content refused (24 h)"; audit words for the new actions.
- **Server (6b only):** `POST /api/projects/:id/redaction-rules/test` (admin, on the rule-check worker, stores nothing);
  run and session previews carry `redactions` and the earlier delete; delete previews carry `backupKeepDays` (D19).
- **Release:** `console/server` and `console/web` at `0.2.0`; `compose.yml` and `.env.example` default image tag
  `0.2.0`; CHANGELOG "Steward Console 0.2.0: run content"; `docs/console.md` "From 0.1.1 to 0.2.0" (migration 0005
  after the automatic pre-migration dump, every project stays off, rollback with that dump; SDK 0.10.0 apps are safe
  against 0.1.x) and install lines; README install lines; `docs/design-system/components.md` Run content table.

No new dependencies; `pnpm-lock.yaml` unchanged.

## Screens (sketch A1 → built)
The full "Sketch shows | built | why" table is in the plan's 4.3 implementation record (§13.4 rows); the G6 vision
verdicts per pair are in `research/20261219-console-phase4-premises/build-4.3/comparison.md`: every pair matches or
differs deliberately (seed data; the sketch's control bar at 375). Not built because A1 was picked: A2's compact rows,
"Expand all", the rule dialog.

## Tests
- Web: `vue-tsc` clean; Vitest 18 files / 163 tests; `vite build`.
- E2E (built app served by the Console, seeded PostgreSQL 17, macOS): the whole suite after a fresh `vite build` at 0.2.0, 956 tests: 956 passed, 0 failed, 0 skipped (14.2 min).
  New `content.spec.ts`, `project-content.spec.ts` (every state × role, hostile content with 0 CSP violations and 0
  dialogs, Load more walks every item once, delete counts equal the preview's, deleted state after a delete).
- G4 axe 0 serious/critical on every new screen and state; G5 darwin baselines minted (whole set 51/51 on repeated
  runs, thresholds unchanged); G1 0 token literals.
- Server: suite with PostgreSQL after the server step, 738 passed; the scheduler latency case is host-load sensitive
  (see 4.2), CI decides. Version tests (`deploy`, `workflows`) green at 0.2.0.
- Root `pnpm check`: green (tsc; Vitest 68 files, 574 passed, 6 skipped: the PostgreSQL-only cases without `STEWARD_TEST_PG`). `pnpm audit`: no known vulnerabilities.
- Vite advisory list: the build serves `dist` through Fastify only; no `vite --host` anywhere.

## Break round (§13.5)
20 mutations, 20 red (`build-4.3/mutations.json`, `break-results.json`): v-html, raw markers, member Delete, tablist
arrows, switch without confirm, content days check, hidden 400, Load more page 1, scroll regions not focusable, literal
colour (G1), callout args (r3), callout without content, backups line, `REDACTION_LIMITED` on System and on the project
page, prefix link to the current span, U+FFFD hidden, sanitised count missing, banner-link underline.

## Deviations (reasons in the plan record)
- Hostile single line ~56 KiB, not 64 KiB: ingest refuses an item whose JSON exceeds 64 KiB (`TOO_LARGE`).
- Delete previews also carry `backupKeepDays` so the dialogs name the configured backup days (D19).
- Rule form sample box starts empty (sketch text is sample data); an empty rules table shows "No rules yet.".
- U+FFFD count read from the stored text (no `sanitized` column).
- Bugs fixed on the way: Esc in a dialog over a drawer closed the drawer; the prefix row counted as an item; inline
  and banner links not underlined; scroll regions not focusable at 375 for members.

## CI must supply
- **21 Linux G5 baselines** (first Linux run skips them with attachments; extract with
  `report-attachments.py --title-prefix 'G5 '` and commit): new `content-model-1280-light`, `content-model-1280-dark`,
  `content-model-375-light`, `content-tool-1280-light`, `content-tool-1280-dark`, `project-content-1280-light`,
  `project-content-1280-dark`, `project-content-375-light`, `peek-delete-run-1280-light`; changed `project-1280-light`,
  `project-1280-dark`, `run-peek-featured-1280-light`, `run-peek-featured-1280-dark`, `trace-span-1280-light`,
  `trace-span-1280-dark`, `session-1280-light`, `session-1280-dark`, `system-1280-light`, `system-1280-dark`,
  `audit-1280-light`, `audit-1280-dark`.
- The `console-image` run of 0.2.0 (build, verify, smoke by digest with 4.2's content leg).

After merge: main's image run green → tag `console-v0.2.0` → anonymous pull check → Release notes.
