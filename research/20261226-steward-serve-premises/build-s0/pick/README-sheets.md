# Stage S0 (steward serve) — spec sheets for the owner's pick

**Owner pick (2026-12-26):** A's project keys page + B's run header + extra E3 "By caller" on Usage. Drawn by
`sketches/console/variant-a.html?v10=a`; made by `tools/shoot-serve.mjs <dir> pick` + `tools/pick-sheets-serve.mjs`.
Page states are full-page captures at 1280 × 800 unless the name says otherwise; keys states are scrolled to the
table; dialog states are viewport captures (the `-end` ones scrolled to the dialog's end).

| Sheet | State |
|---|---|
| runs.png | Runs: Caller column + caller filter |
| runs-filtered.png | Runs filtered to `serve (production)` (running and finished rows) |
| run.png | Run header: "Caller: serve (production)" under the title, stats on one row |
| run-nocaller.png | Run header of a run without a serve key: "Caller: none (the app ran it itself)" |
| usage.png | Usage: "By caller" under "By agent" (rows add up to the Cost KPI $40.39) |
| keys.png | Project keys (admin): spend, limits summary, Over soft limit, Hard limit reached + sentence, revoked serve key |
| keys-member.png | Project keys as a member: no Edit limits, no Revoke, no Create key |
| keys-dark.png | Project keys, dark |
| keys-375.png | Project keys at 375 px (the table scrolls sideways, as released) |
| dlg-sv-edit-empty.png | Edit limits for a key with no limits yet |
| dlg-sv-edit.png | Edit limits for `serve (production)` |
| dlg-sv-edit-err.png, -375.png, -375-end.png, -dark.png | Validation errors (`400 VALIDATION`) |
| dlg-sv-edit-race.png, -375.png, -375-end.png | Key revoked meanwhile (`409 KEY_REVOKED`): fields disabled, Close only |
| dlg-sv-edit-busy.png | Saving: fields read-only, "Saving…" |

Checks: no `?v10` → runs, project keys, run page identical to the pre-round build (6 pairs incl. `?v9=a`, 0 px);
dialog footers in view before and after scrolling to the end at 1280 and 375; keys table within its wrap at 1280;
vision pass of every sheet (see the README round section for what it found and fixed).
