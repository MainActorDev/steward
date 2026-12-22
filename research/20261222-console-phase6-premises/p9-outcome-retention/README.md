# p9 — too-late outcome (join vs report call) and args retention (review V4b, V2)

Applies the real migrations 0001–0006 to a fresh `p6_join_*` database, adds the draft `approvals` table, seeds 400,000
spans and 8,000 decided approvals, then measures (a) a history page that joins the tool span vs one that reads an
`outcome` column, and the one-row `UPDATE` a report call costs; (b) how many history rows lose their tool span after a
7-day span retention; (c) the retention rule min(30, content days) / 30 when content is off on three projects.
Run from the repo root: `timeout 180 <node>/node --import tsx research/20261222-console-phase6-premises/p9-outcome-retention/probe.mts`
with `PG_URL` = the scratch cluster's maintenance URL. Outputs: `../out/p9-outcome-retention.v24.24.txt`, `.v24.12.txt`.
