# Review replays — phase 8 plan r2

Reviewer copies of the author's probes (database prefix `p8_` → `rv8_`, repo path one level deeper; the author's role
`p8_owner` reused), plus three new probes. Outputs under `out/` per Node version (`v24.24` image, `v24.12` SDK).

- `p1-evals-sql.mjs` (r1 and, with `DRAFT=draft-0009-r2.sql`, r2), `p10-verdict.mjs`, `p4`, `p5`, `p6`, `p9`: both Node versions.
- `p2-scale.mjs`: once, Node 24.24, `SIZE=small` (reduced scale: 1.46 M case rows a year). `p7` and `p7b` then ran on
  that database (`DB=rv8_p2_small_…`); p7 variant C is void at this scale (p2's own delete had removed project p7).
- `p8-run-stored.mjs`: reads only, `REUSE=` the author's 3 M-span database, both Node versions.
- `p3-released-050.mjs`: a running Console 0.5.0 from source, Node 24.24.
- `rv-p11-rollback-050.mjs` (new): 0.5.0's delete preview with the r2 tables present; r2 recorded → `DB_NEWER_THAN_CODE`;
  a down step (drop the 0009 objects + `schema_migrations` row 9) → 0.5.0 starts with earlier data kept.
- `rv-p12-baseline-pollution.mjs` (new): p10's prototype verdict with PR runs posting on prod's version.
- `out/rv-count-preview.p2full.txt` (new): the released preview's `count(*)` timed read-only with psql on the author's
  full p2 database.

Env: `STEWARD_TEST_PG` (maintenance URL), `PGLOG` (cluster log, p1 only). `*.mjs` that load TypeScript run with
`--import tsx` (p6, p9).

## r3 diff check
- `p10r3-verdict.mjs` (both Node), `p11-down-050.mjs` (24.24, a running 0.5.0): the author's r3 probes, `p8_` → `rv8_`.
- `p13-purge-scale.mjs`: copied for reference, not re-run (it rewrites the author's full p2 database in place).
- `rv-p12r3-baseline.mjs` (new, both Node): rv-p12's broken PRs against r3's rule, plus a GitHub `pull_request_target` PR.
- `rv-p13pad-purge-batch.mjs` (new, 24.24): one purge batch over full runs (1,000 cases, a detail on every case).
- `rv-p14-eval-filter.mjs` (new, 24.24, `DAYS=10`, reduced): the default "eval hidden" filter on the released runs index.
