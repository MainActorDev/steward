# Build 4.3 progress (restart-safe notes)

Branch `console/4.3-content-screens` (base: origin/main 0cf356b + sketch merge d8a0ef6). Spec: plan §13, sketch A1.
Scratch: a local scratch folder (mutations.json, break-results.json). PG recipe: ../pg.

## Steps
- [x] 1 server: `POST …/redaction-rules/test` (admin, rule-check worker, stores nothing) + run/session previews gain `redactions` and `deleted` (peek box draws "Redacted N values" and "Deleted by …"); tests; full server suite with PG
- [x] 2 web: api types/queries/problems, RedactionMarks.ts, ContentItem.vue, ContentTab.vue, SpanDetail tablist + 6a callout; CSS port; unit tests
- [x] 3 web: run peek box, session drawer box, DeleteContentDialog (run, session, project)
- [x] 4 web: ProjectContentSection (switch + confirm, keep days, RedactionRulesEditor inline form + test + move + remove, failure banner, snippet), danger zone purge row, key-health refused, System banner + column, audit words
- [ ] 5 e2e: seed content; content.spec.ts, project-content.spec.ts; a11y on new screens; G5 baselines (darwin) + re-mint proof; full e2e
- [ ] 6 vision compare vs a4-a1-* shots; comparison.md
- [ ] 7 break round (§13.5) → break-results.json
- [ ] 8 release + docs commit (0.2.0 versions, compose image, CHANGELOG, docs/console.md upgrade note, README, components.md, plan record, PR body)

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

## Commits
- cd96b79 feat(console/server): redaction rule test route; run and session previews carry redactions and the earlier delete (4.3)
- b4e2672 feat(console/server): content delete previews carry the backup keep days (D19)
- 7a03543 feat(console/web): span Content tab, tablist, 6a result line, run delete dialog
- 93eff2a feat(console/web): Run content box in run peek and session drawer
- f279b5d feat(console/web): project Run content section, purge row, redaction banners, key health
- d765df5 test(console/web): content e2e seed, screens, specs
- 7c60aad fix(console/web): Esc over drawer; prefix row; seed item size
