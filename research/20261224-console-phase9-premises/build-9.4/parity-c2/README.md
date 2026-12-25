# C2 parity — S3 runs list and S4 trace page (stage 9.4)

Same method as `../parity-b2/README.md`, with two measurement fixes found on this run (both sides): text inside `.sr`
elements is removed before measuring, and text boxes are clipped to their overflow-hidden ancestor (an ellipsised agent
name counted as overlapping before); pairs in different fixed layers (the span drawer over the page) are not compared.
Stubs come from the sketch page itself (`SKB.filteredRuns()`, `SKB.runById('4bf92f3577b34da6')`, `SK.spans`), times moved
by the sketch→real clock offset. S3 copy is compared on the OTLP rows only (`tr:has(.rc-tag)` / `tr:has([data-otlp-tag])`).
32 legs: runs list, trace root and unpriced span at 1600/1280/760/375 × light/dark; exception span, nested too deep,
5,000-span cap and member at 1280 and 375 light.

| leg | overlaps built (sketch) | clipped | page overflow | min contrast built (sketch) | below AA | copy diff lines S/B |
|---|---|---|---|---|---|---|
| S3-runs-1600-light | 0 (0) | 0 | 0 | 5.02 (5.02) | 0 | 1/1 |
| S4-root-1600-light | 0 (0) | 0 | 0 | 5.02 (4.61) | 0 | 4/5 |
| S4-unpriced-1600-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 4/6 |
| S3-runs-1600-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 1/1 |
| S4-root-1600-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 4/5 |
| S4-unpriced-1600-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 4/6 |
| S3-runs-1280-light | 0 (0) | 0 | 0 | 5.02 (5.02) | 0 | 1/1 |
| S4-root-1280-light | 0 (0) | 0 | 0 | 5.02 (4.61) | 0 | 4/5 |
| S4-unpriced-1280-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 4/6 |
| S3-runs-1280-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 1/1 |
| S4-root-1280-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 4/5 |
| S4-unpriced-1280-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 4/6 |
| S3-runs-760-light | 0 (0) | 0 | 0 | 5.02 (5.02) | 0 | 1/1 |
| S4-root-760-light | 1 (1) | 0 | 0 | 5.02 (4.61) | 0 | 4/5 |
| S4-unpriced-760-light | 1 (1) | 0 | 0 | 4.84 (4.84) | 0 | 4/6 |
| S3-runs-760-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 1/1 |
| S4-root-760-dark | 1 (1) | 0 | 0 | 6.89 (6.89) | 0 | 4/5 |
| S4-unpriced-760-dark | 1 (1) | 0 | 0 | 6.89 (6.89) | 0 | 4/6 |
| S3-runs-375-light | 0 (0) | 0 | 0 | 5.02 (5.02) | 0 | 1/1 |
| S4-root-375-light | 0 (0) | 0 | 0 | 5.02 (4.61) | 0 | 4/5 |
| S4-unpriced-375-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 4/6 |
| S3-runs-375-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 1/1 |
| S4-root-375-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 4/5 |
| S4-unpriced-375-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 4/6 |
| S4-exception-1280-light | 0 (0) | 0 | 0 | 5.02 (5.02) | 0 | 4/5 |
| S4-deep-1280-light | 0 (0) | 0 | 0 | 5.02 (4.61) | 0 | 4/5 |
| S4-cap-1280-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 4/4 |
| S4-member-1280-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 4/6 |
| S4-exception-375-light | 0 (0) | 0 | 0 | 5.02 (5.02) | 0 | 4/5 |
| S4-deep-375-light | 0 (0) | 0 | 0 | 5.02 (4.61) | 0 | 4/5 |
| S4-cap-375-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 4/4 |
| S4-member-375-light | 0 (0) | 0 | 0 | 4.84 (4.84) | 0 | 4/6 |

## Findings
- 0 clipped, 0 page overflow, 0 texts below AA on every built leg; min contrast ≥ the sketch's on every leg.
- The one overlap at 760 px (“4.63 s × 6.18 s”) is on both sides: the released waterfall axis labels (phase 3), not 9.4.
- Copy matches §21.4/§21.5 on every OTLP element: the OTLP tag and service name, "—" with "cost unknown: no price for
  llama-3.3-70b-instruct", the note, Source / Spans, the cap title "This trace has 7,412 spans; the first 5,000 are
  shown.", the exception callout, the unpriced callout and admin link, the drawn fields, Attributes, both dropped lines
  ("4 attributes dropped (not on the allow-list) · 1 attribute dropped: nested too deep (over 32 levels)" in r-deep).
- Remaining copy diffs, none from 9.4 code:
  - trace id: the sketch header shows the featured Steward run's trace id (`aa1c05…df7fd0`), not the OTLP run's
    (`a3ce92…b34da6`) — sketch sample-data error; the build shows the run's own;
  - start time: the clock offset;
  - cost line breaks: the released header CostCell and the compact "+1" in the tree and runs table (phase-3 D33); the
    sketch draws "+1 unpriced" in the runs table — the released compact form stays;
  - drawer head and Details | Content tabs: the sketch's OTLP span-detail override returns only the body (no title,
    close button or tabs); the build keeps the released drawer head and tabs (D19, for the owner);
  - page title: the sketch's h1 is empty for an OTLP run (it reads the agent id, null for OTLP); the build shows the
    released fallback, the run's name "POST /v1/answer" (D20, for the owner).

## Vision pairs
- `pair-S3-runs-1280-light.png`: the three kb-answerer rows match (name, outlined OTLP tag, no truncation; costs
  "$0.0016 +1", "—", "$0.0031"); long agent names end in an ellipsis, no overlap.
- `pair-S4-unpriced-1280-light.png`: the note fully visible left of the drawer on both; stats, tree rows, icons, labels,
  durations and tokens match; the drawer's callout, link, fields and attributes match; differences = the drawer head/tabs
  and the page title above.
