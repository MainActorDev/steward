# Build 4.3 progress (restart-safe notes)

Branch `console/4.3-content-screens` (base: origin/main 0cf356b + sketch merge d8a0ef6). Spec: plan §13, sketch A1.
Scratch: the builder's local scratch folder (mutations.json and break-results.json are copied into this folder). PG recipe: embedded PostgreSQL 17 on port 55432.

## Steps
- [x] 1 server: `POST …/redaction-rules/test` (admin, rule-check worker, stores nothing) + run/session previews gain `redactions` and `deleted` (peek box draws "Redacted N values" and "Deleted by …"); tests; full server suite with PG
- [x] 2 web: api types/queries/problems, RedactionMarks.ts, ContentItem.vue, ContentTab.vue, SpanDetail tablist + 6a callout; CSS port; unit tests
- [x] 3 web: run peek box, session drawer box, DeleteContentDialog (run, session, project)
- [x] 4 web: ProjectContentSection (switch + confirm, keep days, RedactionRulesEditor inline form + test + move + remove, failure banner, snippet), danger zone purge row, key-health refused, System banner + column, audit words
- [x] 5 e2e: seed content; content.spec.ts, project-content.spec.ts; a11y on new screens; G5 baselines (darwin) + re-mint proof; full e2e
- [x] 6 vision compare vs a4-a1-* shots; comparison.md
- [x] 7 break round (§13.5) → break-results.json (20/20 red)
- [x] 8 release + docs commit (0.2.0 versions, compose image, CHANGELOG, docs/console.md upgrade note, README, components.md, plan record, PR body)

## Decisions
- Step 1 server suite (PG 17, Node 24.20): 70 files / 738 tests passed; content-scheduler.test.ts (runs alone) red on 2 latency cases (warm p99 107 / 125 ms vs < 100 ms) with refused 0 and queue wait <= 4 ms at load average 26-34: host load, not this change (4.3 does not touch the scheduler). CI judges the target; threshold not loosened.
- Server: the three delete previews also carry `backupKeepDays` (STEWARD_CONSOLE_BACKUP_KEEP) so the dialogs' backups line names the configured days (D19, 13.2-6c); the web cannot read the setting otherwise.
- A2's row styles, "Expand all" and the rule dialog are not built (A1 picked). Sketch sample text in the rule form's sample box is not prefilled (sample data); Test is disabled until a sample is typed.
- U+FFFD count: the item row has no `sanitized` column, so the count is the number of U+FFFD characters in the stored text (and call arguments).
- 6a: the result's first line is shown under the code AND its meaning (plan text), where the sketch shows only the line.
- Rules table with no rules: one muted row "No rules yet." (the sketch always has rules; an empty tbody reads broken).
- Failure banner: shown while /api/system lists the project under REDACTION_LIMITED (the server's own rule: own failures after the last rules save); title "Rule X timed out <rel>" from the system's redaction entry.
- e2e: the hostile long line is ~56 KiB, not 64 KiB: ingest refuses an item whose JSON is over 64 KiB (TOO_LARGE), so a 64 KiB text cannot be stored at all. The cut transcript is ~57 KB "of 210 KB".
- e2e seed: the sketch's `"api_key":"[REDACTED:api_key]"` is re-redacted by the Console's built-in credential pattern to `[REDACTED:credential]` (redacted twice, by design), so the seed writes "signed with [REDACTED:api_key]" to keep the marker the journey reads.
- Bug found by e2e: Esc in a dialog opened over a drawer (run peek, session drawer) also closed the drawer; SideDrawer now ignores Esc while a [data-dialog] is open.
- Bug found by e2e: the `model.input.prefix` row counted as an item in the meta line; filtered (it is the "earlier messages" line).
- Step 5 a11y: `a11y.spec.ts` G4 iterates `SCREENS`, which already holds every new screen and state (content-* incl. member / logins off / c-* states, details-error, peek-delete-run, peek-member, session-delete, project-content*, project-rule-failing, project-c-errors, project-switch-confirm, project-purge = Delete all content, system-redaction-limited); nothing to add. The full run found axe `link-in-text-block` (serious) on every content-model / content-member / content-logins-off capture: the prefix line's "Open them" link was colour-only (Tailwind preflight strips the underline the sketch's plain `<a>` keeps). Fixed with `.c-prefix .link { text-decoration: underline }` (matches the sketch); content-model darwin baselines re-minted.
- Step 5 e2e: the switch-confirm and delete-run dialogs ran axe inside the 150 ms fade-in (colour-contrast on half-opaque text); both journeys wait 250 ms first, as `a11y.spec` `ready()` does. `system.spec` "healthy" expected the key-health header without the new "Content refused (24 h)" column; updated. Also from the full run: the 6a callout's "Content" link (details-error, trace 1600, trace-span) got the same underline (`.link-inline`); the snippet `pre` and the rules `.table-wrap` overflow at 375 with nothing focusable for members (axe scrollable-region-focusable) → `v-scroll-focus`.
- Step 5 results (macOS, built assets, 2 workers): full run 956 = 901 passed, 50 failed (48 G4 captures on the 3 causes above + the 2 spec fixes), 5 did not run (live, after chromium failed). After the fixes: `--last-failed --no-deps` 51 passed + 4 failed (rules table at 375, member) → fixed, those 4 passed; `--project=live --no-deps` 5 passed. Not re-run as one whole suite after the fixes (time); the next full run is the step-8 gate.
- G5 proof: 4 whole-set runs before this step (2 in the earlier session's proof log, 2 at 18:33, 51/51 each; the earlier session's third run timed out under load average ~40 and is not counted), then after re-minting content-model ×3 and trace-span ×2 (underline): 2 back-to-back `--project=g6 --no-deps -g G5` runs, 51/51 passed each. Thresholds unchanged.
- Linux G5 baselines CI must supply (skip-with-attachment on the first Linux run; extract with `report-attachments.py --title-prefix 'G5 '`): new `content-model-1280-light`, `content-model-1280-dark`, `content-model-375-light`, `content-tool-1280-light`, `content-tool-1280-dark`, `project-content-1280-light`, `project-content-1280-dark`, `project-content-375-light`, `peek-delete-run-1280-light`; changed (their Linux files are already deleted in de29857) `project-1280-light`, `project-1280-dark`, `run-peek-featured-1280-light`, `run-peek-featured-1280-dark`, `trace-span-1280-light`, `trace-span-1280-dark`, `session-1280-light`, `session-1280-dark`, `system-1280-light`, `system-1280-dark`, `audit-1280-light`, `audit-1280-dark` — 21 files.
- Step 6: `comparison.md` — every key pair matches or differs deliberately; one defect (prefix link underline) fixed in step 5. Banner links not underlined: fixed after step 6 (below).

- Banner-link underline (A1): `.callout .link { text-decoration: underline }` (scoped; offset 2px already on `a`), asserted in `project-content.spec` journey 5. No G5 capture shows a callout link: an `--update-snapshots=all -g G5` mint changed only `system-1280-light/dark` (1.2 % in the ingest cards, seed noise; reverted), so no baseline re-minted and the Linux list is unchanged. Proof: 2 fresh `--project=g6 --no-deps -g G5` runs, 51/51 each; journey 5 passed.

- Step 7 break round (§13.5): 20 mutations (`mutations.json`: exact find/replace + targeted specs), each run alone against its specs (vitest with NO_COLOR; Playwright `--no-deps -g` on a rebuilt web for the 3 e2e ones; G1 via `scripts/g1.sh`), hash-checked restore, `git status` clean after every one. 20/20 red (`break-results.json`): v-html (no-v-html + content unit; hostile-content e2e), markers raw, member Delete, tablist arrows, switch without confirm, content days client check, 400 hidden, Load more page 1, scroll regions not focusable (axe G4 project-content 375, 4 red), literal colour (G1 1 hit), (r3) callout args, callout without content, backups line, REDACTION_LIMITED on System and on the project page, prefix link to the current span, U+FFFD hidden, sanitised count missing; plus the banner-link underline (journey 5). No test needed strengthening. Controls on the clean rebuild: G1 0 hits; hostile e2e 1/1, G4 project-content 16/16, journey 5 1/1 passed.

### §13.4 Sketch shows | built | why (A1; copied into the plan by the docs commit)
| Sketch shows | Built | Why |
|---|---|---|
| Span drawer: Details / Content tabs | Built: APG tablist (arrows, Home/End, activation) | picked A1 |
| Content tab meta line "N items · N redacted · N stored" + "Delete run content" | Built (admin only; members get no action) | A1; T5 |
| Dashed "N earlier messages … Open them" line | Built, link to the run that holds them; link underlined | A1, 6c; axe link-in-text-block |
| "Sent to the model · N new in this call", role rows with #n · size · redacted, Reply section, "Calls <tool> <id>" code boxes | Built | A1 |
| Redaction markers, `[image: …]` token | Built as `<mark>` with accessible name, dashed token | K21, 13.2-3 |
| Tool span: Arguments / Result + Error pill / red result box | Built | A1 |
| Long history, Load more, cut transcript "of 210 KB" | Built; hostile line ~56 KiB (64 KiB cannot be stored: TOO_LARGE) | ingest item limit |
| Content states off / kept / expired / deleted / loading / error / member / logins off | Built | A1 states |
| U+FFFD sanitised count | Built from U+FFFD count in stored text | no `sanitized` column |
| Details error callout first line (6a) | Built: first line under code AND meaning | plan 6a text |
| Run peek / session drawer "Run content" box + Delete content | Built | shared shots |
| Delete run / session / all-content dialogs with typed confirm and backups line | Built; backups days from `backupKeepDays` (server) | D19 |
| Project Run content section: switch with confirm, keep days, rules table (move, edit, remove), add form with sample Test, secret warning, always-on line, snippet | Built; sample box empty and Test disabled until typed; empty rules table shows "No rules yet." | sample data not prefilled; an empty tbody reads broken |
| Failing-rule banner + "Timed out" pill | Built from /api/system REDACTION_LIMITED | server's own rule |
| System REDACTION_LIMITED banner + key health "Content refused (24 h)" | Built | OD1, 6c |
| Audit action words | Built | 13.2-6 |
| A2 compact rows, "Expand all", rule dialog | Not built | A1 picked |
| Sketch control bar, Later nav group, Long-polls tile | Not built | sketch chrome / Later items |
| "Content · Later" tab label and toast (`blocks.js:173,191`) | Replaced by the built tab | sketch mechanics |
| "Run content · Later · G3" box (`admin.js:40`) | Replaced by the picked section | — |
| "OTLP endpoint and serve keys · Later · G8" half of that box | Hidden | S2 |

## Commits
- cd96b79 feat(console/server): redaction rule test route; run and session previews carry redactions and the earlier delete (4.3)
- b4e2672 feat(console/server): content delete previews carry the backup keep days (D19)
- 7a03543 feat(console/web): span Content tab, tablist, 6a result line, run delete dialog
- 93eff2a feat(console/web): Run content box in run peek and session drawer
- f279b5d feat(console/web): project Run content section, purge row, redaction banners, key health
- d765df5 test(console/web): content e2e seed, screens, specs
- 7c60aad fix(console/web): Esc over drawer; prefix row; seed item size
- de29857 test(console/web): G5 darwin baselines (content screens + re-mints)
- 109e612 fix(console/web): inline links underlined, scroll regions focusable, e2e axe timing, key health header; content-model and trace-span re-mints
- 1b7ab16 docs(console): steps 5-6 results, Linux baselines list, comparison.md
- 839723b fix(console/web): banner and callout links underlined (journey 5)
- 4412b83 test(console): break round, 20/20 red (mutations.json, break-results.json)
- 586c73a chore(console): 0.2.0 — versions and default image tag (compose.yml, .env.example; deploy/workflows tests)
- docs(console): 0.2.0 — CHANGELOG, docs/console.md upgrade note + install lines, README, components.md, plan 4.3 record, PR body (this commit)

## Step 8 results
- Final e2e (fresh `vite build` at 0.2.0, built assets, macOS, 2 workers, PG 17): 956 passed, 0 failed, 0 skipped (14.2 min).
- Web `vue-tsc` clean; Vitest 18 files / 163 passed. Server `deploy` + `workflows` tests 32 passed, 1 skipped at 0.2.0; server code unchanged since step 1's full PG run, so not re-run.
- Root `CI=true pnpm@10.34.10 check` (Node 24.12): green, 68 files / 574 passed / 6 skipped. `pnpm audit`: no known vulnerabilities. `pnpm-lock.yaml` unchanged since base.
- Not pushed; no PR, no tag. Remaining for the parent: push, open the PR with `pr-body.md`, add the 21 Linux G5 baselines from CI's first run, CI's image run of 0.2.0, then the release order after merge.
