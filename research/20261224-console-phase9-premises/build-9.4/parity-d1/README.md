# D1 parity — S5 Model prices page and the X3 list (stage 9.4)

Same method as `../parity-c2/README.md`. Sketch `?v9=a&x9=unpriced#/admin/prices` (populated, member, `state=empty`);
the build at `/admin/prices` with the sketch's eight prices and two unpriced models stubbed, `updatedBy` as the server
stores it (the actor's label). 12 legs; measured on `main`.

| leg | overlaps built (sketch) | clipped | page overflow | min contrast built (sketch) | below AA | copy diff lines S/B |
|---|---|---|---|---|---|---|
| S5-prices-1600-light | 0 (0) | 0 | 0 | 5.17 (5.17) | 0 | 5/0 |
| S5-prices-1600-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 5/0 |
| S5-prices-1280-light | 0 (0) | 0 | 0 | 5.17 (5.17) | 0 | 5/0 |
| S5-prices-1280-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 5/0 |
| S5-prices-760-light | 0 (0) | 0 | 0 | 5.17 (5.17) | 0 | 5/0 |
| S5-prices-760-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 5/0 |
| S5-prices-375-light | 0 (0) | 0 | 0 | 5.17 (5.17) | 0 | 5/0 |
| S5-prices-375-dark | 0 (0) | 0 | 0 | 6.89 (6.89) | 0 | 5/0 |
| S5-member-1280-light | 0 (0) | 0 | 0 | 6.92 (6.92) | 0 | 5/0 |
| S5-empty-1280-light | 0 (0) | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |
| S5-member-375-light | 0 (0) | 0 | 0 | 6.92 (6.92) | 0 | 5/0 |
| S5-empty-375-light | 0 (0) | 0 | 0 | 5.17 (5.17) | 0 | 0/0 |

## Findings
- 0 overlaps, 0 clipped, 0 page overflow, 0 below AA on every leg; contrast equal to the sketch's.
- Copy identical except "Updated by" for imported rows: the sketch draws "Import (Ana Lima)"; the server stores the
  importing actor's label only, so the build shows "Ana Lima". A sketch-vs-API gap §21.11 did not list (Q, for the owner).
- Vision (`pair-S5-prices-1280-light.png`): header, note, table values, "—" cells, actions, count line and the unpriced
  list match. Two rendering differences: the sketch's "Import LiteLLM file" button has no icon (its icon set has no
  `upload`, so `C.icon('upload')` renders nothing — a sketch rendering defect of the "ingest :" kind; the build shows
  the upload icon), and the long mistral name truncates a few characters later in the build (both ellipsised, no clip).
- Not yet run: the dialog legs (add, edit, field errors, delete, import pick / preview / errors) — next chunk.
