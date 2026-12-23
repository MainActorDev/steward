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
- **D — runs + run page + audit** (done)
  - [x] runs list Version column (`RunVersion.vue`), group rows span 10, version filter (six newest + an older URL
        version + "Fallback config"; `ver` → API `agentVersion`, only with `agent`; cleared by another agent and by
        Clear all), run page "Version 3" stat and run peek row; audit labels + summaries + `audit.test.ts` — 06445f6
  - [x] loading/error audit (`agentStates.test.ts`): agent page busy, History loading/error, diff loading/error,
        create dialog's source loading/error; docs web half (`docs/console.md`: Web app table row + Agents, Diff,
        Writing, Runs, Audit bullets; heading `## Agent versions` → `#agent-versions`); vue-tsc 0 (both projects), vite
        build 0, whole web suite 37 files / 367 tests green — 9fbf60a
- **E1 — e2e, G5 darwin, vision pairs** (done; see "E1 record" below)
- **E — e2e, G5, vision, breaks, release** (plan; split E1 / E2 like 6.3 if one turn cannot hold it)
  - **Memory rule:** one Chromium only (Playwright's `chromium` project), `workers: 1` for the agents files while
    shooting (≤ 2 elsewhere, the config's value), never two Playwright runs at once and never alongside a full vitest;
    each run under `timeout`, started in the background with a readiness check when it exceeds the 600 s cap; pages
    closed after each shot; `--grep`/file filters for re-shoots, no full suite reruns for one fix. The server under
    test is the built app served by the Console (Vite rule: no dev server, no `--host`).
  - **E1 `e2e/agents.spec.ts`** (its own seeded project via the HTTP API, the §19.12 story: support-bot v1–v7, prod +
    staging, refund-agent v1–v3 with runs on v3/v2/fallback through ingest, triage 312 versions by a seed loop,
    order-status v1): create a version (and the "nothing changed" refusal), move prod back to v6, the 409 race with two
    browser contexts (second admin moves first; the first sees "prod was moved to …" and confirms again), history
    order and "moved back", diff v6 → v7 and the identical / too-large states, a deep link to `/versions/99`, members
    see no write control and the server refuses a member's POST/PUT (403), the run page "Version 3" line and the runs
    filter `?agent=refund-agent&ver=3`, the prompt rendered as text (an `<img onerror>` prompt never runs), 0 CSP
    violations (the existing `csp.spec.ts` listener on the agents pages), axe on list / agent / version / diff /
    both dialogs (`a11y.spec.ts` grammar).
  - **E2 G5 baselines** (`visual.spec.ts` grammar, masked times, darwin + linux under `e2e/__screenshots__/`): agents
    list, agent Versions / Aliases / History, version page, diff, create dialog (an error state), move dialog (race),
    new alias at 20, runs list with the Version column, at 1280 light; list, agent page, version, diff and the move
    dialog also at 375 and in dark. Linux baselines from CI's job output as in 6.3.
  - **E3 sketch-vs-build vision pairs** (`approvals-vision.spec.ts` grammar → `research/…/build-7.3/vision/`, with
    `compare.py` from 6.3): `fullPage: true` on both sides, the build stubbed with the sketch's own sample data
    (`page.route` answers built from `agents.js`'s story), the same state per pair: list, agent Versions, Aliases,
    History (prod), version v7, diff v6 → v7, identical v3/v5, too large v1/v2, create dialog (invalid params), create
    "secret found", move prod (normal) and (race), new alias at 20, member view of the agent page, unknown agent and
    unknown version, runs `?agent=refund-agent&ver=3`, run page Version line, audit rows; the same literal-inventory
    question to both sides, then a diff of the two answers; findings fixed with a failing test first and re-shot.
  - **E4 deliberate breaks** (mutation list saved to `build-7.3/mutations-e.json` before the round; `run-breaks.py`
    from 6.3 with restore in `finally` + hash check; red on failed tests or failed files; timeout = 3× the covering
    files): §13b's list — write buttons shown to members, prompt rendered as HTML (`v-html`), diff swaps added/removed,
    `expectedVersion` not sent, history order reversed, run page reads the agent id as the version, diff without the
    cell cap, `agent_alias_moved` missing from `ACTION_WORDS` — plus one per new guard: `agentVersion` sent without an
    agent, `ver` kept when the agent changes, Copy JSON including the note, "back" without the earlier-version check,
    the race not refreshing "Now", the browser params JSON check removed, the 20-alias cap check removed, `total`
    replaced by the page length (versions and moves), nav shown without `versioned`, project switch keeping the agent
    id, the created highlight on every row, secret text echoed in the callout.
  - **E5 release:** `console/server` and `console/web` to **0.5.0** (SDK stays 0.13.0); CHANGELOG one 0.5.0 section on
    top (server 7.2 + web 7.3, the upgrade note: manual `pg_dump` first when backups are off); the plan's implementation
    record for 7.3 (D1–D31 from this file, the bugs the tests caught, the break table); `build-7.3/pr-body.md`; grep
    for paths and employer names; final gates (vue-tsc, vitest, vite build, the server suite on Node 24.24 once).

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

### Chunk D decisions (D19–D26 accepted by the owner)

- **D27** The docs heading `## Agent versions (SDK 0.13.0)` became `## Agent versions` (its first line now says "Needs
  SDK 0.13.0 and Console 0.5.0"), so GitHub's anchor is `#agent-versions`, the one D4's link uses; the two places that
  quoted the old heading (README, the 7.1 CHANGELOG entry) and the 7.2 subsection's back-reference follow it. Reason:
  the link text reads "Agent versions", and an anchor with a version number in it would break at the next SDK release.
- **D28** The version filter lists the six newest versions as `latest … latest−5` from the list answer's
  `latestVersion` (versions are numbered with no gap, plan D4), so no extra read; an agent that only appears in runs
  (not versioned) offers just "All versions" and "Fallback config". A URL version that is not a number and not
  `fallback` is listed as sent, so the select never shows blank.
- **D29** The runs list's Version cell is plain text (`v3`, no link), as the sketch draws it (`versionCell(…, false)`);
  the run page and the peek link "Version 3" to the version page. A version with no agent id is shown but not linked.
- **D30** Audit summaries follow §19.12 word for word ("prod v6 → v7 (support-bot project)", "support-bot v7, 697 B
  (support-bot project)"), which differs from the older rows' "(project)" form; a new alias's first move reads
  "canary created → v7 (…)", the History tab's "created" word.
- **D31** `RunFilters` gains `ver`; the runs query key carries it, so the live view's runs invalidation
  (`useLive.ts`, matched by project) is unchanged; its tests' filter objects gained `ver: ''`.

- **D26 note** — the build's CSS reset also removes the sketch's default 40 px list indent on `.ag-tools` (tool
  chips); E3's vision pairs decide whether to restore it.

## E1 record (D27–D31 accepted by the owner; chunk E plan approved)

- **e2e** `e2e/agents.spec.ts` (8 tests, `live` project, its own `agents-e2e` project seeded through `/api` and
  `/v1/events`): list + nav + axe; create v8 highlighted + "nothing changed" 409; move prod back to v6 + a real 409
  race from a second admin context ("prod was moved to v5 by Ana Lima N s ago", "Now" refreshed, confirm again);
  History order with "moved back" and the total; version page verbatim prompt + Copy config as JSON (clipboard read
  equals `{ systemPrompt, model, tools, params }`) + diff v6 → v7 + identical v3/v5 + `/versions/99`; a hostile prompt
  (`<img onerror>`, `<script>`) rendered as text and never run; runs Version column + `?agent=refund-agent&ver=3` +
  Fallback config + run page "Version 3" link; member read-only on four pages + 403 on member POST/PUT. 8/8 green
  (`--workers=1`). Two test bugs on the way: axe read the dialog mid fade-in (the 6.3 400 ms wait added), and the
  History expectation missed that `v5 → v7` is also a move back (the build was right).
- **G5 darwin** (`visual.spec.ts`): 26 new baselines — list, agent, version, diff, move at 1280 light + dark + 375;
  list empty, member agent page, Aliases, History, create invalid, create secret, move race, alias limit, created v8,
  diff too large, runs `?agent=…&ver=3` at 1280 light. `[data-move-race] strong` and `[data-move-now]` (seconds) are
  masked. The runs baselines (runs, runs-b-*) and session were re-shot for the Version column and the Agents nav item.
  The older baselines still pass within the 2 % tolerance without the Agents nav item; E2 re-baselines every darwin G5
  once and reviews the list. Linux baselines from CI in E2.
- **Vision pairs** `e2e/agents-vision.spec.ts` (VISION=1, ONLY=<regex>): 50 pairs (every A1 state the sketch draws,
  1280 light; list / agent / version / diff / move also dark and 375; member views; runs, run page, peek), built side
  stubbed with the sketch's own sample data (`e2e/fixtures/agents-screens.ts`); sheets via `compare.py` into
  `vision/compare/`. Findings:
  - **F1 tool-chip indent (the D26 note): no difference** — the version pair shows the chips flush under "Tools" on
    both sides, so nothing to restore.
  - **F2 create dialog: every field below the "Prefilled" line sat higher in the build** (Tools bottom → Params 0 px vs
    the sketch's 12 px). Cause, measured on both sides: the sketch puts the fields straight in `.dlg-body` (a flex
    column, gap 12 px); the build wraps them in a `<form>`, which dropped the gap. A first guess (restore the browser's
    fieldset box) was wrong — it indented the rows 13 px, which the sketch does not — and was reverted. Fix:
    `#ag-c-form` is the same flex column with the same gap. Re-shot (create pairs + the create/created baselines): the
    title, Prefilled line, labels, Params legend, first param, Note and Save now sit at the same y on both sides, rows
    flush with the Model field.
  - **F3 create dialog: system prompt box "6 px shorter" — not real.** Measured: 110 px on both sides (padding 6/8 px,
    12 px mono, 16 px line height); the sketch's focus ring made it look taller. No fix.
  - **F4 list: order-status "5 h ago" (sketch) vs "4 h ago" (build)** — the sample time is exactly 4 h 30 min and the
    build's clock is the server-corrected one a moment behind; same `rel()` formula. Not a bug; no fix.
  - Everything else in the pairs read so far matched literal for literal (list, agent, version, move, move race,
    create secret, apart from F2/F3). The secret key shows unmasked in the build: the D11 ruling.
  - Not a finding: the sidebar's "Evals · Later" entry and the Approvals badge (nav rule: not-yet-enabled entries are
    not rendered, phase 3; the sketch's badge comes from its own sample data).

## E2 record

### Vision pairs, every sheet read (the same literal-inventory question per side, then the two answers diffed)

Read in E1: list, agent, version, move, move race, create, create secret. Read in E2: the other 43. Real findings are
fixed test-first where a unit test can hold them (F5, F10, F14), CSS ones by measurement + filtered re-shoot.

- **F5 History "moved back" — real, fixed.** The build pilled `v6 → v7` (2 h ago) as well as `v7 → v6`. Cause: the
  7.2 server's `movedBack` is "this alias held the target before" (`routes-api.ts` EXISTS over earlier moves), forward
  moves included; §19.6 says "a move to an *earlier* version the alias held before". The web now also asks
  `to < from`; the unit sample now carries what the server really sends (`movedBack: true` on the forward move, no pill).
  The E1 e2e expectation (`v5 → v7moved back`) was the build's bug, not the test's: back to `v5 → v7`. Note for the
  server: its flag disagrees with the contract's wording; the web's guard makes the screen right either way.
  **Owner ruling: the server was wrong.** 7.2 fixed it (`131ed43`, "movedBack only for a move back to an earlier version
  the alias held"); merged (`c9ffaae`), and the web's extra `to < from` in History is dropped: the server flag is the
  single source of truth. The unit sample now carries what the fixed server sends (`movedBack: false` on the forward
  move) and a test keeps "a forward move shows no pill"; the e2e stub computes the flag as the fixed server does. The
  "Move … back to vN" button keeps its own check (target earlier than now + `aliasesHeldBefore`). agents e2e 8/8
  against the merged server; the History G5 baseline unchanged.
- **F6 runs `?agent=refund-agent&ver=3` built side empty — not real (stub).** The seeded runs carry no version, so
  the real server answered `agentVersion=3` with nothing; the stub now asks without it, stamps the sketch's versions,
  and filters as the server does. Re-shot: same filters, the Version column `v3` on every row. The sketch's running
  `triage v312` row under an agent filter is a sketch artifact (the server filters running runs too).
- **F7 run page / peek "Version 3" not underlined — real, fixed.** Measured: sketch `a.link.mono` underline, build
  none. `[data-stat-version] .link, [data-peek-version] .link { text-decoration: underline }`.
- **F8 runs agent select 96 px narrower — not real.** Same CSS (`max-width: 220px`, content-sized); the sketch's agent
  list has `escalation-router-with-extended-policy-checks-v2`, the stub's does not.
- **F9 New alias dialog fields 12 px tighter — real, fixed.** Measured: sketch `.dlg-body` flex column gap 12 px with
  the fields as its children; build `#ag-a-form` display block (F2's cause). `#ag-a-form` joins `#ag-c-form`. Re-shot:
  labels, count line and buttons at the same y.
- **F10 New alias version options "v7 · note…" vs "v7" — real, fixed.** The sketch lists bare labels (agents.js:345;
  the Move dialog is the one with notes). Unit test added.
- **F11 create invalid: no `AGENT_VERSION_INVALID` code — not new.** D9 (accepted): a browser-side refusal shows no
  server code because no server answered. "Note" visible only because the shorter callout moves it above the fold.
- **F12 created v8: the sketch still shows the dialog — not real.** Sketch state artifact; §19.7a "the dialog closes,
  the row is highlighted", as built.
- **F13 diff pickers wrap at 375 — real, fixed.** The closed select sized to its widest option ("Type a number…",
  D14). `.ag-pick select { field-sizing: content }` sizes it to the chosen version as the sketch's (options `vN` only);
  re-shot: one row. Browsers without `field-sizing` keep the wider select (wraps at 375 only).
- **F14 loading state: no Agents nav item — real, fixed.** Feature detection hid the entry until the agents answer
  arrived (D3); on an agents page itself the entry now shows while unknown (`agentsAvailable(…, onAgentsPage)`); a
  0.4.x answer still hides it. Unit test added.
- **F15 Move dialog: "Move to" 6 px lower — real, fixed (owner: fix the shared style, re-shoot, explain).** Measured
  both sides: same `.kvs`/`.kv` CSS, but the sketch's `--t-body-lh` is a factor (1.429), so a 12 px `dt` is 17.1 px
  tall; the build's `--leading-body` token is 20 px, so every key/value row was 3 px taller. `.kv dt` now uses 1.429.
  Re-shot all darwin G5 (`rebaseline-f15.txt`): 41 changed, every one a key/value list — move dialog and race,
  version page metadata, diff Fields, approvals drawer (ap-x-1, approve, edit-invalid), run peek, span detail, session
  drawer, System, budget webhook settings — plus 0.00 % anti-aliasing noise; two (approvals drawer, span detail)
  checked side by side: only the rows' spacing moved, no text. Move/version/diff vision pairs re-shot.
- **F16 links not underlined — real, app-wide, fixed.** Measured on the diff page at 375 *and* 1280 (the E2 sheet read
  said 1280 matched; it did not): the sketch's breadcrumb links and "Back to v7" are underlined (base.css:15 sets only
  colour and offset, so the browser's underline stays), the build's are not (Tailwind's preflight resets `a`). The
  build already mirrors every place the sketch removes it (buttons, nav items, tabs, chips, switch options, peek list),
  so the shared base rule now keeps the underline. Re-shot all darwin G5 (`rebaseline-f16.txt`): 63 changed, all
  0.00–0.10 % (the underline under breadcrumbs, back links, table and inline links) except system, system-b-410 and
  ap-system-polls-full (1.1 %): checked side by side, their links are not in the crop and the change is the p95 ack
  value (59 → 52 ms) and the masked times' widths — the clock, as in the first re-baseline.
- **Read, no difference:** agent dark/375, aliases 1280/375/member, triage (50 of 312, Load more), version
  dark/375/member/99, diff light/dark/same/too large, move dark/375, create 375/first/unchanged/limit/too big, list
  dark/375/member/empty/empty member/error, agent member. History's "Load more" with every move loaded is a sketch
  artifact (it shows the button past 6 rows; §19.6 says "when `next` is set"). Time strings differing by a second, or
  F4's 4 h/5 h boundary, are the clock.

### G5 darwin re-baseline (every G5 shot once, `--update-snapshots=all`, 103 shots, `--workers=2`)

`rebaseline-review.py` compares each rewritten PNG's pixels with HEAD's (identical ones would be restored; none were)
and writes `rebaseline.txt` (changed-pixel share + bounding box). 71 changed; every one is explained:

- **The Agents nav item (inserted under Control, the Admin group below it moves down):** every shot whose box is the
  sidebar only — sessions, errors, usage, trace, trace-span, content-model/tool, not-found (0.47–0.48 %, box x 16–139),
  ap-normal/x-1/approve/member/empty/events/edit-invalid (0.38 %), audit, users, projects, project-content, budget-*
  (1.66–1.73 %, the box reaches x 223/250: the sidebar plus the page's left edge). project (2.54 %): the old baseline
  had no Control group at all on the project page (it predates Approvals and passed within the 2 % tolerance); now
  Approvals · Budgets · Agents.
- **Agents nav + values that move with the clock or the seed (unmasked, as in the phase-6 baselines):** system and
  system-b-410 / ap-system-polls-full (p95 ack 52 → 57 ms, the backup file's date), ap-trace-waiting (the running
  run's time-axis ticks), project (a revoked key's date). Checked side by side with vision.
- **The Version column:** run-peek-featured, peek-delete-run (the runs table behind the peek; 1.1 %), runs-*,
  session (≤ 0.04 %: the header row since E1's re-shoot, sub-pixel text).
- **This run's fixes:** ag-agent-history (F5), ag-diff* and ag-diff-big (F13 picker width), ag-diff-375 (F13: one
  row), ag-alias-limit (F9 + F10), ag-runs-ver (F6 stub: rows now carry v3); ag-agent/list/move-375 at 0.00 % (a
  handful of anti-aliased pixels in the nav icon).
- Nothing unexplained, so no new finding. Linux baselines still come from CI.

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
- 0466d95 feat(console): move-alias and new-alias dialogs, Move and New alias buttons (7.3, C)
- 06445f6 feat(console): run versions on the runs list, filter, peek and run page; audit labels for agents (7.3, D)
- 9fbf60a docs(console): agents web half in docs/console.md, the #agent-versions anchor; loading and error audit (7.3, D)
- 07a03a7 fix(console): create-version form keeps the dialog body's column gap, as the sketch (7.3, vision F2)
- c3bf64f test(console): agents e2e journeys, G5 darwin baselines and sketch-vs-build vision pairs (7.3, E1)
- f7b7428 docs(console): E1 commits in the 7.3 build record
- b66bf30 fix(console): agents vision findings F5, F7, F9, F10, F13, F14 (7.3, E2)
- d853abc test(console): vision findings F5–F16 recorded, the runs stub filters as the server does (7.3, E2)
- 7bca2a2 test(console): darwin G5 re-baseline, every changed shot explained (7.3, E2) (ids after the tidy: b66bf30 → f402210, d853abc → 52dd8ae)
- 2d86aed fix(console): key/value rows at the sketch's line height (F15) (7.3, E2)
- c2ebc2b fix(console): links keep the sketch's underline (F16) (7.3, E2)
- c9ffaae merge console/7.2-server-agents (movedBack fix 131ed43)
- (this commit) refactor(console): History reads the server's movedBack alone (7.3, E2 F5)

### History tidy (owner ruling)

`b66bf30` had committed `e2e/fixtures/agents-screens.ts` with a broken tail (a perl alternation in the replacement);
`d853abc` fixed it. Rebased with `edit` on that commit (`GIT_SEQUENCE_EDITOR=sed … git rebase -i --autostash`), the
fixed file taken into it, the rest replayed: the tree at the head is byte-identical to before (empty `git diff`), the
three commits after it got new ids (`f402210`, `52dd8ae`, `7bca2a2`). `parse-commits.mjs` parses every .ts/.vue file
each commit from `0d8fc69` touched, read from that commit's tree: all 28 parse; on the pre-tidy history it flags
`b66bf30` (so the check does catch it).

### Breaks round and release (E2)

- `mutations-e.json` (22: §13b's eight + fourteen for the build's guards) committed before the round (`a54779f`);
  `run-breaks.py` from 6.3 (restore in `finally`, sha256 check, `--maxWorkers=2`). **20/22 red.** Green: E-W9
  (`agentVersion` sent without an agent — RunsPage also guards it, so the page test could not see `fetchRuns` break)
  and E-W18 (project switch keeps the agent id — no test reached `ProjectSwitcher`). `fetchRuns` got its own test and
  the switch rule moved into a tested `switchTarget` helper (red first: "switchTarget is not a function"); the re-run
  list `mutations-e2.json` committed before the re-run (`7f9060c`): **2/2 red**. Total 22/22.
- 0.5.0: `console/server` and `console/web` package versions, the Compose default image tag and `.env.example`, the
  deploy/workflow tests, the install lines and tag table in `docs/console.md`; SDK stays 0.13.0. CHANGELOG: the 7.2
  server section became the one `[0.5.0]` section on top (web half added, the `pg_dump` note kept).
- Implementation record in the plan, §13b; `pr-body.md` (title first, screenshots by repo path).

### Final gates (in progress)

- Full e2e (`--workers=2`, 1,512 tests, background) running on the build before the fixes below; failures seen so
  far, all from this stage's changes to shared screens:
  - `runs.spec` (admin + member): the column list predates the Version column — spec updated (`COLS` gains
    "Version").
  - `shell.spec` sidebar: Control now lists Agents (the server answers `versioned`) — spec updated.
  - a11y G4 `ag-agent-aliases` 375 (light, dark): `target-size` on the History link stacked under Move with no gap
    (as the sketch draws it). **D32:** the link gets a 24 px target (`min-height`, inline-flex) at that width; the
    sketch's look otherwise kept.
  - a11y `switcher 34 projects 375`: `target-size` on `a[href$="agents"]` with the switcher open. **Cause, measured:**
    in the 375 px main menu the open popover spans y 106–397 and the Agents nav item (new in Control, the last row
    above Admin) spans 370–402, so 5 px of a live link stayed exposed under the list's edge; before 7.3 that spot was
    the Admin heading (not a target). **Fix:** the list no longer ends across a nav row. A first fix made the popover `modal` (page behind
    `aria-hidden`); the full e2e then timed out in `csp.spec` — with a modal popover a click outside only closes it
    and never reaches the user menu, a behaviour change — so it was reverted. Now, while open, a `ResizeObserver` on
    the list (set when the content opens, so the projects' arrival and a search re-fit it) measures where the popover
    would end and shortens the list so it ends exactly on the crossed row's top (`lib/overlap.ts` `listCut`, rounded
    down). Rows touch, so a gap would cut into the row above: a 4 px gap left 4 px of Budgets exposed, caught by the
    same axe check. Measured after: popover 106–370, Agents 370–402 fully clear; the rule is not excluded. Test first:
    `overlap.test.ts` (red on the missing module, then on the 4 px gap and the rounding).
  - **(D32, owner: accepted)** the History link 24 px target at 375 is a deviation from the sketch (which stacks it
    under Move with no gap) because the axe gate enforces WCAG 2.5.8 target size.
  - a11y G4 `ag-peek-version` 375 (light, dark): page 454 px wide. **Cause, measured** (hiding subtrees one by one
    until the page fits): not a wide element — the runs table's body. A run with no version renders the screen-reader
    text "none" (`.sr-only`, `position: absolute`); the table's scroller (`.table-wrap`, `overflow-x: auto`) was not
    its containing block, so that 1 px text escaped the scroll at its cell's x (446 + 8 px padding = 454). The sketch
    has no such span at 375. **Fix:** `.table-wrap { position: relative }`, so every absolutely placed text inside a
    table scrolls with it (no visual change). A unit test cannot see layout; the e2e overflow check is the test (red
    before, green after). Measured after: page 375 px.
- The run was stopped at 762 / 1,512 (the turn's time box) with 8 failures, all listed above. Fixed (above), rebuilt,
  the 8 re-run: **8/8 passed**.
- **Full e2e, once, on `262fbed`'s build (`--workers=2`, 19.7 min): 1,404 passed, 1 failed, 105 skipped, 2 did not
  run.** The failure: `live.spec` "server stopped: Live updates paused …" — the page is blank (white) after the test
  kills its own Console, so `[data-live="paused"]` never appears; **reproduced** alone (`live.spec`, 2 passed, the
  same 1 failed). Not explained yet: open item for the next run (compare against `backup/7.3-before-tidy`'s base
  and the 7.2 merge; a blank page suggests a navigation to the dead server rather than a render). No earlier data
  point in this stage: the two earlier full runs were stopped before the `live` project.
- **`live.spec` "server stopped" — cause and fix.** Bisect first step: the same single test on `main` (4e9d072,
  the released 0.4.0 web, built and run with the bisect step script) **fails the same way** (`[data-live="paused"]`
  not found in 10 s), so it is not ours and the 7.3 range has no good end to bisect from. Captured at the moment the
  page "goes blank" (console, pageerror, navigations, failed requests, `[data-live]` and `<main>` every 0.5 s): **no
  page error, no navigation**; the agents read is not involved (the nav keeps Agents). Sequence: kill → the stream
  drops (`ERR_INCOMPLETE_CHUNKED_ENCODING`) and the in-flight runs refetch fails (`ERR_CONNECTION_REFUSED`) → the
  query goes to `error` → the page renders `v-else-if="q.isError"` (the problem block) *instead of* the kept rows, and
  the live line was gated on `!q.isError`, so `[data-live]` left the DOM; the failed-test screenshot was the white
  page between those states. Fix (test first, `components/runsKept.test.ts`, red 1 of 2): a failed refetch over a
  loaded list keeps the rows and the live line (the sketch's runs-live-lost state: rows kept, "Live updates paused…");
  the problem block stays for a first load with nothing to keep (`RunsPage.vue`, 2 lines). Scope: only the runs
  page; re-run: `live.spec` alone **5/5**; the specs that cover the runs page (`runs.spec`, runs G5/G6 shots, runs
  a11y) **100/100**. No second full e2e (the change does not leave the failing path).
- **Final gates on `65b7814`:** web vitest **39 files, 373 passed**; vue-tsc **0 errors** (app + node projects); vite
  build **0**; server (Node 24.24, `--maxWorkers=2`): `tsc` 0, vitest without the scheduler bench **98 files, 1,030
  passed**, `content-scheduler` **3 passed, 1 failed** (a warm p99 < 100 ms leg; failed twice, a different leg each
  time — 3 bad projects then 2 — at load average 10.5–11.9 with the other builder running; `console/server/src/content`
  and that test are unchanged from `main`; phase 6.2 recorded the same "3/1" under load); root `pnpm check` (Node
  24.12) **0: 74 files, 775 passed, 6 skipped**.

- **Owner re-run, idle machine (load ~3):** server `content-scheduler` 3 runs × 4/4 passed on `1767260`; the under-load 3/1 was the known timing leg (FOLLOW-UPS.md), not a 7.3 regression.

## CI review of PR #56: the runs table at 1280 (F17–F19, measured; not yet fixed)

- **F17 — runs table wider than its wrap at 1280: real, but the sketch has the same overflow.** Measured in
  Playwright (chromium, darwin fonts), `getBoundingClientRect` per `th`, wrap `clientWidth`/`scrollWidth`, same
  sample data on both sides:

  | State | Wrap | Table | Status | Started | Agent | Version | Duration | Cost | Tokens | Calls | Run | Session |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|
  | Sketch A1, all runs (`#/p/support-bot/runs`) | 1014 | **1199** | 212 | 96 | 244 | 72 | 81 | 155 | 71 | 62 | 89 | 118 |
  | Build, G5 `runs` | 1014 | **1179** | 204 | 96 | 244 | 72 | 74 | 155 | 65 | 62 | 89 | 118 |
  | Sketch A1, `?agent=refund-agent&ver=3` | 1014 | 1014 (fits) | 161 | 96 | 109 | 72 | 81 | 155 | 71 | 62 | 89 | 118 |
  | Build, `ag-runs-ver` (same filter) | 1014 | 1014 (fits) | 109 | 104 | 118 | 78 | 79 | 167 | 70 | 66 | 96 | 127 |

  Same font (system-ui 14 px), same 12 px cell padding, `table-layout: auto`, no min-widths except Version's 72 px
  (both). The width comes from the data, identically on both sides: Agent 244 = a 220 px `.trunc` cap filled by
  `escalation-router-with-extended…` + 24 padding; Status ~205 = the Error pill + an inline error code
  (`TOOL_ARGS_INVALID` / `PROVIDER_TIMEOUT`); Cost 155 = `$0.0524 + 2 unpriced`. The sketch shot the review quoted
  (`agents-a1-runs-ver-normal-1280-light.png`) is the *filtered* state (refund-agent v3: short names, one short
  error code), where both fit; the sketch's own unfiltered shot (`agents-a1-runs-normal-1280-light.png`) clips at
  "Ru…" exactly like the build. Without the Version column both are still 1107/1127 > 1014, which is why the
  released 0.4.0 already clipped Session at 1280. So matching the sketch's column widths cannot make the ten
  columns fit; fitting needs ≥ 165 px off on darwin (+ a margin for Linux's wider fonts, ~60 px), i.e. a change to
  the sketch's design (candidates: a smaller Agent cap, the error code truncated or on a second line, tighter cell
  padding at < 1440, or a narrower Cost cell). **Owner decision needed** before it is built (it becomes a D-numbered
  deviation from the sketch).
- **F18 — System "Ingest health per key" at 1280: real, both platforms, not from 7.3.** Full-resolution read of the
  Linux `system-1280-light` capture: nine columns (Project … Content refused (24 h), Last budget check); the last
  header shows as "Last budget chec…", cut by the table's right edge (no scrollbar in a still shot). Same on the
  darwin baseline and `system-b-410`. A phase 5/6 table; not measured or fixed yet.
- **F19 — `ag-move-1280-dark`, Linux: not real.** At full resolution the magenta block is the G5 mask over the
  "Now" value (`[data-move-now]`); the dialog's right edge has its margin, and nothing crosses it.
- Checked and clean (Linux vs darwin, 79 desktop pairs read four to a sheet): every other capture shows no
  clipping beyond intended "…" truncation. Expected, not findings: tables cut by an open drawer (content-model,
  content-tool, run-peek-featured, session, trace-span).
- Nothing re-minted, no baseline changed or deleted in this round (no CSS change yet).

## D33 / F17 / F18 fixed (owner ruling on F17)

- **D33 (owner-approved deviation from the sketch; reason: all ten runs columns must fit at 1280 on Mac and
  Linux).** (a) the runs table's agent cap 220 → **112 px** (the owner's ~140 left only 35 px spare on darwin, so it
  was tightened in the same spirit to reach the 60 px Linux margin; the full name stays in the title; the cap also
  applies below 1024 px, where it was 132); (b) the error code moved under the status pill, on its own line, only on
  error rows (those rows grow from 32 to ~44 px); (c) the cost's "+ N unpriced" is the compact muted "+N" (as the
  trace already used), with "N unpriced calls: model calls without a price, not included in the cost" in the title
  and "+ N unpriced calls" as screen-reader text.
- **F18 fix:** the key-health table's three long headers break onto two lines ("Dropped / by app", "Content refused /
  (24 h)", "Last budget / check"; same words, bottom-aligned).
- **Measurements, 1280, darwin chromium, G5 sample data** (`e2e/fit.spec.ts`: wrap `clientWidth`, `scrollWidth`, and
  the table's natural max-content width; asserts no scroll everywhere and ≥ 60 px spare on darwin; red before: 3/3
  failed, then green):

  | Table | Wrap | Before (natural / scroll) | After (natural / scroll) | Spare after |
  |---|---|---|---|---|
  | Runs (G5 `runs`, all runs) | 1014 | 1179 / 1179 | **951** / 1014 | 63 |
  | Runs under the run peek | 1014 | 1179 / 1179 | **951** / 1014 | 63 |
  | System · Ingest health per key | 1014 | 1003 / 1014 (clipped on Linux) | **876** / 1014 | 138 |
  | System · Jobs / Unknown events | 1014 | 864 / 414 | 857 / 398 | ≥ 157 |

  Runs columns after: Status 140 (was 204), Started 96, Agent 136 (244), Version 72, Duration 74, Cost 99 (155),
  Tokens 65, Calls 62, Run 89, Session 118. Key health after: Dropped 74 (116), Content refused 118 (157), Last budget
  check 93 (131).
- **Vision before/after** (runs-1280-light, system-1280-light): before, nine headers with Run cut at the edge and no
  Session; after, all ten with Run and Session whole, the code under the Error pill, "escalation-rout…", "$0.0860 +1";
  key health with all nine headers whole, the three two-line headers bottom-aligned; no overlap or clipping added.
- **Changed darwin G5 baselines (12), each explained:** runs-1280-{light,dark}, runs-b-hard-banner-1280-{light,dark},
  runs-b-soft-banner-1280-light, run-peek-featured-1280-{light,dark}, peek-delete-run-1280-light (the runs rows:
  D33 a–c), runs-375-light (the same rows at 375: the error code line, "+N", the 112 px cap), system-1280-{light,dark},
  system-b-410-1280-light (key-health headers, F18). Unchanged: ag-runs-ver (no error code, no unpriced, short
  names), the trace (it already used the compact cost; the space became a margin of the same width). **Linux twins
  deleted:** runs-375-light only; the other eleven had already been dropped in the earlier linux clean-up commit. No
  linux file added.
- **Gates:** vue-tsc 0 (both projects); web vitest **40 files, 377 passed** (new: `runCells.test.ts`, CostCell compact,
  key-health headers; two monitoring expectations updated to the compact cost); vite build 0; e2e (no full run):
  `fit`, `runs`, `monitor`, `trace`, `system`, `project-content` **50/50**; G4 a11y + G5 + G6 for runs, run peek,
  peek, system, trace, content and session screens, and `content.spec` **365/365**.
