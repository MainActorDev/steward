# build-s2 — deliberate-break evidence of the S2 build

Copied from the builder's scratch (pruned after a day idle) so the evidence behind the plan's "Implementation record —
S2" stays in the repository.

- `mutations/mutations-*.json`: each break as `{ file, from, to, name, tests }`; `from` occurs exactly once in `file`.
- `breaks/breaks-*.jsonl`: one line per run: `i`, `name`, `red` (the covering tests failed), `tests` / `files` (vitest's
  summary), `rc`, `restored` (the file's sha256 matched after the restore). A file re-run after a test fix appends
  lines, so a name can appear twice (survived, then red).
- `run-breaks.py <mutations.json> <worktree> [start] [end]`: the runner (applies one mutation, runs its tests under
  `timeout 60`, restores in `finally`, checks the hash).
- `ledger.py`: totals over `breaks/`.
- `DECISIONS.md`: the build's decisions and deviations, trimmed from the stage log.
- `PR-BODY.md`: the pull request description.

Totals: 194 runs, 181 red at once, every restore hash OK; the plan's record says how each of the other 13 was closed.
That line counts the build; with the review fixes, `ledger.py` totals 245 runs and 229 red before the S3 diff check.
That check's SQLite busy fix (`*-sqlite-busy*`) added 6 breaks in 8 runs: 4 red, 2 equivalent, explained in the plan's
record. The total is now 253 runs, 233 red.
