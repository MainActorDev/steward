# steward serve S5: the serve caller screens (Console 0.9.0 web)

Plan `plans/20261225T235403Z-steward-serve-plan.md` §12e; screen contract §22 (`sketches/console/screen-contract.md`);
the owner's S0 pick (A's project keys page, B's run header "Caller: …" line, E3 "By caller" on Usage; the Runs caller
filter and the Edit limits dialog as drawn; E1 sparkline and E2 copy-link not built). Every element is fed by the S4
answers through the server's response schemas. Implementation record: the plan's "Implementation record — S5";
evidence: `research/20261226-steward-serve-premises/build-s5/`.

## What it adds

- **Project keys:** a serve key's limits under its label ("$20 / month", "60 runs/min · 4 at once", "(alert only)",
  "No limits"); its state in the Status cell ("Over soft limit"; "Hard limit reached" + "runs refused until 1 Jan 2027")
  with "Spend this month: $16.42" as the cell's last line; health truncated with its title; a line under the table;
  **Edit limits** above Revoke for admins (disabled on a revoked key). Members read, change nothing.
- **Edit limits** dialog: soft/hard monthly limits and rates; the server's `400 VALIDATION` `fields` under each field;
  `409 KEY_REVOKED` (revoked meanwhile: fields locked, Close only, the table refreshes); read-only while saving.
- **Runs:** the caller as a small line under the agent, cut in the middle when long; a **Caller** filter (`?serveKey=`,
  running runs included).
- **Run page:** "Caller: **{label}**" or "Caller: none (the app ran it itself)" under the title.
- **Usage → By caller:** runs and cost per serve key, then "No caller".
- **Audit log:** "Changed a key's limits" with the changed fields from → to.

## Owner rulings and deviations

- **STACK (D33 extended):** no Caller or Spend column. The caller is a second line in the Agent cell (none without one),
  the spend the Status cell's last line; the hard-limit sentence wraps before its date; the serve actions use a 4 px
  side padding. Both tables fit their 1280 wrap with the 60 px Linux margin (runs 938, runs with callers 946, project
  892, keys with serve rows 951); `e2e/fit.spec.ts` covers the four.
- Keys-table changes apply to every project (supersedes phase 9's 150 px health wrap), except the note under the table,
  which shows only when a serve key row is there (owner, after the CI captures); undrawn validation rules in the
  drawn wording; whole dollars without cents in the limits summary, the shared formatter elsewhere; a space between the
  hard pill and its sentence; the sketch's curly apostrophe; no PATCH answer type.
- Page URL `?serveKey=` (the contract's name; the sketch hash uses `?caller=`); "By caller" rows in the server's order
  (cost, then runs); a failed "By caller" read shows the standard problem block in its section; "By caller" with only
  "No caller" on projects without serve keys (§22.5 as written).

## Bugs found outside the brief (each test-first, with a break)

- Server: `GET …/runs?serveKey=` left "Running now" and its count unfiltered (`814841b6`).
- Web: the Audit page had no words for S4's `key_limits_updated` row (`d6a5d1fb`).
- Web, phase 7 (released): the unfiltered runs list with a "Fallback config" row overflowed its 1280 wrap (~997 px);
  the label now wraps to two lines and the agent truncates at 90 px (`ee7c6d65`).

## G5 baselines deleted (Linux, 43) — CI's first run attaches fresh captures for review

Measured, not guessed: every released G5 screen was captured with `origin/main`'s web and with this branch's (same
server and seed) and compared pixel by pixel; these differ by more than 0.05% (untouched screens ≤ 0.003%; System
0.013% = the live stream count). The 12 new `sv-*` G5 screens have no baselines yet either. The darwin baselines of the
same 43 screens are now stale (local-only; not re-minted, per the Linux-only rule).

- `ag-runs-ver-1280-light.png` (14.503%)
- `ap-trace-waiting-1280-light.png` (20.243%)
- `bu-trace-stopped-1280-dark.png` (11.275%)
- `bu-trace-stopped-1280-light.png` (10.895%)
- `bu-trace-stopped-375-light.png` (3.075%)
- `bu-trace-stopped-old-1280-light.png` (10.896%)
- `content-model-1280-dark.png` (11.323%)
- `content-model-1280-light.png` (11.329%)
- `content-model-375-light.png` (3.074%)
- `content-tool-1280-dark.png` (11.169%)
- `content-tool-1280-light.png` (11.183%)
- `peek-delete-run-1280-light.png` (1.034%)
- `project-1280-dark.png` (15.559%)
- `project-1280-light.png` (14.934%)
- `project-375-light.png` (23.588%)
- `project-content-375-light.png` (2.806%)
- `rc-key-serve-1280-light.png` (10.063%)
- `rc-project-375-light.png` (0.237%)
- `rc-runs-1280-dark.png` (0.456%)
- `rc-runs-1280-light.png` (0.223%)
- `rc-runs-375-light.png` (0.234%)
- `rc-trace-1280-dark.png` (12.908%)
- `rc-trace-1280-light.png` (11.228%)
- `rc-trace-375-light.png` (3.074%)
- `rc-trace-error-1280-light.png` (11.075%)
- `run-peek-featured-1280-dark.png` (2.127%)
- `run-peek-featured-1280-light.png` (2.162%)
- `runs-1280-dark.png` (5.795%)
- `runs-1280-light.png` (5.618%)
- `runs-375-light.png` (0.289%)
- `runs-b-hard-banner-1280-dark.png` (5.051%)
- `runs-b-hard-banner-1280-light.png` (4.866%)
- `runs-b-soft-banner-1280-light.png` (4.892%)
- `runs-ev-1280-dark.png` (22.191%)
- `runs-ev-1280-light.png` (23.004%)
- `runs-ev-cap-1280-light.png` (5.445%)
- `runs-ev-on-1280-light.png` (5.456%)
- `runs-ev-only-1280-light.png` (1.381%)
- `trace-1280-dark.png` (17.153%)
- `trace-1280-light.png` (17.106%)
- `trace-375-light.png` (23.836%)
- `trace-span-1280-dark.png` (11.169%)
- `trace-span-1280-light.png` (11.183%)

## Tests

One run of every suite at `0bf9c457` (2026-12-27 00:08–00:58 WIB, `--maxWorkers=2`, one Chromium; load average 4–7
at the start, spiking to 215 from another session during the e2e run):

- Console server against Postgres 17: `tsc --noEmit` clean; 152 files, 1448/1448 (none skipped); `content-scheduler`
  alone 4/4.
- Console web: 64 files, 555/555; the package's full `typecheck` (both tsconfigs) clean; `g1.sh origin/main` 0 hits;
  `vite build` OK (`index` 222.21 kB).
- Playwright e2e (built app served by the Console, Postgres 17, one worker): chromium 1544 → 1411 passed, 128 skipped
  (exactly the five `VISION=1` pair specs), 5 failed: the usage stubs (released fixtures) reshaped the new "By caller"
  read; fixed in `0bf9c457` and re-run (G4 usage + monitor usage 46/46). live 50/50. g6: the G6 captures 135/135; G5
  on darwin fails exactly 32 screens, all among the 43 whose (stale) darwin baselines this PR's change makes old (the
  Linux ones are deleted); `fit.spec` 13/13 (in chromium).
- The SDK is untouched by S5 (`git diff --stat origin/main -- src test` is empty), so its suite was not re-run.

Deliberate breaks: 41 mutations (keys table and dialog 11, server 1, runs 8, usage/audit 8, STACK 8, fit 5), 40 red at
once, 1 survived first (the spend line's scope guard) and went red after `5fe865da`. Sketch-vs-built: 17 pairs, full
page on both sides, the same state (the runs pairs draw the sketch's own rows), a literal-inventory vision pass on every
pair; remaining differences are the recorded deviations.

## Commits

- `ff6782e2` feat(console-web): serve keys on the project keys table: spend, limits, budget pill (S5)
- `afbbf3fa` feat(console-web): the Edit limits dialog for a serve key (S5)
- `814841b6` fix(console): the runs list's caller filter narrows the running group too (S5)
- `9a1fe120` feat(console-web): runs Caller column and filter, the run page's caller line (S5)
- `d6a5d1fb` fix(console-web): the Audit page words a serve key's limits change (S5)
- `353b4530` feat(console-web): Usage 'By caller' (S5)
- `5c595bdf` test(console-web): serve caller e2e: screens for G4/G5, the §18 journey, sketch-vs-built pairs (S5)
- `c54d4c75` test(console-web): the D33 fit check covers the serve screens: runs with callers, keys with serve rows (S5)
- `ee7c6d65` feat(console-web): stack the caller under the agent and the spend under the status, so both tables fit at 1280 (S5)
- `5fe865da` test(console-web): only serve keys carry a spend line, whatever another key's answer holds (S5)
- `1908f988` test(console-web): drop the 43 Linux G5 baselines whose screens S5 changes (S5)
- `143176b8` test(console-web): the runs pairs draw the sketch's own rows; the no-caller run carries the sketch's version (S5)
- `0bf9c457` test(console-web): the usage stubs leave the 'By caller' read in its own shape (S5)
- this docs commit: the S5 record, docs, CHANGELOG, contract note already in `ee7c6d65`, evidence, PR body

## Review fixes (High 0, Medium 2, Low 5; each test-first on the reviewer's scenario, breaks, one commit each)

| id | sev | finding | fix | breaks | commit |
|---|---|---|---|---|---|
| M1 | Medium | at 1280 the stacked caller line inherited the agent's 90 px cap: `serve (production-eu)` and `-us)` both read "serve (produc…" | the line takes the Agent cell's whole width without widening it and truncates in the middle (the last 9 characters stay); the Caller select cuts labels over 26 characters the same way, the full name as the option's name and the select's title; the run page's line wraps, never truncates; fit unchanged (938 / 946) | 5/6 (the survivor, the tail's `flex-shrink: 0`, was redundant: removed; the commit message says 6/7 by mistake) | `17d2e351` |
| M2 | Medium | Escape during a save closed the Edit limits dialog and a later 400/500 was lost | AppDialog `locked` (opt-in): while saving, Escape, the backdrop and the × (disabled) do nothing and Cancel is disabled; the answer lands in the dialog | 2/2 | `00c9bb7e` |
| L1 | Low | after the 409 race's Close, focus fell to `<body>` (the opener turned disabled) | focus returns to the Keys heading (tabindex −1, as the approvals page's section heading), then to the row's Edit limits if it is still usable after the refresh | 3/3 (a first version let 2 survive: a redundant post-refresh fallback, simplified) | `152e4265` |
| L2 | Low | "Runs at once" promised `429 RATE_LIMITED`; serve answers a concurrency cap `429 SERVE_BUSY` | the hint says SERVE_BUSY, built from the SDK's new `ServeBusyCode` / `ServeRateCode` types (telemetry/codes, used by `limits.ts`, re-exported by read-schemas), so a rename fails vue-tsc; contract §22.4 corrected | 2/2 (text; the SDK renaming the code → TS2322) | `b34eb6f2` |
| L3 | Low | `1e12` was sent as a string, so the admin read "Must be a number." | typed text that is a decimal with an optional exponent and finite goes as a number (what the server reads as a JSON number); "1,000", "0x10", "Infinity", "1e999" go as typed | 2/2 | `21b3b76a` |
| L4 | Low | a malformed `?serveKey=` showed the 400 problem block with a Retry that can only fail; an unknown id showed raw | a non-key id is never sent: the URL drops it and a notice says "Caller filter removed"; an unknown well-formed id reads "Unknown key ffff…ffff" ("Key …" while the keys are not loaded) | 5/5 | `7746de70` |
| L5 | Low | every row's actions read "Edit limits" / "Revoke" | "Edit limits for {label}", "Revoke {label}" (the visible word first), on every key's Revoke | 2/2 | `5b666b9f` |
| — | owner | (not in the review) the "runs refused until" date in another browser time zone | already the UTC month start with UTC getters ("1 Jan 2027" in Los Angeles, checked); the date's title now says "…, 00:00 UTC, when the next budget month starts."; the note under the table names the month "(UTC)" | 2/2 | `e91ea5d1` |

## What's left

- CI's first Linux run attaches the 43 + 12 G5 captures: the owner vision-checks them, then they become the baselines.
- S6 (image, docs, release) per §12f.
