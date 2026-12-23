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
  - [x] A1 chunk plan (this file)
  - [ ] A2 types for every agents answer (`api/types.ts`), fetchers + query keys (`api/queries.ts`): list (`versioned`),
        agent (`?before=` paging, `total`, `next`), version, alias moves (`?cursor=`), create version (POST), move alias
        (PUT); pure helpers `src/agents.ts` (version label, alias pills cap, tab/alias from the URL, actor name,
        nav feature check); unit tests
  - [ ] A3 nav: "Agents" under Control replaces its "Later" entry, feature-detected (`versioned` in the agents answer);
        router routes `agents`, `agent`, `agent-version`; shell feature wiring; nav tests
  - [ ] A4 agents list `ProjectAgents.vue` (many rows, empty admin/member, loading 4-row skeleton, error problem block
        "Couldn't load agents", 503 busy callout over the last list, first-load 503 → problem block with "Retry after
        2 s", member note); component tests
  - [ ] A5 agent page shell `AgentPage.vue`: crumbs, header (Latest vN · agent created …, "Runs of this agent"),
        member note, tabs `Versions N` · `Aliases N` · `History` (`?tab=`), Versions table (+ E1 Last run, Load more
        with `before`, "50 of 312 · newest first"), Aliases table read-only, History tab (alias chips, moves table,
        `movedBack` pill, "created → v1", Load more), unknown agent (§19.9), loading/error/busy; component tests
  - [ ] A6 CSS port of `agents.css` (A1 parts), vue-tsc + vite build, commit
- **B — version page + diff + create-version dialog + E2**
  - version detail (`/versions/:version`), facts, prompt `<pre>` verbatim, tools, params, E1 Last run row
  - `lib/diff.ts` (trim + line LCS, 4,000,000-cell cap, worst case 16,384² refused < 50 ms), diff page with pickers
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

## Commits

(none yet)
