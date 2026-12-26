# Stage S0 (steward serve) compare sheets

Left: variant A ("inline"). Right: variant B ("key panel"). Drawn in sketch A (`sketches/console/src/serve.js`,
`serve.css`) behind `?v10=a|b`; extras behind `?x10=spark,copylink,usagecol` (off by default). Made by
`sketches/console/tools/shoot-serve.mjs` + `compare-serve.mjs`. Page states are full-page captures at 1280 × 800
unless the name says otherwise; keys-table states are scrolled to the table; dialog states are viewport captures.

| Sheet | State |
|---|---|
| runs.png | Runs: Caller column + caller filter ("Any caller" + the project's serve keys) |
| runs-filtered.png | Runs filtered to `serve (production)` (a native select can't be shot open; the filtered list is the state) |
| run.png | Run page header (featured run, caller `serve (production)`): A as a stat, B as a line under the title |
| keys.png | Project keys (admin): Spend this month, limits summary, Over soft limit, Hard limit reached, revoked serve key |
| keys-member.png | Same as a member: no Edit limits, no Revoke |
| keys-dark.png | Project keys, dark |
| keys-375.png | Project keys at 375 px |
| dlg-sv-edit-empty.png | Edit limits for a key with no limits yet (`serve (staging)`) |
| dlg-sv-edit.png | Edit limits for `serve (production)` |
| dlg-sv-edit-err.png | Validation errors: soft above hard, negative, not a whole number (`400 VALIDATION`) |
| dlg-sv-edit-err-375.png / -dark.png | The same at 375 px and dark |
| dlg-sv-edit-race.png | The key was revoked while the dialog was open (`409 KEY_REVOKED`): fields disabled, Close only |
| panel-soft.png, panel-hard.png, panel-revoked.png, panel-hard-375.png | B only: the key panel (over soft, at hard, revoked as member, 375 px) |
| keys-x.png | Extras E1 + E2 on: spend sparkline, "Copy runs link" |
| runs-x.png | Extra E3 on: Usage page "By caller" table |

Checks (from `shoot-serve.mjs`'s report and a vision pass of every sheet):

- **Earlier phases unchanged:** runs, project keys and run page with no `?v10` (with and without `?v9=a`) are
  pixel-identical to the pre-phase build (6 pairs, 0 differing pixels).
- **Keys table at 1280:** A 1,020 px and B 1,015 px in a 1,014 px wrap; the released table is already 1,020 px
  (6 px over), so neither variant pushes the action column out. To make room, the Ingest health column truncates
  with the full text as its title (B 150 px, A 110 px).
- **Runs table at 1280:** it already overflows by 185 px before this phase (Run and Session scroll); the Caller
  column adds 144 px. Same in both variants. Proposed FOLLOW-UPS entry for the UI stage.
- **Dialogs:** the footer is inside the viewport before and after scrolling to the end, at 1280 and 375, in every state.
- **Rows:** no two cells' visible text overlaps in one row (keys and runs tables).
- **Money:** spend through `C.usd` ($16.42, $5.02, $1.36, $3.18). The A row summary follows the plan's string
  ("$20 / month · 60 runs/min · 4 at once", whole dollars); the B panel uses two decimals, as phase 5's limits do.
