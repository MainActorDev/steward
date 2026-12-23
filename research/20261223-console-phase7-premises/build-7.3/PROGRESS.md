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
- **B — version page + diff + create-version dialog + E2**
  - version detail (`/versions/:version`), facts, prompt `<pre>` verbatim, tools, params, E1 Last run row
  - [x] `lib/diff.ts` (trim + line LCS, 4,000,000-cell cap, worst case 16,384² refused < 50 ms; field changes as
        data) + `lib/diff.test.ts` — done early, at the end of chunk A's turn
  - diff page with pickers
    (paged versions + type-in number), identical and too-large states, Fields changes
  - create-version dialog (first version / from latest / from this), every validation, secret, unchanged, limit,
    over-64-KiB and busy state, "Saving…", created highlight; the "+ Create version" buttons (list, agent, version)
  - E2 "Copy config as JSON" (the SDK `fallback` shape only)
- **C — aliases writes**
  - move-alias dialog ("What changes" from two version reads, `expectedVersion`), "Move prod back to v6" (from the
    version answer's `aliasesHeldBefore`), 409 `ALIAS_MOVED` race notice + refresh, moved toast + History row
  - new-alias dialog, 20-alias limit (`AGENT_LIMIT` cap `aliasesPerAgent`), "+ New alias", "Move" buttons
- **D — runs + run page + audit + not found**
  - runs list Version column + version filter (`ver=` → API `agentVersion`, "Fallback config"), group header span
  - run page header stat "Version 3" + run peek row; audit labels `agent_version_created` / `agent_alias_moved`
  - unknown version deep link (and `?compare=99`); loading/error states audit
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

## What the server answers cannot feed (so far)

- History's "8 moves" total beyond the first page (D6). Everything else chunk A draws comes from 7.2's answers:
  `versioned` (with `lastChangeAt`/`lastChangeBy`), the agent answer (`total`, `next`, `spanRetentionDays`,
  `lastRunAt`), and the moves answer (`movedBack`).

## Notes for the next chunks

- `components/agentsSample.ts` holds the §19.12 sample story for tests (support-bot, triage 312, order-status,
  prod's moves); B–D reuse it, E's e2e seed and vision stubs should match it.
- The version page route (`agent-version`) is not registered yet: version links (alias pills, version rows, history
  targets) fall to the not-found page until B adds `AgentVersionPage.vue`.
- The version answer carries `aliasesHeldBefore` (C: "Move prod back to v6") and `latestVersion` (D: "support-bot
  has no version 99 (latest is v7)" also comes from the 404's `latestVersion`).

## Commits

- 0d8fc69 docs(console): stage 7.3 chunk plan (PROGRESS.md)
- f4c5f44 feat(console): web client and types for the agents answers, agents helpers (7.3)
- e01544d feat(console): Agents nav item, agents routes and the agents list (7.3, A1)
- 0fe6dc4 feat(console): agent page with Versions, Aliases and History tabs, unknown agent (7.3, A1)
- ff5b422 style(console): agents styles ported from the A1 sketch; chunk A record (7.3)
- (this commit) feat(console): browser version diff with the 4 M-cell cap (7.3, B)
