# Blocked model call: the budget box from the sketch (Steward 0.16.0, Console 0.8.0)

Closes the FOLLOW-UPS entry "Blocked model call: the budget box from the sketch is not built" (phase-5 deviations D22
and D24 in `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md`).

## What changes

**SDK (Steward 0.16.0).** A `BUDGET_EXCEEDED` deny can carry `budget` (`BudgetDenyNote`: `state: 'hard'`, `spentUsd`,
`softUsd`, `hardUsd`, `periodEnd`). The Console budget guard fills it from its last known budget block at the moment of
the deny. A newer ack updates it, a failed check (fail open) keeps it, and with no block there is no deny. `intercept()`
copies only those five fields, only under a kept `BUDGET_EXCEEDED`, and only when they are well-formed. Anything else
is left out and the deny stands, so no free text reaches a span through this field. `budgetDenyNote()` is exported from
the index and the `./telemetry/events` subpath. Additive: the event schema stays `v: 1`; `contracts/events/v1/denied.jsonl`
changes one line (no run or event count changes).

**Console server.** No code change and no migration: ingest keeps unknown fields in `spans.attrs`, and the trace read
serves them as stored. A new read test pins ingest → trace read for the budget-denied span. Every Console since 0.3.0
already stores the note.

**Console web (0.8.0).** The denied model span opens with the sketch's box (B1, `budgets.js:160-165`, contract §18.9):
"Denied by `steward.budget`" / `decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard`, money
through `usd()`. It replaces the released denied callout on that span only. With no note (SDK ≤ 0.15), another code, a
tool span, or a note the box can't draw, the span keeps today's callout, pinned by tests.

## Releases

- **Steward 0.16.0** and **Console 0.8.0**. Precedent: every additive feature so far was a minor release on both
  sides, for example Steward 0.11.0 (the budget guard) through 0.15.0 (the reach subpaths), and Console 0.2.0 through
  0.7.0, one per feature stage. The only patch release, Console 0.1.1, was a fix (ingest hardening).
- As in stage 9.1 (`09e9c4c`) and stage 9.4 (`7b707a5`), the bumps are in this PR: `package.json` + `STEWARD_VERSION`;
  the server and web `package.json`, the default image tag in `compose.yml` and `.env.example` with their deploy tests,
  and the install docs. The upgrade note "From 0.7.0 to 0.8.0" says there is no migration. The `[0.8.0]` CHANGELOG heading
  is left to the release PR, as PR #70 did for `[0.7.0]`.

| SDK \ Console | 0.3.0 – 0.7.0 | 0.8.0 |
|---|---|---|
| ≤ 0.15 | as before | as before (today's callout) |
| 0.16 | the note is stored; today's callout | the box |

## Deviations from the sketch

- **Drawing shortcut, not built:** the sketch puts the box on every model span in `b-stopped`. It is built on the
  denied model span only.
- **Not drawn (owner ruling): the deny reason.** The released callout's "Denied by steward.budget: <reason>" is replaced
  by the box, and the sketch draws no reason, so none is shown with the box. The reason adds only the period (start and
  end) over the box. The Budgets page shows the period.
- **Not drawn, not built:** the soft limit and the period end (sent, not drawn), and how fresh the numbers are (owner:
  no).
- **Sketch sample data outside the box:** the sketch's open span keeps status `ok` with tokens and cost. A real denied
  call never ran, so the build shows status Denied with no token or cost rows. These are the released details rules.

## Evidence

- Parity: the box's computed numbers are identical on both sides at 1600 / 1280 / 760 / 375, in light and dark: size,
  inset, padding, margin, border, radius, colours, icon, fonts, text, and one callout. The only difference is sub-pixel
  line-height rounding. Pairs: `research/20261225-budget-deny-box/vision/`; table in `PROGRESS.md`.
- G5: new darwin baselines `bu-trace-stopped` (1280 light/dark, 375 light) and `bu-trace-stopped-old` (1280 light).
  Linux baselines come from CI's first run.
- Break round: 15 mutations across the SDK, the web and the CSS, 15 red. One of them (the `periodEnd` cap) first came
  back green and got its own test.
- Tests: see `PROGRESS.md` "Tests run".
