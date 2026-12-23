feat(console): agent versions in the Console web — agents list, agent page with Versions / Aliases / History, version page and diff, create version, move and new alias, run versions; release 0.5.0 (phase 7, stage 7.3)

Stage 7.3 of `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md`, §13b. The web half of Console 0.5.0, on top of the server half (stage 7.2, merged into this branch). This PR sets both Console packages and the default image tag to 0.5.0; the SDK stays 0.13.0. Built 1:1 from the owner's pick **A1** (tabs + pages) with the two accepted extras: **E1** last run per version and **E2** copy config as JSON (`sketches/console/screen-contract.md` §19).

## What it does

An admin keeps an agent's system prompt, model, tool allow-list and parameters in the Console as numbered, immutable versions and points aliases (`prod`, `canary`, …) at them; apps on SDK 0.13.0 load a version through an alias with `agentLoader`. This PR adds the screens.

- **Nav:** "Agents" under Control, shown once the project's agents answer carries `versioned` (a 0.4.x server hides it), and on an agents page while that answer loads.
- **Agents list** (`/p/<project>/agents`): versioned agents, up to three alias pills (`prod → v7`, each opening that version), the latest version, the last change; last change first. Empty: how an app loads one, with a link to `docs/console.md#agent-versions`.
- **Agent page** with tabs kept in the address (`?tab=versions|aliases|history&alias=`):
  - **Versions**, newest first, 50 at a time ("50 of 312 · newest first", Load more): note, aliases, created by, **last run** (E1; "no runs in the last 365 d" past span retention), size.
  - **Aliases**: version, who moved it when, Move, History.
  - **History**: an alias's moves newest first with their total; "created → v1"; the server's `movedBack` flag as the "moved back" pill.
- **Version page** (`…/versions/<n>`, a deep link works from the version read alone): who created it, note, aliases, model, size and hash, last run, the **system prompt verbatim** (text in a `<pre>`, never Markdown or HTML), tools, params. "Runs on this version", "Create version from this", **"Copy config as JSON"** (E2; exactly the SDK's `fallback` shape `{ systemPrompt, model, tools, params }`).
- **Diff** (`?compare=<m>`), computed in the browser: a line diff of the prompt (sign, colour and screen-reader text; "3 lines added · 2 removed"), the changed fields, "same config" with the hash, and **"too large to compare line by line"** above 4,000,000 line pairs (the 16,384 × 16,384 worst case is refused in < 50 ms). The pickers reach any version: loaded pages, "Older versions…", a typed number.
- **Create version** (admins): a first version with an agent id, from the latest, or from any version. Byte and character counters; the browser's own checks; the server's refusals on the field — a secret-looking value named by field and class and never echoed, "nothing changed", the limits, over 64 KiB, busy. The new row is highlighted.
- **Move** (admins): "What changes" (prompt lines added/removed, fields), "See the full diff", and the move named ("Move prod back to v6" when prod held v6 before and v6 is earlier). `expectedVersion` is sent; a race (`409 ALIAS_MOVED`) changes nothing and says "prod was moved to v5 by Rui Costa 4 s ago" with "Now" and the picker refreshed. **New alias** checks the name and stops at 20.
- **Members** read everything with "Admins create versions and move aliases." and get no write control; the server answers their writes 403.
- **Runs:** a Version column (`v3`, "Fallback config", any other string as sent) and, with an agent chosen, a version filter (`?agent=<id>&ver=<n>`, sent as `agentVersion` only with an agent); "Version 3" on the run page and in the peek, linking to the version.
- **Audit:** "Created an agent version" (`support-bot v8, 4.1 KB (shop project)`, size and hash only) and "Moved an alias" (`prod v7 → v6 (shop project)`).
- **Two shared styles corrected** by the sketch-vs-build review (F15, F16): key/value rows use the sketch's line height, and links keep the sketch's underline. Every G5 baseline they changed was re-shot and explained.

## How it was checked

- **Unit:** web 37 files (vitest), including the diff cap, the create-form refusals, every dialog state, the run version cell and filter, audit labels and the loading/error states.
- **e2e** `console/web/e2e/agents.spec.ts` (8 journeys on the built app, its own project seeded through `/api` and `/v1/events`): create a version and "nothing changed"; move prod back to v6; a real 409 race from a second admin context; History order; version page, Copy config as JSON (clipboard), diff, identical, `/versions/99`; a hostile prompt shown as text and never run; runs filter and the run page's version line; member read-only plus 403s; axe on the list, version page, diff and both dialogs.
- **G5:** 26 new darwin baselines for the agents screens (`console/web/e2e/__screenshots__/darwin/ag-*.png`); the rest re-shot once and every change explained (`research/20261223-console-phase7-premises/build-7.3/rebaseline*.txt`). Linux baselines come from CI.
- **Sketch vs build:** 50 pairs (`research/20261223-console-phase7-premises/build-7.3/vision/compare/a7-a1-*.png`, sketch left, build right), each read with the same literal-inventory question per side; findings F1–F16 with measurements in `build-7.3/PROGRESS.md`. Examples: `vision/compare/a7-a1-agent-1280-light.png`, `a7-a1-version-1280-light.png`, `a7-a1-diff-1280-light.png`, `a7-a1-move-race-1280-light.png`, `a7-a1-create-secret-1280-light.png`, `a7-a1-runs-ver-1280-light.png`.
- **Deliberate breaks: 22/22 red** (`build-7.3/mutations-e.json`, `mutations-e2.json`, `break-results.json`, `break-e2-results.json`). First pass 20/22; the two greens (agentVersion without an agent, project switch keeping the agent id) got their own tests, then went red.

## Upgrade

Migration `0008` runs at start. **When backups are off** (`STEWARD_CONSOLE_BACKUP_DIR` unset), take a manual `pg_dump` first (`docs/console.md`, "From 0.4.0 to 0.5.0"). Rollback to 0.4.0 needs that dump.

## Deviations from the sketch

D1–D31 in `build-7.3/PROGRESS.md`, each with its reason and the owner's acceptance; the notable ones: D11 (owner ruling) a typed secret stays unmasked in its own input; D14 (owner ruling) pickers reach any version; D9 browser-side refusals carry no server code; D27 the docs heading became `## Agent versions` so the link's anchor holds across SDK releases.
