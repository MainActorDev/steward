# C2 parity — S8 errors and S9 budget card (stage 9.4)

Same method and measurement fixes as `../parity-c2/README.md`. S8 stubs: the sketch's OTLP group plus its released
groups (`SK.errors`), times moved by the clock offset. S9 stubs: the served budget answer with the sketch's numbers
(soft $40, hard $60; mixed: Steward $41.28 + OTLP $27.40; hard: Steward $60.12; OTLP only: $52.10). Measured on the table
(S8) and on the card (`.bu-meter` / `[data-budget-split]`, S9). 24 legs.

| leg | overlaps built (sketch) | clipped | page overflow | min contrast built (sketch) | below AA | copy diff lines S/B |
|---|---|---|---|---|---|---|
| S8-errors-1600-light | 0 (0) | 0 | 0 | 6.7 (6.7) | 0 | 2/2 |
| S9-mixed-1600-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S8-errors-1600-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 2/2 |
| S9-mixed-1600-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S8-errors-1280-light | 0 (0) | 0 | 0 | 6.7 (6.7) | 0 | 2/2 |
| S9-mixed-1280-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S8-errors-1280-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 2/2 |
| S9-mixed-1280-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S8-errors-760-light | 0 (0) | 0 | 0 | 6.7 (6.7) | 0 | 2/2 |
| S9-mixed-760-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S8-errors-760-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 2/2 |
| S9-mixed-760-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S8-errors-375-light | 0 (0) | 0 | 0 | 6.7 (6.7) | 0 | 2/2 |
| S9-mixed-375-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S8-errors-375-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 2/2 |
| S9-mixed-375-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S9-hard-1600-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 0/0 |
| S9-otlp-1600-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S9-hard-1280-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 0/0 |
| S9-otlp-1280-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S9-hard-760-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 0/0 |
| S9-otlp-760-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S9-hard-375-light | 0 (0) | 0 | 0 | 5.91 (5.91) | 0 | 0/0 |
| S9-otlp-375-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |

## Findings
- 0 overlaps, 0 clipped, 0 page overflow, 0 texts below AA on every leg; contrast equal to the sketch's on every leg.
- S9: copy identical to the sketch in all three states at all widths (0/0 diff lines). Vision: fill lengths (89 % / 54 %),
  marker positions (52 % / 78 %), marker widths (2 px soft, 4 px hard) and heights match; at 375 px the rows and the
  "Hard limit: no effect" note wrap the same.
- S8: the OTLP row matches word for word (TimeoutError · "error.type sent by an OpenTelemetry app" · grey span icon ·
  GET kb-search.internal/query · 7 · 6 · Newest run → `?span=c1d2e3f4a5b60718`). The two remaining diffs are released
  rows, not 9.4: the ABANDONED meaning (released 3.x wording "no end received within 24 h of the run's first event") and
  "(derived)" spacing in the text dump (a layout gap, same rendering).

## Vision pairs
`pair-S9-mixed-1280-light.png`, `pair-S9-otlp-375-light.png`, `pair-S8-errors-1280-dark.png`: no visible difference in
the 9.4 parts.
