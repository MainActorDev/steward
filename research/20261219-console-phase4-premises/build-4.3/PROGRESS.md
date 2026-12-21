# Build 4.3 progress (restart-safe notes)

Branch `console/4.3-content-screens` (base: origin/main 0cf356b + sketch merge d8a0ef6). Spec: plan §13, sketch A1.
Scratch: a local scratch folder (mutations.json, break-results.json). PG recipe: ../pg.

## Steps
- [x] 1 server: `POST …/redaction-rules/test` (admin, rule-check worker, stores nothing) + run/session previews gain `redactions` and `deleted` (peek box draws "Redacted N values" and "Deleted by …"); tests; full server suite with PG
- [ ] 2 web: api types/queries/problems, RedactionMarks.ts, ContentItem.vue, ContentTab.vue, SpanDetail tablist + 6a callout; CSS port; unit tests
- [ ] 3 web: run peek box, session drawer box, DeleteContentDialog (run, session, project)
- [ ] 4 web: ProjectContentSection (switch + confirm, keep days, RedactionRulesEditor inline form + test + move + remove, failure banner, snippet), danger zone purge row, key-health refused, System banner + column, audit words
- [ ] 5 e2e: seed content; content.spec.ts, project-content.spec.ts; a11y on new screens; G5 baselines (darwin) + re-mint proof; full e2e
- [ ] 6 vision compare vs a4-a1-* shots; comparison.md
- [ ] 7 break round (§13.5) → break-results.json
- [ ] 8 release + docs commit (0.2.0 versions, compose image, CHANGELOG, docs/console.md upgrade note, README, components.md, plan record, PR body)

## Decisions
- Step 1 server suite (PG 17, Node 24.20): 70 files / 738 tests passed; content-scheduler.test.ts (runs alone) red on 2 latency cases (warm p99 107 / 125 ms vs < 100 ms) with refused 0 and queue wait <= 4 ms at load average 26-34: host load, not this change (4.3 does not touch the scheduler). CI judges the target; threshold not loosened.

## Commits
- cd96b79 feat(console/server): redaction rule test route; run and session previews carry redactions and the earlier delete (4.3)
