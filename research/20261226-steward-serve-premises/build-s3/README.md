# build-s3 — deliberate-break evidence of the S3 build

Copied from the builder's scratch (pruned after a day idle) so the evidence behind the plan's "Implementation record —
S3" stays in the repository.

- `mutations/mutations-*.json`: each break as `{ file, from, to, name, tests }`; `from` occurs exactly once in `file`.
- `breaks/breaks-*.jsonl`: one line per run: `i`, `name`, `red` (the covering tests failed), `tests` / `files` (vitest's
  summary), `rc`, `restored` (the file's sha256 matched after the restore). A file re-run after a test fix appends
  lines or has its own `…b.jsonl`, so a name can appear twice (survived, then red).
- `run-breaks.py <mutations.json> <worktree> [start] [end]`: the runner (applies one mutation, runs its tests under a
  timeout, restores in `finally`, checks the hash).
- `ledger.py`: totals over `breaks/`.
- `DECISIONS.md`: the build's decisions and rulings, trimmed from the stage log.
- `PR-BODY.md`: the pull request description.

Totals: 175 runs, 160 red, every restore hash OK. The build itself had 107 runs, 100 red at once; the plan's record
says how each of the other 7 was closed. The review fixes (`*-rv3-*`) had 62 breaks in 71 runs: 54 red at once, and 6
red after their test was extended. The last 2 are explained in the plan's record: one equivalent, removed as dead code,
and one race guard no test can reach. The diff check's fixes (`*-rv4-*`: M7, L5 verified on the wire, the items
cap) added 10 runs, all red, for 185 runs and 170 red in total. L7's breaks are in `build-s2`, because the fix is S2
code.
The Python validation's breaks (a fixture with `reason: 'max_hold'`, usage without `cache_write_tokens`, a bogus
status) were run by hand against `contracts/run-api/v1/openai/validate_fixtures.py`: each exits 1, files restored by
sha256.
