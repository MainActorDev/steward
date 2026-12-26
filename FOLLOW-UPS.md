# Follow-ups

Known gaps that were found during a phase, judged not to block its release, and left for later. Each entry says where
it came from, what is wrong, and a proposed fix. Remove an entry in the PR that fixes it.

## Steward Console

### Runs list overflows at 1280 px (found in steward serve S0)

- **Where:** `/p/:projectId/runs` at 1280 px, measured in sketch A (the spec the released build follows 1:1; the
  build itself was not measured).
- **What:** the runs table is already 185 px wider than its wrap at 1280 before serve (Run and Session sit past the
  edge and scroll sideways); the S0 pick's "Caller" column adds 144 px (329 px over), which also pushes Tokens and
  Calls past the edge (Cost still ends inside, at 1252 of 1264 px). Measured as the `table-wrap`'s scrollWidth −
  clientWidth (`sketches/console/tools/shoot-serve.mjs` reports it).
- **Proposed fix (S5):** when S5 adds the Caller column, give the table a width budget at 1280: narrow the Status
  column (212 px today) and the Agent column (244 px) with the full value in `title`, so every column up to Calls is in
  view; check 1280 and 1600 with the same measurement before and after.
