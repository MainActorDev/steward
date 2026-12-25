# The 58 released darwin baselines that differ outside the sidebar (stage 9.4, E3b)

Old = the committed baseline; new = a fresh capture at 87dc44b (all 141 released G5 shots pass the 2 % gate).
Evidence per screen: the diff box outside the sidebar strip (x > 230 at 1280), the share of changed pixels on a mask
edge, and old | new | diff crops read by vision (scratch sheets). Classes: (a) intended 9.4 content, (b) test noise
(incl. a stale baseline older than the released UI), (c) unintended change to a released screen.

| screen | class | cause | action |
|---|---|---|---|
| `ag-agent-created-1280-light` | b, stale before 0.6.0 | stale baseline: the agents list's "Last eval" column (8.3, released 0.6.0) came after this 7.3 baseline; plus "2 s ago → 3 s ago" | re-mint after vision confirms; mask the created-just-now time |
| `ag-create-invalid-1280-light` | b, stale before 0.6.0 | stale baseline: the agents list's "Last eval" column (8.3, released 0.6.0) came after this 7.3 baseline; plus "2 s ago → 3 s ago" | re-mint after vision confirms; mask the created-just-now time |
| `ag-create-secret-1280-light` | b, stale before 0.6.0 | stale baseline: the agents list's "Last eval" column (8.3, released 0.6.0) came after this 7.3 baseline; plus "2 s ago → 3 s ago" | re-mint after vision confirms; mask the created-just-now time |
| `ag-runs-ver-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `ap-system-polls-full-1280-light` | b | live server numbers on the real seed: p95 ack "51 ms → 57 ms", the backup file name's date "20261224 → 20261225" | mask the p95 value and the job details' file name, re-run |
| `ap-trace-waiting-1280-light` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `content-model-1280-dark` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `content-model-1280-light` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `content-tool-1280-dark` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `content-tool-1280-light` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `ev-case-1280-dark` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-case-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-case-375-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-dense-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-dense-375-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-gate-1280-dark` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-gate-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-list-1280-dark` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-list-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-list-member-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run-1280-dark` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run-375-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run-member-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run-none-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run-pass-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run1k-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-run1k-375-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-suite-1280-dark` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-suite-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-suite-375-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `ev-suite-member-1280-light` | b | stub times relative to the stub clock, read at capture time: "25 min ago → 26 min ago", absolute "24 06:20:29", chart labels "36m 03s"; not masked | mask the eval relative / absolute times and chart time labels in MASK, re-run |
| `peek-delete-run-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `project-1280-dark` | a (RULED) | the S1 "Send traces with OpenTelemetry" section in its EMPTY state on support-bot, a Steward-only project (no OTLP data in the seed); also an unmasked "Revoked 2026-12-24 → 25" date | HELD for the owner: the contract draws S1 on every project page with an empty state (r-otlp-empty), which conflicts with "a Steward-only screen looks as in 0.6.0" |
| `project-1280-light` | a (RULED) | the S1 "Send traces with OpenTelemetry" section in its EMPTY state on support-bot, a Steward-only project (no OTLP data in the seed); also an unmasked "Revoked 2026-12-24 → 25" date | HELD for the owner: the contract draws S1 on every project page with an empty state (r-otlp-empty), which conflicts with "a Steward-only screen looks as in 0.6.0" |
| `project-375-light` | a (RULED) | the S1 "Send traces with OpenTelemetry" section in its EMPTY state on support-bot, a Steward-only project (no OTLP data in the seed); also an unmasked "Revoked 2026-12-24 → 25" date | HELD for the owner: the contract draws S1 on every project page with an empty state (r-otlp-empty), which conflicts with "a Steward-only screen looks as in 0.6.0" |
| `project-content-1280-dark` | a (RULED) | the S1 "Send traces with OpenTelemetry" section in its EMPTY state on support-bot, a Steward-only project (no OTLP data in the seed); also an unmasked "Revoked 2026-12-24 → 25" date | HELD for the owner: the contract draws S1 on every project page with an empty state (r-otlp-empty), which conflicts with "a Steward-only screen looks as in 0.6.0" |
| `project-content-1280-light` | a (RULED) | the S1 "Send traces with OpenTelemetry" section in its EMPTY state on support-bot, a Steward-only project (no OTLP data in the seed); also an unmasked "Revoked 2026-12-24 → 25" date | HELD for the owner: the contract draws S1 on every project page with an empty state (r-otlp-empty), which conflicts with "a Steward-only screen looks as in 0.6.0" |
| `run-peek-featured-1280-dark` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `run-peek-featured-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-1280-dark` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-375-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-b-hard-banner-1280-dark` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-b-hard-banner-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-b-soft-banner-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-ev-1280-dark` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-ev-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-ev-cap-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `runs-ev-on-1280-light` | b | masked Started / Version cells change width with the clock (the absolute start time's digits); unmasked text equal by vision (first pass) | fix the masked cells' width in the capture, re-run; then re-check unmasked text |
| `system-1280-dark` | b | live server numbers on the real seed: p95 ack "51 ms → 57 ms", the backup file name's date "20261224 → 20261225" | mask the p95 value and the job details' file name, re-run |
| `system-1280-light` | b | live server numbers on the real seed: p95 ack "51 ms → 57 ms", the backup file name's date "20261224 → 20261225" | mask the p95 value and the job details' file name, re-run |
| `system-b-410-1280-light` | b | live server numbers on the real seed: p95 ack "51 ms → 57 ms", the backup file name's date "20261224 → 20261225" | mask the p95 value and the job details' file name, re-run |
| `system-purge-running-1280-light` | b | only masked pixels moved (the purge line's masked time changed width) | freeze the masked time's width (as the audit capture does), re-run |
| `trace-1280-dark` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `trace-1280-light` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `trace-span-1280-dark` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |
| `trace-span-1280-light` | b, stale before 0.6.0 | stale baseline: the compact "+1" in the span tree turned grey in bf358f1 (7.3, released 0.5.0) after this baseline (c2ebc2b, 7.3) was minted; the screen already looks like this in 0.6.0 | re-mint after vision confirms "+1" colour + sidebar only |

No (c) found so far. Not re-minted yet: every action above is pending (the masks and the re-check), the project screens
wait for the owner.

## Rulings and the second pass (E3b-2)
- Owner ruling: the S1 section on every project page is drawn 9.4 content (variant A's setup path) → the five project
  screens are (a); re-mint after masking the "Revoked" date and a vision check (sidebar + the section only).
- Stale baselines stay in (b), recorded as "stale before 0.6.0".
- A clock mask for the noisy screens (leaf text that looks like a clock value → `data-clock`, masked; only on
  `ev-*`, `system*`, `ap-system-polls-full`, `project*`, `ag-agent-created`, `ag-create-*`) was tried: with it, the
  residual diff outside the sidebar AND outside every mask (either side, 3 px margin) is zero on 105 of 141 screens,
  incl. 20 of the 22 `ev-*`, `system-purge-running` and `ap-system-polls-full`. Not committed yet: it makes 12 of the
  old baselines fail (new mask blocks where the old shots show text), so it lands together with their re-mint.
- The runs family is stale before 0.6.0, not clock noise: the only unmasked text change is the agent name's cut
  ("escalation-rout…" → "escalation-ro…"), from `87e260f` (`.c-agent .trunc` 100 px, in console-v0.6.0), which came
  after these baselines (`9612a8c`). Applies to runs (3), runs-ev (4), runs-b-* (3), run-peek-featured (2),
  peek-delete-run, ag-runs-ver — to confirm per screen by vision before the re-mint.
- Residuals still to explain: `system` (both) / `system-b-410` (a masked block in the old key table where the new one
  has none, and the old unmasked "800 ms" skew now masked by the clock rule: the rule is too wide for `\d+ ms`), `ev-gate`
  (84 px, a 1 px line; vision finds no visible change).

## Third pass: group contact sheets and the re-mint (E3b-3)

Method: one sheet per group, old | new side by side, the change outside the sidebar and masks boxed red on new, the
sidebar change boxed blue; each group's expected difference confirmed in one vision pass, misfits pulled out and
zoomed. Capture at the clock-mask commit; clock mask narrowed first: `N ms` is no longer a clock pattern (key
health's "800 ms" skew is seed data), the System p95 tile is masked by its own selector.

| group | screens | expected difference | result |
|---|---|---|---|
| G1 sidebar only | 54 | sidebar gains items; same labels otherwise, same active item | 54 fit |
| G2 clock noise (b) | 27 (22 `ev-*`, 4 System, `ap-system-polls-full`) + `ev-gate-375-light` | only clock values newly masked | 26 fit on the sheet; `system-1280` light/dark pulled out (below); `ev-gate-375-light` (identical before the mask, red with it) zoomed: only new masks |
| G3a stale before 0.6.0, runs family (b) | 14 | agent name cut earlier (`87e260f`, 0.6.0) | 14 fit |
| G3b stale before 0.6.0, trace/content/agents (b) | 12 | "+1" orange → grey (`bf358f1`); agents "Last eval" column + masked just-now time | 12 fit |
| G4 project S1 (a, RULED) | 5 | the S1 "no span yet" section between "Connect an app" and "Settings", "Revoked" date masked | 3 fit on the sheet; `project-content` light/dark pulled out (below) |

Pulled out and settled:
- `system-1280` light/dark: the red box sits on the key-health table; zoomed, the rows and values are the same; the
  difference is the old capture's mask block over the last-used cells vs the new one (the clock mask now covers the
  "N min ago" cells as separate leaves). Fits G2.
- `project-content` light/dark: the capture scrolls to "Run content"; zoomed, every heading, value, rule and the code
  sample are identical: the section moved down by the inserted S1 block. Fits G4.

Sidebar labels, before → after, in two signatures (pixel signature cross-checked against the baseline's commit):
- 43 screens, baselines minted in phase 7 or earlier (`c2ebc2b`, `7bca2a2`, `2d86aed`, `c3bf64f`), before the Evals
  nav entry was turned on (`1060060`, 8.3, in console-v0.6.0): Approvals · Budgets · Agents · Admin · Projects & keys
  · Users · Audit log · System → Approvals · Budgets · Agents · **Evals** · Admin · Projects & keys · Users · Audit log
  · System · **Model prices**. "Evals" is stale before 0.6.0; "Model prices" is 9.4.
- 11 screens, baselines from phase 8 (`9612a8c`, `c862ed2`, `efa70e8`): … Agents · Evals · Admin · … · System →
  the same + **Model prices** only.
Upper items (Runs · Sessions · Errors · Usage · Control) and the active item are unchanged in all 54. (The first
sheet pass flagged the 43 as "does not fit" because its expectation named Model prices only; the extra Evals row is
the 0.6.0 nav, confirmed by commit ancestry.)

Re-mint counts: (a) 5 · (b) clock noise 28 (27 + `ev-gate-375-light`) · (b) stale before 0.6.0 26 · sidebar only 54
→ 113 darwin baselines. (c) 0. Not confirmed: none. G5 after the re-mint: 177 passed, 0 failed (exit 0, read from the output file).

## Linux half (from CI run 51723593298, PR #67 at `713a679`)

CI's `console-web` job failed on 10 released Linux G5 baselines (all other tests passed). Method as for darwin: one
contact sheet per group, old Linux baseline | CI actual (changed area boxed red) | CI diff, read by vision in one pass
against the group's expected difference; misfits would be pulled out and not re-minted.

| group | screens | expected difference | result |
|---|---|---|---|
| project (a) | `project-1280-light`, `project-1280-dark`, `project-375-light` | sidebar (Evals, Model prices; collapsed at 375) + the S1 "Send traces with OpenTelemetry" empty state after "Connect an app", later sections pushed down; "Revoked <date>" masked | 3 fit |
| ev (b, clock) | `ev-run-375-light`, `ev-case-375-light`, `ev-gate-1280-light`, `ev-gate-1280-dark` | clock-like text now masked; at 1280 the sidebar's Model prices | 4 fit |
| ag (b, stale before 0.6.0 + mask) | `ag-create-invalid-1280-light`, `ag-create-secret-1280-light`, `ag-agent-created-1280-light` | the agents table's "Last eval" column (Note narrower), the just-now time masked, sidebar Evals + Model prices; the create dialogs unchanged | 3 fit |

Not fitting: none. The CI actuals are the new Linux baselines for these 10.

**New 9.4 screens:** the tree had no Linux baseline for the 36 `rc-*` screens (G5 skips a missing baseline and attaches
its capture). The 36 captures were taken from the run's HTML report and read beside their darwin twins on three sheets
(12 each): same screen, state, theme, texts, numbers, rows and dialogs; only font rendering differs; no overlap, clipping
or blank render: 36 fit. `rc-budget-hard-1280-light` carries the D22 stop sentence (the run was at `713a679`). Added.

Linux baselines now: 177 (the same set as darwin).
