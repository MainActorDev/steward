# D parity — S6 System sections and S7 audit rows (stage 9.4)

Same method as `../parity-c2/README.md`, plus: text inside a closed `<details>` (outside its summary) is not measured
(both sides; the audit's JSON blocks counted as hundreds of overlaps before). Stubs: the served `/api/system` with the
sketch's numbers in `otlp` (its three projects, caps, the 12 / 41 last pass) and `projectPurge` per state (`r-purge`,
`r-purge-err` with the sketch's `DB_BUSY`, none); `/api/audit` = the sketch's four 9.4 entries + its released entries
(times moved). S6 measured on the two sections; S7 on the audit table, copy compared on the 9.4 rows (price actions and
the serve key). 30 legs.

| leg | overlaps built (sketch) | clipped built (sketch) | page overflow | min contrast built (sketch) | below AA | copy diff lines S/B |
|---|---|---|---|---|---|---|
| S6-otlp-1600-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/1 |
| S6-purge-1600-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/0 |
| S7-audit-1600-light | 0 (0) | 4 (5) | 0 | 6.92 (6.92) | 0 | 0/0 |
| S6-otlp-1600-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/1 |
| S6-purge-1600-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S7-audit-1600-dark | 0 (0) | 4 (5) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S6-otlp-1280-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/1 |
| S6-purge-1280-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/0 |
| S7-audit-1280-light | 0 (0) | 6 (9) | 0 | 6.92 (6.92) | 0 | 0/0 |
| S6-otlp-1280-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/1 |
| S6-purge-1280-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S7-audit-1280-dark | 0 (0) | 6 (9) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S6-otlp-760-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/1 |
| S6-purge-760-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/0 |
| S7-audit-760-light | 0 (0) | 6 (9) | 0 | 6.92 (6.92) | 0 | 0/0 |
| S6-otlp-760-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/1 |
| S6-purge-760-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S7-audit-760-dark | 0 (0) | 6 (9) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S6-otlp-375-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/1 |
| S6-purge-375-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/0 |
| S7-audit-375-light | 0 (0) | 6 (9) | 0 | 6.92 (6.92) | 0 | 0/0 |
| S6-otlp-375-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/1 |
| S6-purge-375-dark | 0 (0) | 0 (0) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S7-audit-375-dark | 0 (0) | 6 (9) | 0 | 6.89 (6.89) | 0 | 0/0 |
| S6-jobsoff-1280-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/1 |
| S6-purge-run-1280-light | 0 (0) | 0 (0) | 0 | 5.57 (5.57) | 0 | 0/0 |
| S6-purge-none-1280-light | 0 (0) | 0 (0) | 0 | 7.58 (7.58) | 0 | 0/0 |
| S6-jobsoff-375-light | 0 (0) | 0 (0) | 0 | 4.84 (4.84) | 0 | 0/1 |
| S6-purge-run-375-light | 0 (0) | 0 (0) | 0 | 5.57 (5.57) | 0 | 0/0 |
| S6-purge-none-375-light | 0 (0) | 0 (0) | 0 | 7.58 (7.58) | 0 | 0/0 |

## Findings
- S6: 0 overlaps, 0 clipped, 0 page overflow, 0 below AA, contrast equal, on every leg. Copy identical; the one extra
  built line is the decode line ("Decoding: 2 workers, 256 MB each · …"), set by the contract but not drawn (§21.11
  gap 11). The serve key rows are not compared: the sketch draws them only with X5 (declined); unit-tested instead.
- S7: 0 overlaps, 0 below AA; copy of the four 9.4 rows identical (incl. the target "model gpt-4o", "model_prices").
  "Clipped" = the Details summaries cut with an ellipsis (the released audit design: the full JSON opens below), on
  both sides (built 4–6, sketch 5–9).

## Vision pair
`pair-S6-otlp-1280-light.png` (top sketch, bottom build): heading, the five KPIs, the three project rows with both
pills, Cost waiting and the root sweep line match word for word; the decode line sits between the KPIs and the table on
its own line (+19 px, no overlap). Open: the table's columns sit a little further right in the build (a wider Project
column) — to measure and align in chunk E.

## Ruling: numeric column headers stay 12 px
The sketch's `.tbl .num` rule also sets the numeric font size (14 px) on numeric HEADERS, a stylesheet side effect;
every phase since 3 was built from the same stylesheet with 12 px headers and accepted. Owner ruling: keep 12 px headers
everywhere; the S6 table's 4–14 px narrower numeric columns are this, not a 9.4 difference.
