# B2 parity — S1 and S2 (stage 9.4)

Sketch `variant-a.html?v9=a&theme=…&role=…&state=…#/admin/projects/support-bot` (file://) vs the built app served by the
Console (logins off, jobs off, a `b94_` database) with the section's reads stubbed to the sketch's sample data
(`parity-b2.mjs`; one Chromium, 2 pages). Per leg, measured in the page on the compared element: overlapping text boxes of
different elements, clipped boxes (overflow hidden without ellipsis + title; `.sr` excluded), page horizontal overflow,
minimum text contrast (WCAG ratio; sketch in brackets) and texts below 4.5:1 (3:1 large), copy lines only in the sketch /
only in the build (URLs and relative times normalised). 56 legs: S1 receiving and S2 keys table, serve-key dialog,
serve-key secret at 1600/1280/760/375 × light/dark; every other S1 state, member, deleting and the 3-scope dialog at 1280
and 375 light.

| leg | overlaps | clipped | page overflow | min contrast built (sketch) | below AA | copy diff lines S/B |
|---|---|---|---|---|---|---|
| S1-receiving-1600-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 5/2 |
| S2-keys-1600-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 12/6 |
| S2-key-serve-1600-light | 0 | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |
| S2-serve-secret-1600-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S1-receiving-1600-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 5/2 |
| S2-keys-1600-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 12/6 |
| S2-key-serve-1600-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S2-serve-secret-1600-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S1-receiving-1280-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 5/2 |
| S2-keys-1280-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 12/6 |
| S2-key-serve-1280-light | 0 | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |
| S2-serve-secret-1280-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S1-receiving-1280-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 5/2 |
| S2-keys-1280-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 12/6 |
| S2-key-serve-1280-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S2-serve-secret-1280-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S1-receiving-760-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 5/2 |
| S2-keys-760-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 12/6 |
| S2-key-serve-760-light | 0 | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |
| S2-serve-secret-760-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S1-receiving-760-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 5/2 |
| S2-keys-760-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 12/6 |
| S2-key-serve-760-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S2-serve-secret-760-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S1-receiving-375-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 5/2 |
| S2-keys-375-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 12/6 |
| S2-key-serve-375-light | 0 | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |
| S2-serve-secret-375-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 0/0 |
| S1-receiving-375-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 5/2 |
| S2-keys-375-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 12/6 |
| S2-key-serve-375-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S2-serve-secret-375-dark | 0 | 0 | 0 | 6.89 (6.89) | 0 | 0/0 |
| S1-r-otlp-empty-1280-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 4/1 |
| S1-r-otlp-content-off-1280-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 5/2 |
| S1-r-otlp-steward-1280-light | 0 | 0 | 0 | 5.57 (5.57) | 0 | 5/2 |
| S1-r-otlp-cap-1280-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 5/2 |
| S1-r-otlp-install-1280-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 4/1 |
| S1-r-otlp-off-1280-light | 0 | 0 | 0 | 5.57 (5.57) | 0 | 0/0 |
| S1-r-otlp-hardhit-1280-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 5/2 |
| S1-r-otlp-loading-1280-light | 0 | 0 | 0 | 7.58 (7.58) | 0 | 0/0 |
| S1-r-otlp-error-1280-light | 0 | 0 | 0 | 6.47 (6.47) | 0 | 0/0 |
| S1-member-1280-light | 0 | 0 | 0 | 7.58 (7.58) | 0 | 4/2 |
| S1-deleting-1280-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 0/0 |
| S2-key-new-1280-light | 0 | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |
| S1-r-otlp-empty-375-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 4/1 |
| S1-r-otlp-content-off-375-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 5/2 |
| S1-r-otlp-steward-375-light | 0 | 0 | 0 | 5.57 (5.57) | 0 | 5/2 |
| S1-r-otlp-cap-375-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 5/2 |
| S1-r-otlp-install-375-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 4/1 |
| S1-r-otlp-off-375-light | 0 | 0 | 0 | 5.57 (5.57) | 0 | 0/0 |
| S1-r-otlp-hardhit-375-light | 0 | 0 | 0 | 4.84 (4.84) | 0 | 5/2 |
| S1-r-otlp-loading-375-light | 0 | 0 | 0 | 7.58 (7.58) | 0 | 0/0 |
| S1-r-otlp-error-375-light | 0 | 0 | 0 | 6.47 (6.47) | 0 | 0/0 |
| S1-member-375-light | 0 | 0 | 0 | 7.58 (7.58) | 0 | 4/2 |
| S1-deleting-375-light | 0 | 0 | 0 | 6.7 (6.7) | 0 | 0/0 |
| S2-key-new-375-light | 0 | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |

## Copy diffs (all legs)
- S1 reasons: "12 invalid ids · 6 project mismatch" → "12 invalid · 6 project mismatch" (owner ruling).
- S1 Key row: the sketch's `dd` is a flex row, so its text pieces are separate flex items with a gap ("ingest : Create
  key", a space before the colon); the build renders one run ("ingest: Create key"). Same words; recorded as a sketch
  rendering artefact (D14). Owner ruling: keep the build's "ingest: Create key" — a sketch rendering defect of the
  same kind the sketch round already fixed ("ingest ."), not wording.
- S2 keys table: the Created by cell splits into two lines differently in innerText only (vision: both draw name over
  "· {rel}"); no word differs.
- Every other leg: 0 copy differences (callouts incl. hard limit with "kb-answerer", off, loading, error, deleting, both
  key dialogs, the serve secret dialog).

## Vision checks (pairs in this folder)
- S1 receiving 1280 light: same structure, wording, colours, link and copy-icon placement; built KPI row 3 px taller
  (released `.kpi-label` line-height 20 px vs the sketch's 17.1 px — the phase-3 card, shared with Usage, not a 9.4 change).
- S2 keys 1280 light: same rows, order, pills, serve rows ("last checked 2 min ago", revoked "—", no Revoke). Column widths
  differ: the released 1280 fit (`td.c-health` max 150 px, commit 87e260f) keeps the table inside its wrap; the sketch's
  table is 1,020 px in a 1,014 px wrap (overflows 6 px). Contract §21.3: "column widths at 1280 stay as before phase 9".
- S1 deleting 375 light: identical (breadcrumb, title, empty state, text, button); "18 min" vs "20 min" is the stub clock.
