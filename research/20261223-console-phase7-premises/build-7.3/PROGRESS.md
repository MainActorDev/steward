# Stage 7.3 — Console web + release 0.5.0 (build progress)

Branch `console/7.3-web-agents` (= `console/7.2-server-agents` @ 3df95aa merged with `console/7.0-agent-sketches`,
merge 3210ee3). Spec: `sketches/console/screen-contract.md` §19 (owner pick A1; extras E1 last run per version and
E2 copy config as JSON built; E3–E6 not built), the sketch `sketches/console/src/agents.js` + `agents.css`, plan
`plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` §6.4, §11.1, §13b Stage 7.3, §13c, §18. Precedent: the
6.3 web stage (`research/20261222-console-phase6-premises/build-6.3/`).

Host rules: no Playwright before chunk E; vitest `--maxWorkers=2`; `timeout N` on every blocking command; vue-tsc and
vite build once per chunk before its last commit; never stage the exec-bit flips on `bin/steward-prices.ts` and
`console/server/bin/steward-console.ts` that `pnpm install` makes.

## Chunk plan

- **A — client, types, routes, nav, agents list, agent page shell**
  - [x] A1 chunk plan (this file) — 0d8fc69
  - [x] A2 types for every agents answer (`api/types.ts`), fetchers + query keys (`api/queries.ts`): list (`versioned`),
        agent (`?before=` paging, `total`, `next`), version, alias moves (`?cursor=`), create version (POST), move alias
        (PUT); pure helpers `src/agents.ts` (version label, alias pills cap, tab/alias from the URL, actor name,
        nav feature check); unit tests — f4c5f44
  - [x] A3 nav: "Agents" under Control replaces its "Later" entry, feature-detected (`versioned` in the agents answer);
        router routes `agents`, `agent` (`agent-version` lands with B's page); shell feature wiring; project switch
        from an agent page lands on the new project's agents list; nav tests — e01544d
  - [x] A4 agents list `ProjectAgents.vue` (many rows, empty admin/member, loading 4-row skeleton, error problem block
        "Couldn't load agents", 503 busy callout over the last list, first-load 503 → problem block with "Retry after
        2 s", member note); component tests — e01544d
  - [x] A5 agent page shell `AgentPage.vue` + `AliasHistory.vue`: crumbs, header (Latest vN · agent created …, "Runs
        of this agent"), member note, tabs `Versions N` · `Aliases N` · `History` (`?tab=`), Versions table (+ E1 Last
        run, Load more with `before`, "50 of 312 · newest first"), Aliases table read-only, History tab (alias chips,
        moves table, `movedBack` pill, "created → v1", Load more), unknown agent (§19.9), loading/error/busy;
        component tests — 0fe6dc4
  - [x] A6 CSS port of `agents.css` (A1 parts used so far), vue-tsc (both projects) 0, vite build 0, whole web
        vitest suite 29 files / 300 tests green (`--maxWorkers=2`)
- **B — version page + diff + create-version dialog + E2** (done)
  - [x] `agentForm.ts` (form ↔ config, browser checks, server refusals as drawn) + tests — 48ea0df
  - [x] create-version dialog (first version / from latest / from this), every validation, secret, unchanged, limit,
        over-64-KiB, busy and saving state, created highlight, the "+ Create version" buttons (list header, empty
        list, agent header) — 21c20c2
  - [x] version page `AgentVersionPage.vue` + route `agent-version` (a deep link reads only the version), facts with
        E1, prompt `<pre>` verbatim, tools, params, "Create version from this", "Compare with…", "Runs on this
        version", E2 "Copy config as JSON"; diff `VersionDiff.vue` + `VersionPicker.vue` (identical, too large,
        Fields, pickers paging + typed number); unknown version / agent deep links; B CSS port; vue-tsc 0 (both
        projects), vite build 0, whole web suite 33 files / 343 tests green — (this commit)
  - [x] `lib/diff.ts` (trim + line LCS, 4,000,000-cell cap, worst case 16,384² refused < 50 ms; field changes as
        data) + `lib/diff.test.ts` — d8466d8
- **C — aliases writes** (done)
  - [x] merge 7.2 @ 63dde32; D1 + D6 closed — 7caf186, a204d02
  - [x] move-alias dialog ("What changes" from two version reads, `expectedVersion`), "Move prod back to v6" (from the
    version answer's `aliasesHeldBefore`), 409 `ALIAS_MOVED` race notice + refresh, moved toast + History row;
    new-alias dialog, 20-alias limit, "Move" and "+ New alias" buttons, admin/member tests; C CSS port; vue-tsc 0
    (both projects), vite build 0, whole web suite 35 files / 354 tests green — (this commit)
- **D — runs + run page + audit**
  - runs list Version column + version filter (`ver=` → API `agentVersion`, "Fallback config"), group header span
  - run page header stat "Version 3" + run peek row; audit labels `agent_version_created` / `agent_alias_moved`
  - loading/error states audit (the version not-found deep links moved to B, D18)
- **E — e2e, G5, vision, breaks, release**
  - `e2e/agents.spec.ts` journeys (§13b item 3, two-context race), G5 baselines darwin + linux, sketch-vs-build
    vision pairs (full page, same state), deliberate-break round (§13b list + one per new guard)
  - versions 0.5.0 (`console/server`, `console/web`; SDK stays 0.13.0), CHANGELOG single 0.5.0 section, docs web half,
    implementation record, PR body

## Decisions (D-numbered, with reasons)

- **D1** The agent, version and alias-moves answers have no zod schema in the server's `read/schemas.ts` (7.2 added
  only `versioned` to `AgentsResponse`); their types are written in `console/web/src/api/types.ts` from
  `console/server/src/agents/routes-api.ts`, as the phase-1 account answers are. Reason: the 7.2 branch is still
  taking commits in another worktree, and a hand-written web type keeps `console/server/src` untouched until the
  re-merge. Proposal for the re-merge: move them into `read/schemas.ts` if 7.2 adds schemas there.
- **D2** Actor labels ("Ana Lima <ana@…>") show as the 6.3 web shows approvers: `personName` (the part before " <")
  with the full label in `title`.
- **D3** Nav feature check: "Agents" shows once the project's agents answer carries `versioned` (a 0.4.x server
  answers the same route without it), or the read failed for another reason (the page shows that problem); hidden
  while unknown — the Budgets rule (§18.1) on the route that already exists.
- **D4** The empty list's docs reference ("see docs/console.md, Agent versions"; §19.2 says it is a link in the build)
  links to the repo's `docs/console.md#agent-versions` on GitHub. Reason: the Console serves no docs pages, and the
  6.3 precedent's "See docs/console.md, Approvals" link points at the Runs page, which is not the docs. The anchor
  must match the heading chunk E writes ("Agent versions").
- **D5 (interim, chunk A only)** The admin write controls — "+ Create version" (list, agent header, empty list),
  "Move", "+ New alias" — are not rendered until their dialogs land (B: create; C: move, new alias), so no commit
  carries a button that does nothing. B and C add them with admin/member tests. The admin Aliases foot shows only
  its "2 of 20 aliases" count until C adds the ghost button before it.
- **D6** History's count line reads the loaded moves ("8 moves · newest first"): the moves answer has no total (7.2
  §6.4 sends `{ moves, next }`). With one page it is the total; with more pages it counts what is shown, next to
  "Load more" — the same as the 6.3 approvals history. Not a server gap worth a field (an alias moves rarely).
- **D7** Switching project from an agent or version page lands on the new project's agents list (§19.1); the
  switcher keeps every other project page as before (`AGENT_PAGES` in `src/agents.ts`).
- **D8** Two alias pills on a version row are separated by a small margin: the sketch joins them with a text space,
  which Vue's `v-for` does not emit.

### Owner rulings on chunk A

- D1 **temporary**: the 7.2 builder adds response schemas for every agents answer to `console/server/src/read/schemas.ts`;
  at the next merge of `console/7.2-server-agents`, the web types switch to those schemas (`z.infer` aliases) and the
  hand-written copies go (record the switch here).
- D6 **temporary**: the 7.2 builder adds `total` to the moves answer; after the merge History shows the real total
  ("8 moves · newest first") as the sketch draws it.
- D2–D5, D7, D8 accepted.

### Chunk B decisions

- **D9** The browser refuses what it can before sending, in the drawn callout grammar but with no code (no server
  answered): a params value that is not JSON or is an object/array, a params row with a value and no key, a key on
  two rows, an agent id outside `[a-z0-9][a-z0-9._-]{0,127}`, and (first-version form from the list) an agent id
  that already exists ("support-bot already exists. Open it and use "Create version" to add a version."). Reason:
  the list's form is "Create the first version" / "Create agent and v1", which would mislabel a create on an
  existing agent; the others cannot be sent as JSON at all or would be guessed by `JSON.parse` key order.
- **D10** Secret wording: "This looks like an API key" for classes ending in `_key`, "This looks like a secret" for
  the others (the sketch draws only `openai_key`). With several findings the title names the first; every named
  field is marked.
- **D11** The input holding a secret-shaped value keeps what the person typed, unmasked. Reason: §19.7a's "shows
  masked in its own input, as typed" reads as the sketch's sample masking; masking a plain text input hides what the
  person must delete. The callout never repeats it (tested). Needs the owner's ruling if masking was meant.
- **D12** Server refusals on paths the table does not draw use the same grammar: `<field>: not valid` with the
  server's reason as a sentence (`model: not valid` / "Must not be empty."), "tools line N", "system prompt", "note";
  a too-large prompt or params reads "The system prompt is 33.1 KB; the limit is 32 KiB." / "The params are … 4
  KiB." A measured size next to a limit keeps one decimal ("66.2 KB"), so it never reads as the limit itself.
- **D13** Other failures of the save (503 `DB_BUSY`, 403, network) show in the same danger callout: the code's
  problem title, the server detail and fix, then `503 DB_BUSY`; the dialog stays open with Save enabled.
- **D14** Version pickers (owner ruling: any version reachable): the loaded versions newest first, then "Older
  versions…" (loads the next 50 with `?before=`) while more exist, then "Type a number…" (swaps in a number input,
  `aria-label` "Base version number"; Enter applies 1…latest, Esc goes back, out of range marks it invalid). The
  sketch's 12-newest cap is not built.
- **D15** "System prompt · verbatim, 1 line" in the singular (the sketch always writes "lines").
- **D16** The create dialog reads its source version when it opens (the config is not on the agent answer): a
  4-line skeleton (or the problem block) in the dialog body while it loads, Save disabled until then.
- **D17** The created highlight is tab state (`lastCreated` in `agents.ts`, cleared when the agent page unmounts), not
  a URL parameter, so a shared link never highlights a row.
- **D18** The version route's not-found states (§19.9: unknown version incl. `?compare=99`, unknown agent) are built
  here with the page instead of in D; a malformed `:version` reads "support-bot has no version abc" with no
  "(latest is …)".

### Owner rulings on chunk B, and chunk C's merge

- D11 **ruled**: the typed text stays unmasked in its own input (the admin's own input in their own browser; masking
  inside a field would rewrite what they typed, and the server never echoes it). The sketch's `sk-proj-••••` was
  sample-data presentation. D9–D18 accepted.
- Merged `console/7.2-server-agents` @ 63dde32 (merge 7caf186): response schemas for every agents answer in
  `read/schemas.ts`, `total` on the moves answer.
- **D1 closed**: `api/types.ts` takes every agents type from the server schemas (`z.infer` aliases, `import type`);
  the hand-written copies are gone. `components/agentsSchema.test.ts` parses the test sample story with the same
  schemas, so a stub that drifts from the server fails.
- **D6 closed**: History's count reads the answer's `total` ("8 moves · newest first" with 4 of 8 loaded).

### Chunk C decisions

- **D19** The move dialog's first target: an alias on the latest version goes one back (the rollback the sketch
  draws, prod v7 → v6), any other alias goes to the latest (a promotion). The sketch hard-codes its sample.
- **D20** "Move prod back to v6" needs both: the target is earlier than "Now", and the target version's
  `aliasesHeldBefore` names the alias (§19.7b "an earlier version the alias pointed at before"). Otherwise "Move prod
  to v6".
- **D21** Version options cut notes at 40 code points with an ellipsis ("v5 · Revert v4: the greeting confused
  repeat…"); the sketch's sample slices without one. The move dialog's "Move to" reaches older pages with the
  "Older versions…" option (D14's grammar).
- **D22** Until both version reads answer, "What changes" shows a muted "Comparing…" line (a state the sketch does
  not draw).
- **D23** A race refreshes "Now" from `{ current, by, at }` and keeps the chosen target unless it became the current
  version (then D19 picks again); the page, its aliases and History are refetched behind the dialog.
- **D24** Other move/new-alias failures (503, 403, network, 404) show as a danger callout with the code's title, the
  server detail and fix, and `503 DB_BUSY`; the dialog stays open.
- **D25** New alias: the name field starts empty with the placeholder `canary` (the sketch's value is sample data);
  the hint and the primary follow what is typed (`alias: 'canary'`, "Create alias canary → v7"). The browser checks
  the server's pattern and refuses an existing name ("prod already exists. Use Move on its row instead."), since a
  create on an existing alias would be a blind move; a create that loses a race (409 `ALIAS_MOVED`) says so on the
  field. Busy: "Creating…". Success closes with the toast "Alias created" (the sketch reuses "Moved" from its move
  action; a new alias moves nothing).
- **D26** `.ag-what` keeps the list bullets (`list-style: disc`): the sketch has no list reset, so its browser default
  draws them; the build's CSS reset would remove them.

## What the server answers cannot feed (so far)

- Nothing since the 7.2 merge (D6 closed). Chunk A and B draw from 7.2's answers:
  `versioned` (with `lastChangeAt`/`lastChangeBy`), the agent answer (`total`, `next`, `spanRetentionDays`,
  `lastRunAt`), and the moves answer (`movedBack`).

## Notes for the next chunks

- `components/agentsSample.ts` holds the §19.12 sample story for tests (support-bot, triage 312, order-status,
  prod's moves; `sbVersion(v)` / `sbConfig(v)` for version answers, v6 → v7 = 3 added, 2 removed); C–D reuse it,
  E's e2e seed and vision stubs should match it.
- The version answer carries `aliasesHeldBefore` (C: "Move prod back to v6"); the move dialog's "What changes" can
  reuse `lib/diff.ts` (`lineDiff`, `fieldChanges`) and VersionDiff's Fields grammar.
- `CreateVersionDialog.vue` takes `mode: { kind: 'first', existing } | { kind: 'next', agentId, fromVersion }`.

## Commits

- 0d8fc69 docs(console): stage 7.3 chunk plan (PROGRESS.md)
- f4c5f44 feat(console): web client and types for the agents answers, agents helpers (7.3)
- e01544d feat(console): Agents nav item, agents routes and the agents list (7.3, A1)
- 0fe6dc4 feat(console): agent page with Versions, Aliases and History tabs, unknown agent (7.3, A1)
- ff5b422 style(console): agents styles ported from the A1 sketch; chunk A record (7.3)
- d8466d8 feat(console): browser version diff with the 4 M-cell cap (7.3, B)
- 48ea0df feat(console): create-version form model and the drawn refusals (7.3, B)
- 21c20c2 feat(console): create-version dialog, its refusals and the created highlight; Create version buttons (7.3, B)
- 133df0d feat(console): version page, diff with version pickers, Copy config as JSON (7.3, B)
- 7caf186 Merge console/7.2-server-agents (63dde32)
- a204d02 refactor(console): agents types from the server schemas; History shows the moves total (7.3, D1 + D6)
- (this commit) feat(console): move-alias and new-alias dialogs, Move and New alias buttons (7.3, C)
