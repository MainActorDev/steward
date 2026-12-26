# Steward Console — phase 2 UI sketch round

Phase 2 of `plans/20261216T045901Z-butler-console-v1-plan.md` (§3.2: "Pick the Console's look and navigation"; §7: the shell and navigation for every G1–G8 destination, and phase 3's screens in detail with their empty, loading and error states). Greenfield path of the `ui-design-system` skill: screen contract → two candidate token sheets → two variants, each rendered only from its own sheet → one recommendation. **The owner picks**; the picked sheet then becomes the repo's `DESIGN.md` and the picked variant is built 1:1 in phase 3 (Vue 3, Tailwind v4, shadcn-vue over Reka UI, TanStack Table).

Open `variant-a.html` or `variant-b.html` directly in a browser (no server, no network). The dashed strip at the top is a sketch control, not part of the design: pick any screen, its state (normal / empty / loading / error, plus screen-specific ones such as "abandoned run", "degraded", "409 last admin"), light or dark, the role (admin / member / logins off), and whether the not-yet-built destinations show.

## Files

| File | What |
|---|---|
| `screen-contract.md` | Every screen: the user's task, the data with the server's real field names, the primary action, and its states (empty, loading, error, partial, member vs admin, long values). |
| `design-a.DESIGN.md`, `design-b.DESIGN.md` | The two candidate token sheets (Google DESIGN.md format, alpha). Same role names, different values; light and dark. |
| `contrast.md` | WCAG 2.2 ratios of every text/surface and non-text pair of both sheets (128 pairs each, all pass). |
| `variant-a.html`, `variant-b.html` | The clickable variants. Self-contained: inline CSS and JS, system fonts, no CDN. Generated; don't edit. |
| `src/` | Sources of the variants: `data.js` (sample data), `core.js` (state, formatters, icons, dialogs), `blocks.js` + `admin.js` (screen content shared by both), `base.css` (components), `variant-a.*` / `variant-b.*` (shell and layouts). |
| `build.mjs` | `node build.mjs` turns each sheet into CSS custom properties through `@google/design.md@0.5.0 export --format dtcg` and inlines everything. It fails if a colour literal appears outside the generated token block. |
| `tools/contrast.mjs`, `tools/drill.mjs`, `tools/interact.mjs` | Contrast table from a sheet; the layout drill and the interaction drill (below). |
| `drill-results.json`, `shots/` | The last drill's numbers and screenshots. |

## The two variants

Both use the same screens, data and component set (button, input, select, combobox, badge, table, tabs, dialog, sheet, dropdown, tooltip, skeleton, alert, a span treegrid, one SVG bar chart), so the pick is about **grammar and tokens**, not about scope.

| | **A · "Slate ledger"** (sidebar + dense tables + drawers) | **B · "Stone workbench"** (top bar + project-first + split-pane trace) |
|---|---|---|
| Shell | Left sidebar (232 px): project switcher on top, then Monitor / Control / Admin groups; below 1024 px an off-canvas drawer opened from a 48 px top bar | 52 px top bar: brand / project switcher as a breadcrumb / Settings, theme, account; under it a tab strip of the project's pages (scrolls with an edge fade below 1024 px) |
| Where admin lives | In the same sidebar (Admin group) | A separate Settings area with its own sub-navigation; a project's keys are also its "Settings" tab |
| Home | The last project's Runs | "All projects": one row per project with runs and errors in 24 h, running now, cost this month (+ unpriced), last event |
| Runs list | 32 px rows; "Running now" is a pinned row group at the top of the same table; a row opens a **drawer** (peek) with summary and "Open trace" | 40 px rows; "Running now" is its own panel above the filters; a row opens the **run page** |
| Trace | Treegrid with a waterfall column; span detail in a fixed right panel at ≥ 1440 px, a right drawer below | **Resizable split** (tree with inline duration · cost and a waterfall column │ detail), keyboard-resizable; stacks below 1024 px |
| Sessions | Table; a session opens in a drawer | Table; a session is its own page with KPIs and its runs |
| Tokens | Cool slate neutrals, blue accent, radius 4, 14 px sans with tabular figures, density compact | Warm stone neutrals (off-white page, white panels), violet accent (no clash with any status hue), radius 6/8, numerals in mono, headings 28 px, density default |
| Mainstream reference | Grafana / Sentry / Linear-style sidebar consoles | Vercel / Langfuse-style project top bar with tabs |

Measured at 1280 × 800, light, Runs list (from `drill-results.json`): A shows **15** finished runs above the fold, B **9** (A 11 vs B 7 at 760 × 800; A 9 vs B 5 at 375 × 812). In both the title, filters, table header and the first three finished rows are inside the window at every tested width. Columns run Status, Started, Agent, Duration, Cost, Tokens, Calls, Run, Session, so at 760 px the cost is still visible (A shows up to Tokens, B up to Cost) and the ids scroll inside the table.

## Trade-offs

| Variant | Strengths | Weaknesses | Build cost (shadcn-vue / TanStack terms) | Risks |
|---|---|---|---|---|
| **A** | All 12 destinations (4 monitor, 4 later, 4 admin) visible at every width without hidden items; ~65 % more runs per screen; triage without leaving the list (peek drawer); one place for every page | Span detail covers the waterfall at 1280–1439 px (a common laptop width); dense rows are small touch targets on phones (≥ 24 px, meets WCAG 2.5.8, below 44); on phones the span treegrid scrolls sideways (B's two-column tree fits); cross-project status needs a click per project | Lowest: the shell is the stock `Sidebar` block (`collapsible="offcanvas"`, its own mobile `Sheet`); switcher = `Popover` + `Command`; peek and narrow span detail = `Sheet side="right"`; runs = one TanStack `DataTable` with a second `tbody` for the running group; trace = TanStack `getExpandedRowModel` over `subRows` + a waterfall cell (new composite, needed by both variants) | Drawer-over-content at 1280 may push people to maximise the window; the "Running now" group inside the table needs care so live updates don't shift rows under the pointer |
| **B** | Trace reads best: tree and detail side by side at 1280 and resizable; project-first home answers "is anything wrong anywhere" across ~10 projects; calmer type and spacing; admin separated from monitoring | Tab strip grows with every later phase (9 tabs now; below 1024 px some sit behind a scroll); fewer runs per screen; two routes to a project's keys (project Settings tab and global Settings); the home page needs a read the server doesn't have | Medium: top bar, breadcrumb switcher and route-link tab strip are custom (shadcn-vue `Tabs` are for panels, not routes); trace split = `ResizablePanelGroup` / `ResizablePanel` / `ResizableHandle` (Reka `Splitter`); settings layout custom but small; **new server read** for the home (per-project 24 h counts and month-to-date cost, one aggregate query) | The home's aggregate must stay inside Q2's 300 ms; a crowded tab strip in phases 5–8 (would need an overflow "More" menu, not drawn); 40 px rows fit fewer runs, so people page more |

## Recommendation

**Variant A**, with sheet A. The Console's main jobs are scanning many runs and moving between many destinations: A fits every G1–G8 destination in the navigation at every width without hiding any, shows about 65 % more runs per screen (15 vs 9 at 1280 × 800), and its shell is a stock shadcn-vue block, so phase 3 spends its effort on the span treegrid instead of chrome. Its weak spot is the trace at 1280–1439 px, where the span detail opens as a drawer over the waterfall. If that matters more than the navigation, either pick B, or ask for a drawn "A with B's resizable trace split" rung before the build (it is not recommended here because it isn't drawn).

What would change this: if the owner mostly reads one trace at a time on a laptop, B's split wins; if they run more than ~10 projects and want a cross-project glance first, B's home wins.

## Decision on not-yet-built destinations

The sketch shows Approvals (G5), Budgets (G4), Agents (G6) and Evals (G7) **present but marked "Later"**, each opening a placeholder that says what will be there and in which phase; Run content (G3) is a "Content · Later" tab in the span detail and a "Later" box on the project page, together with the OTLP endpoint and serve keys (G8). Turn "Later items" off in the strip to see the phase 3 build. **The phase 3 build hides them**, with one nav registry where each phase switches its entry on. Why: the sketch must prove every slot fits now (plan §7), but a shipped entry that leads nowhere is a dead end for people installing the Console.

## Contrast (WCAG 2.2 AA)

Computed from the sheets (`tools/contrast.mjs`; full table in `contrast.md`), and measured again in the rendered DOM by the drill (minimum per element type over six screens).

| Pair (sheet) | A light | A dark | B light | B dark |
|---|---:|---:|---:|---:|
| text-primary on surface-default | 17.85 | 16.30 | 16.74 | 16.03 |
| text-primary on surface-raised | 17.85 | 13.35 | 17.49 | 13.90 |
| text-secondary on surface-default | 7.58 | 8.40 | 7.30 | 8.06 |
| text-secondary on surface-sunken | 6.92 | 9.50 | 6.99 | 9.10 |
| text-secondary on surface-selected | 6.96 | 6.92 | 6.96 | 7.02 |
| text-link on surface-default | 6.70 | 9.90 | 6.80 | 9.47 |
| accent-on on accent-solid (primary button) | 5.17 | 7.93 | 7.10 | 6.43 |
| accent-text on accent-subtle (active nav) | 5.49 | 8.15 | 5.98 | 8.25 |
| status-success-text on its bg | 5.21 | 9.94 | 4.79 | 10.62 |
| status-warning-text on its bg | 4.84 | 10.68 | 4.84 | 10.68 |
| status-danger-text on its bg | 5.91 | 8.51 | 5.91 | 8.51 |
| status-info-text on its bg | 5.57 | 8.32 | 5.57 | 8.32 |
| "unpriced" (status-warning-text) on surface-raised | 5.02 | 10.15 | 5.02 | 10.52 |
| danger button text on status-danger-solid | 4.83 | 4.74 | 4.62 | 4.65 |
| border-strong on surface-default (non-text, ≥ 3) | 4.76 | 5.16 | 4.59 | 4.68 |
| border-focus on surface-default (focus ring, ≥ 3) | 5.17 | 7.02 | 5.46 | 6.43 |
| lowest data-viz colour on surface-raised (≥ 3) | 4.76 | 5.52 | 4.80 | 5.57 |
| lowest status-solid on surface-default (≥ 3) | 3.19 | 4.74 | 3.05 | 4.65 |
| **lowest text pair overall** | **4.84** | **6.89** | **4.79** | **6.43** |
| **lowest in the rendered DOM (drill)** | **4.84** | **6.89** | **4.79** | **6.43** |

Lint: `npx @google/design.md@0.5.0 lint` → **0 errors** on both sheets, 0 contrast warnings on the 32 component pairs each sheet declares, and 40 `orphaned-tokens` warnings each (roles the sketch CSS uses but no `components:` entry of the sheet references, e.g. borders, data-viz, scrim). The linter only knows the sheet's own components, so those warnings stay until the phase 3 mapping block exists.

## Verification

`tools/drill.mjs` in headless Chrome over `file://`, every combination of variant × width (1600 × 1000, 1280 × 800, 760 × 800, 375 × 812) × theme (light, dark), and on each: every screen × every state × admin, plus member and logins-off on the normal state. Results are in `drill-results.json`.

| Check | Result |
|---|---|
| Page errors | 0 |
| Horizontal overflow: page `scrollWidth` > window, or any visible element past the window edge outside a scroll container (tables and code blocks scroll inside their own box) | **0 of 1,816** screen × state × role × width × theme combinations |
| Runs list above the fold (title, filters, table header, first 3 finished rows inside the window) | pass at all 4 widths, both themes, both variants |
| Focus visible: 14 Tab stops on the Runs page at 1280 and 375; each draws a ≥ 2 px solid outline in `border-focus` (the search field draws it on its wrapper) | pass, both variants, both themes |
| Text contrast in the DOM (table above, last row) | every measured element ≥ 4.5 |
| Colour literals outside the generated token block | 0 (`build.mjs` refuses to build otherwise) |
| Interactions through the page's own handlers (`tools/interact.mjs`, 1280 and 375): status chip filters and writes the URL; A's row → drawer, Esc closes; B's row → run page; Next error; collapse a sub-run; arrow + Enter select a span; B's splitter resizes by keyboard; switcher filters and navigates; key shown once; member sees no create / revoke / delete / user actions; theme switch; Later items marked and hideable; A's sidebar drawer at 375 opens and closes with Esc | **33 / 33 pass**, 0 page errors |

Screenshots in `shots/` (`<variant>-<screen>-<width>-<theme>.png`): Runs and trace at every width and theme; the other screens at 1280 in both themes; usage, project, system and sign-in at 375; and runs empty / loading / error, abandoned trace, degraded System, "key just created" and the member view of Users at 1280. 102 PNGs, quantised with `pngquant` (not downscaled), 3.1 MB in total. Every vision claim checked against the shots was settled with DOM rects (e.g. "the drawer covers the table" is by design; "a table is clipped at 375" is the table's own horizontal scroll).

Not checked: widths below 375 px, `forced-colors` / high contrast, a screen reader, 200 % zoom, RTL. Automated checks are a floor, not proof of accessibility.

## What the sketch cannot show, and proposals

- **Live behaviour is simulated**: running runs' elapsed time ticks and "updated N s ago" counts, but there is no SSE; "Live updates paused / Reconnect" is a state in the strip.
- **Later destinations** are placeholders by decision (above); Run content (G3) is only a tab label.
- **Reads that don't exist yet** (runs, trace, sessions, errors, usage, System) use the column names of `spans`, `usage`, `job_runs` and `project_keys`; their response shapes in `screen-contract.md` are marked *proposed* for stage 3.1. B's home needs one more read (per-project summary).
- **Proposals** (invented here; each needs the owner's yes): A's run peek drawer; B's All projects home; "Running now" as a group (A) or panel (B); the Errors grouping by (kind, tool/model, `error_code`) with a derived `ABANDONED` group; "Next error" in the trace; per-key ingest health on the project page; System page banners and their wording; "Reset password" in the user menu showing the CLI command (resets are CLI-only on the server); audit filters by action and actor (in the contract, not drawn).
- **Charts library** (plan §6 left it to this round): proposal = no library in phase 3. The only chart is one stacked bar chart, drawn here as plain SVG from data-viz tokens; revisit at G7 when eval trends need line charts.
- Clipboard copy may be blocked on `file://`; the toast still says "Copied". Dialogs move focus in and back out but do not trap it (the build gets that from Reka `Dialog`).

## Open questions for the owner

**Decision (owner, 2026-12-18): variant A, with token sheet A.** Variant A is now the spec for phase 3, built 1:1 including its chrome; everything it draws counts as accepted, including the run peek drawer, Errors grouping, "Next error", per-key ingest health, System banners and the "Reset password" CLI hint. B-only items (All projects home, the split-pane trace, the tab strip) are dropped. Audit filters are in the contract but not drawn, so they aren't built unless the owner asks. Questions 2 and 3 below were not answered separately, so the build follows their suggested answers: later destinations hidden, plain SVG charts. The owner can still reverse either.

1. **A or B?** Suggested: A (above). If you want B's resizable trace inside A's shell, say so and an "A2" rung gets drawn and drilled before the build.
2. **Later destinations in the phase 3 build: hidden until their phase ships?** Suggested: yes, hidden; the nav registry switches each one on.
3. **Charts: plain SVG components in phase 3, no chart dependency?** Suggested: yes; reconsider at G7.

## Rebuild and re-check

```bash
cd sketches/console
node build.mjs                      # needs npx (pulls @google/design.md@0.5.0)
node tools/contrast.mjs design-a.DESIGN.md
npx @google/design.md@0.5.0 lint design-a.DESIGN.md
# from a directory where playwright-core is installed:
CHROME_PATH=<chrome binary> node <repo>/sketches/console/tools/drill.mjs <repo>/sketches/console --shots
```

---

# Phase 4 round: run content (G3), variants A1 and A2

Stage 4.0 of `plans/20261219T000000Z-butler-console-v1-phase-4-plan.md` (§10; screens §13, journeys §18, routes §9; owner approval under §20: **Q1 = yes**, "Delete all content" on the project page is drawn; **Q2 = no**, nothing is drawn for content-read audit). The content screens are added to **sketch A itself** (`variant-a.html`), in its chrome and grammar; the two variants sit behind the strip's new **Content** switch (`A1 transcript` / `A2 compact`, URL `?v4=a1|a2`). The strip's Screen list has a "Run content (phase 4)" group, and the State list has the content states of each screen. **The owner picks A1 or A2**; the pick gates stage 4.3.

## What changed in sketch A's source

| File | Change |
|---|---|
| `build.mjs` | Variant A now reads the repo's `DESIGN.md` (the live contract of `console/web`: sheet A plus the owner-approved `border-control`), not `design-a.DESIGN.md`, and adds `src/content.*`. Variant B still reads `design-b.DESIGN.md`. The build also refuses a literal `</script>` in the inlined JS. |
| `src/content.js`, `src/content.css` | Everything this round draws (A only). |
| `src/core.js`, `src/admin.js`, `src/variant-a.js` | Guarded hooks only (`B.peekContentBox`, `B.projectContentSection`, `B.systemExtraBanners`, key-health column, audit words); variant B's output is unchanged apart from one sample number. |
| `src/data.js` | `fetch_transcript` returns 210,311 bytes (the cut item). |
| sheet A amendment | Text inputs, selects, textareas and search fields draw `border-control` (as `console/web` does since the field-border fix); measured ≥ 4.34:1 light, ≥ 3.07:1 dark on every rendered control. |
| fix | Audit table: the What cell ran past its 280 px cap since phase 2 (`project_updated` 287 px); the new `redaction_rules_changed` needs 340 px, so that cell is no longer capped. |

## The two variants

| | **A1 transcript** (recommended) | **A2 compact** |
|---|---|---|
| Idea | Read a call the way it was a conversation: role blocks (System, User, Assistant, Tool result), text shown, tool calls under the assistant's text; a tool call is two labelled blocks, Arguments and Result. | Scan a call as a list: one 32 px row per stored item (role or kind, the start of the text, redactions, size) that expands in place; "Expand all". |
| Rules editor | Rule form inline, under the rules table | Rule form in a dialog per rule |
| Mainstream reference | Langfuse / LangSmith trace "messages" view, ChatGPT-style role blocks | Chrome DevTools Network / Sentry breadcrumbs rows that expand |
| Shared by both | Content-tab states, prefix line, marks, run peek and session boxes, delete dialogs, project section (switch, retention, rules table, failure banner, snippet), danger zone with "Delete all run content", System banner and key-health column, audit words |

## Measured comparison

Items whose header is inside the visible drawer or panel without scrolling (`tools/drill-content.mjs`, light; "whole" = the full item visible). The plan's row is the 1280 × 800 one; its reverse condition is **A1 showing fewer than 3 items for a first call with 40 messages**.

| Case | Width | A1 transcript | A2 compact |
|---|---|---:|---:|
| First call with 40 messages + reply (41 items) | 1600 × 1000 (panel) | 4 (3 whole) | 18 |
| | **1280 × 800 (drawer)** | **4 (4 whole)** | **17** |
| | 760 × 800 (drawer) | 4 | 17 |
| | 375 × 812 (full-width drawer) | 3 | 15 |
| Typical call: 2 new messages + reply (3 items) | 1600 / 1280 / 760 / 375 | 3 (2 whole) | 3 (3 whole) |
| Model call: 1 new message + reply, history stored with another run | all four | 2 | 2 |
| Failed tool call: Arguments + Result | all four | 2, both open | 2, both closed |
| Rule form with `RULE_TOO_SLOW` at 1280 × 800 | | inline, the page scrolls to it | dialog over the page |

What the numbers mean: on typical calls (the plan's p11 figure is ≈ 2.5 new messages per call) both show every item at every width, and only A1 shows their text without a click. A2 wins only on first calls with long histories (17 vs 4 rows), where A1's 240 px bounded blocks still keep 4 items in view, above the reverse condition. A2's rows also hide the error text of a failed tool result, the cut note and the U+FFFD characters until a click (its rows carry "Error", "Cut", "N redacted" and "N replaced" so the facts are not lost).

**Contrast** (WCAG 2.2, measured in the rendered DOM at 1280 over every content screen and state, admin): lowest text pair **4.83:1 light** (danger button; the redaction mark and warning callouts 4.84) and **4.74:1 dark** (danger button); every form-control and switch boundary **≥ 4.34:1 light** (A1, 47 controls; A2 4.76, 28 controls) and **≥ 3.07:1 dark**. Same tokens in both variants, so contrast does not separate them. No filled element of the dark content screens is lighter than luminance 0.45 (DOM sweep).

## Recommendation

**A1 transcript**, as the plan recommends (§10.2 item 5). With D16 most model spans hold one to three new messages and a tool span holds two items; A1 shows all of them with their text at every width, which is what journey 2 needs (the failed tool's error and the `[REDACTED:api_key]` are on screen as soon as the tab opens). Its weak case, a run's first call with a long history, still shows **4 items at 1280 × 800**, above the plan's threshold of 3, and "Load more" pages calls longer than 200 items. **The recommendation reverses** if A1 showed fewer than 3 items in that case (it does not), or if the owner mostly reads long first calls and wants the overview first, in which case A2 is the better grammar. The two rule editors are independent of the Content tab: "A1 tab with A2's rule dialog" is a valid pick.

## Screens and states drawn

- **Content tab** (model and tool spans; Details | Content APG tablist): shown; stored-then-off; prefix "12 earlier messages of this session were stored with another run. Open them"; tool calls in an assistant message; failed tool result; `[REDACTED:api_key]`, `[REDACTED:card]`, `[REDACTED:rule:customer_no]`, `[REDACTED:rule:internal_host]` as marks; `[image: bank-statement.png]`; cut item ("Showing the first 65 KB of 210 KB"); long item scrolling; U+FFFD with count; hostile text (`<script>`, `<img onerror>`) as text; Load more; off; none (and a denied call); expired; deleted by; loading; error; member (no delete). The Details tab's error callout shows the first line of the stored result (13.2-6a).
- **Run peek** "Run content" box (sketch A's peek had no "Later" box; this box is new) and **session drawer** box, with Delete content; **delete dialogs** for a run (type the run id) and a session (type the session id), each with counts and "Backups keep deleted content for up to 14 days".
- **Project page "Run content"** (replaces the "Later · G3" box): switch with its consequences and a confirm, Keep content days (inline `RETENTION_CONTENT_TOO_LONG`), rules table with reorder, add / edit / remove, Test on a sample, the "Never put a real secret in a rule" callout, inline `RULE_TOO_SLOW`, the failure banner naming rule `order_ref` with its 24 h counts (9 timed out, 3 waited, 2 over budget), the app snippet; **danger zone** "Delete all run content" (18,204 items from 2,310 runs, 96 MB; type the project id; audited; backups line; content sent again is refused).
- **System**: "Redaction is limited for project support-bot" banner and the "Content refused (24 h)" key-health column. **Audit**: the three new action words.

## Proposals (invented in this round; each needs the owner's yes with the pick)

1. The "Run content" box in the run peek (counts, kept-until date, Delete content), and "Delete run content" in the Content tab's meta line as the trace's entry point (journey 3).
2. "Test a rule" on a sample (needs `POST …/redaction-rules/test` in 4.3; drop it and the route is not built).
3. Rule order changed with move up / move down buttons (no drag).
4. A confirm dialog on both directions of the content switch.
5. The "Timed out" pill on the failing rule's row and "N content items refused" in the project's key health.
6. A2's "Expand all".
7. All copy in `screen-contract.md` §17 is new wording.

## Verification

`tools/drill-content.mjs` (headless Chrome over `file://`; 2 variants × 1600 / 1280 / 760 / 375 × light / dark; every screen × state × admin, plus member and logins off): **752 sweeps, 0 horizontal overflow, 0 clipped structural boxes, 0 page errors**; **42 / 42 interactions** through the page's own handlers (tab arrows and Home/End, no Content tab on run spans, marks named and hostile text inert, run delete: disabled until the id matches then the tab shows "Deleted by", the 14-day backups line, the purge dialog's counts and project id, the switch asks first, A1 inline form vs A2 dialog, A2 row expands, Load more 200 → 260, member sees no delete / edit / purge and a disabled switch). Every shot was vision-checked; claims were settled in the DOM (dark "light fills": 0 by luminance sweep; "low contrast": measured above).

Shots (`shots/`, quantised to 256 colours with ImageMagick; `shots/a4-index.html` shows every pair): `a4-a1-*` and `a4-a2-*` per variant, `a4-shared-*` for screens both draw the same way, and side-by-side compare sheets `a4-compare-*` (Content tab: model call 1280 light and dark, 1600, 760, 375; first call with 40 messages at 1280, 760, 375; typical call; failed tool call; project rule form with the 400s at 1280; project section at 375).

Not checked: a screen reader, 200 % zoom, `forced-colors`, widths below 375 px. Not drawn (plan §10.2): a run-level conversation page, content search, content in lists, per-key content counters, a content-viewed audit (Q2 = no).

## Pick (owner)

**Decision (owner, 2026-12-19): A1 transcript.** A1 is the spec for stage 4.3, built 1:1 including its chrome and its inline rule form. The secondary questions were not answered separately, so their defaults apply (reversible): proposals 1–5 and 7 are kept as A1 draws them (incl. "Test a rule", so 4.3 builds `POST …/redaction-rules/test`); proposal 6 ("Expand all") is A2-only and is dropped with A2.

```bash
cd sketches/console && node build.mjs
PW_CORE=<playwright-core/index.mjs> CHROME_PATH=<chrome> node tools/drill-content.mjs "$PWD" --shots
PW_CORE=<playwright-core/index.mjs> CHROME_PATH=<chrome> node tools/compare-content.mjs "$PWD"
```

# Phase 5 budgets round (G4), variants B1 and B2

Stage 5.0 of `plans/20261221T152000Z-butler-console-v1-phase-5-plan.md` (§11, §11.1, §8b). Drawn inside sketch A (`src/budgets.js`, `src/budgets.css`; guarded hooks in `core.js` (mock keys `v5`, `x5`) and `variant-a.js` (`B.navItem`, `B.navBadge`, `B.budgetsPage`, `B.projectBanner`)), switch **Budgets** in the strip (`?v5=b1|b2`).

**The layout question:** where the month-to-date meter, alerts, limits, webhook and delivery log live. **B1 Budgets page**: a project-level page under Control (the "Budgets · Later" nav item becomes real). **B2 project section**: a "Budget and alerts" section on the project's admin page after Run content; no nav item. It matters because spend is read by members day to day while limits and webhooks are set rarely by admins.

## Measured (`tools/drill-budgets.mjs`, `drill-budgets-results.json`)

| | B1 page | B2 section |
|---|---:|---:|
| Meter's document y at 1280 × 800 (and 1600 × 1000) | **207 px** (above the fold) | **1,613 px** (2 screens down) |
| at 760 / 375 | 303 / 453 | 1,884 / 2,274 |
| Page height at 1280 | 1,086 | 2,802 |
| Clicks from Runs to the meter | 1 (nav) | 2 (Projects & keys → project) or the banner link |
| Nav items | +1 | 0 |

432 sweeps (2 variants × 1600/1280/760/375 × light/dark × 17 budget states + member + runs banners, peek/trace "stopped", System rows): **0 horizontal overflow, 0 clipped boxes, 0 page errors**.

**Contrast and axe (review round).** Money on the budget screens uses sketch A's cost formatter (`C.usd`, as Usage and the run pages: `$41.28`); the 6-decimal values of §6.3 are wire format only (shown in the title). Meter, WCAG 2.2 1.4.11 measured in the DOM at 1280: fill vs track **4.41:1 light** (was 2.91 with `status-warning-solid`; the light soft fill now takes `status-warning-text`), **5.36:1 dark**; threshold ticks vs track **16.3 / 18.41**; tick vs the fill under it 3.56–3.7 light, 1.96–3.44 dark, so each tick carries a 2 px surface halo: halo vs fill **4.83 light / 3.89 dark**. axe-core 4.14 (WCAG 2.0–2.2 A/AA + best practice, strip excluded), 56 runs over the key states: the only finding from this round (`heading-order`, B1's h3 under the page h1) is fixed; what remains belongs to sketch A's existing chrome, not these screens (`label-content-name-mismatch` on the project switcher button, `aria-allowed-role` on the run peek drawer, `empty-table-header` on the trace's waterfall column; `scrollable-region-focusable` on System's `#main` was not separated from the earlier chrome). The meter is markers on the bar plus a legend row (Spent · Soft · Hard), no axis labels; over the hard limit the bar is full in danger colour and the scale (1.25 × the highest limit) keeps the hard marker at 80 %. Tables stay in sketch A's `.table-wrap` horizontal-scroll region; like console/web's `v-scroll-focus`, a wrap that scrolls becomes a Tab stop (at 375: alerts 438 > 349 px and deliveries 567 > 349 px, both `tabindex=0`).

## Recommendation

**B1 Budgets page**: the meter is above the fold for everyone, the banners' "Change limits" goes to one obvious place, and sketch A already reserved the nav slot. **Reverses if** the owner wants every per-project setting in one admin place and reads spend mostly from the banners and Usage, accepting the meter ~1,600 px down the project page.

## Extras (drawn behind the strip's Extras ticks, `?x5=…`; each needs the owner's yes)

1. **Send test webhook** (OQ2 yes in principle; R16 route).
2. **Nav warn/danger dot** on Budgets (B1 only: B2 has no nav item).
3. **Dismiss the soft banner for this month.**
4. **"Last budget check"** column on key health (needs §7's optional column).

States drawn: no budget, under soft, over soft, over hard (calls stopped), unpriced share, month just started, limits soft > hard and saved, member read-only, webhook none / set / disabled by 410 / secret key not set, URL refused and saving dialogs, secret reveal once, rotate confirm, deliveries rows (test rows only with the "Send test" extra, labelled Test) / retrying with next attempt / failed 3/3 / empty / Load more, run stopped (peek, trace banner, denied model span), soft and hard banners, System rows (key set / not set / unknown key id, sender jobs off, 24 h counts, failing and 410 banners).

Shots: `shots/a5-b1-*`, `shots/a5-b2-*`, compare sheets `shots/a5-compare-*`.

## Pick (owner)

**Decision (owner, 2026-12-21): B1 Budgets page.** B1 is the spec for stage 5.3, built 1:1 including its chrome: "Budgets" becomes a real nav item under Control and the project admin page gets nothing new. B2 (the "Budget and alerts" project section) is dropped. Each extra was answered separately:

| # | Extra | Answer | Consequence |
|---|---|---|---|
| 1 | **Send test webhook** | **yes** | 5.2 builds `POST /api/projects/:id/webhook/test` (R16: admin, audited `webhook_tested`, 1 per 10 s per project, `budget.test` payload, never an alert row); test rows appear in Deliveries labelled Test. |
| 2 | **Nav warn/danger dot** on Budgets | **no** | not built; the strip still draws it when ticked, marked "declined". |
| 3 | **Dismiss the soft banner for this month** | **yes** | the soft banner gets "Dismiss for this month", stored per browser (`screen-contract.md` §18.5); the hard banner stays undismissable. |
| 4 | **"Last budget check"** column on key health | **yes** | 5.2 adds `project_keys.last_budget_check_at` (§7's optional column, written at most once per minute per key). |

The sketch now opens on the pick: `variant-a.html` defaults to `v5=b1` and `x5=test,dismiss,check` (an empty `?x5=` shows every extra off). The measured numbers above were taken with every extra off and were not re-measured with the picked extras on. The contract for the picked screens is `screen-contract.md` §18.

```bash
cd sketches/console && node build.mjs
PW_CORE=<playwright-core/index.mjs> node tools/drill-budgets.mjs "$PWD" --shots
PW_CORE=<playwright-core/index.mjs> node tools/compare-budgets.mjs "$PWD"
```

# Phase 6 approvals round (G5), variants A1 and A2

Stage 6.0 of `plans/20261222T101016Z-butler-console-v1-phase-6-plan.md` (§11, §11.1). Drawn inside sketch A (`src/approvals.js`, `src/approvals.css`; guarded hooks in `core.js` (mock keys `v6`, `x6`) and `variant-a.js` (`B.approvalsPage`)), switch **Approvals** in the strip (`?v6=a1|a2`). "Approvals" is a real nav item under Control in both variants.

**The question:** how an admin opens a waiting tool call and decides it.

- **A1 list + right drawer.** The inbox is a dense list; clicking a row opens the call in a right drawer with the run peek's grammar (facts, verbatim arguments, actions). **Approve opens a confirm dialog** ("Approve issue_refund? … 0:48 left", Cancel ghost / Approve primary).
- **A2 rows expand in place.** A twisty opens the call inside the table (the trace's twisty grammar), pushing the rows below down. **Approve is one click** with a busy state and an inline result ("Approved issue_refund").

Both variants share everything else: Deny (optional reason, 500-character counter) and Edit arguments (JSON textarea; invalid JSON, not an object, over 64 KiB, secret pattern errors; disabled with its reason on redacted or cut arguments) are dialogs; the Waiting list (soonest expiry first) and History (newest first, Load more) are stacked on one page; the "App not waiting" pill and line (core state 3a); the run page and peek notes; System's "Approval long-polls" section; the webhook event checkboxes on Budgets.

## Measured (`tools/drill-approvals.mjs`, `drill-approvals-results.json`)

| | A1 drawer | A2 inline |
|---|---:|---:|
| Waiting rows fully visible at 1280 × 800, list only (sample has 4) | **4 of 4** | **4 of 4** |
| … with the first row opened | 4 of 4, none under the drawer | 4 of 4 |
| … at 760 / 375 with the first row opened | 4 behind the drawer (0 uncovered) | 4 / **1** of 4 |
| History heading's document y at 1280, list only / row opened | 394 / **394** | 394 / **634** |
| … at 375, row opened | 639 | 908 |
| Page height at 1280 / 375, row opened | 804 / 1,050 | 1,045 / 1,319 |
| Arguments and Approve in the first viewport when opened (1280, 760, 375) | yes | yes |
| Clicks from the inbox to a decision: approve / deny / edit | **3** / 3 / 3 | **2** / 3 / 3 |

Edit counts the clicks only (open, Edit arguments, Save), plus the typing.

220 sweeps (2 variants; every approvals state × admin, member and logins off, plus the run page, peek, System and webhook events, at 1280 and 375 light; the inbox's key states (list, row opened, approve) at 1600/1280/760/375 × light/dark): **0 horizontal overflow, 0 clipped boxes, 0 overlapping cell text, 0 page errors**. The overlap check (added after the owner's review) takes each table row's painted text per cell, clipped by any overflow-hiding ancestor, and fails when two cells' text boxes intersect; on the previous build it failed 56 legs at 1280, all on History's too-late rows, and the 6 extras shots pass it too. The first sweep and the vision check found four faults, fixed in this round: the countdown's screen-reader text escaped A2's table at 375 px (1 px document overflow); System's long environment variable name overflowed its callout at 375; the arguments block did not wrap (base `pre.code` beat `.ap-pre`), so long arguments ran off the drawer; at 375 the tool column pushed "Time left" off screen, and A2's opened row was as wide as the scrolling table (both now fit the visible width). History's Note column (owner's review): long notes ("not run: the answer reached the app after its deadline", "nobody decided in time; …") ran under the Run id at 1280 because sketch A's `.tbl td { white-space: nowrap }` beat the note's wrap rule; notes now truncate with an ellipsis and the full text in a `title` (sketch A's `.trunc` + `title`, as its admin tables do; max 300 px, 220 under 1024 px, 180 under 640 px) and the Run column keeps a 104 px minimum. Left as is: at 375 a row carrying the "App not waiting" pill elides its tool name to one letter (the pill takes the 150 px column); the name stays readable in the opened row and the drawer.

**axe-core 4.14** (WCAG 2.0–2.2 A/AA + best practice, strip excluded), 48 runs over the key states: **no finding on the approvals screens.** All 62 nodes reported belong to sketch A's existing chrome, as in the phase-5 round: `label-content-name-mismatch` on the project switcher button (every run), `aria-allowed-role` on the drawer element (A1's drawer reuses the run peek's; the peek itself in both), `empty-table-header` on the trace's waterfall column.

## Recommendation

**A1 list + right drawer, Approve → confirm.** Approving runs a tool with side effects (a refund, an email) on someone else's run, and a confirm step for a consequential, irreversible action is the mainstream pattern (GitHub's "Review pending deployments" dialog before "Approve and deploy"). The drawer is the run peek's grammar already in sketch A, and opening a call keeps the list and History where they were (History stays at 394 px; A2 moves it to 634). The cost is one more click to approve (3 vs 2). **Reverses if** the owner expects to clear several low-risk calls in a row, where A2's one-click approve (2 clicks, inline result) saves more than the confirm protects, and accepts the opened row pushing the list down (1 of 4 rows visible at 375).

## Extras (drawn behind the strip's "Extras 6" ticks, `?x6=…`, all off by default; each needs the owner's yes)

| # | Extra | Recommend | Why |
|---|---|---|---|
| E1 | **Nav count badge** on Approvals (`badge`) | **yes** | the only signal on other pages that a call is waiting, and the count is the inbox's own number (GitHub shows pending review counts in its nav). |
| E2 | **"App last checked"** column and drawer row (`lastcheck`) | **no** | the plan's r3 made the stale case core (the "App not waiting" pill and line, 3a); a timestamp per row only repeats it. |
| E3 | **Bulk approve / deny** (`bulk`) | **no** | each decision should be a deliberate act on one call, as GitHub environment approvals are per run. |
| E4 | **Browser notifications** button (`notify`) | **no** | needs a permission prompt and a service worker; the "Approval requests" webhook event covers being told elsewhere. |

The extras shots (`shots/a6-*-inbox-extras-*`, `a6-*-runs-extras-*`) have every extra ticked; no extra appears in any other shot.

States drawn: Waiting with many rows / one row / empty (with the "how apps gate tools" line) / loading / error / 503 database busy; member view (no actions, "Admins decide"); a row opened with clean, redacted ("2 values redacted") and cut ("cut at 64 KiB") arguments and "App not waiting"; approve dialog (A1), approving and approved (inline); deny dialog and busy; edit dialog with its four errors; 409 already approved; expired while a dialog is open; cancelled (run stopped); a decision on an app-gone row; History with every state pill (incl. "Approved, too late" and "Edited, too late") and empty; run page span notes (waiting, approved, edited, denied, too late, expired, cancelled) and the peek's waiting note; System long-polls (normal, a project at its cap); webhook events (default, both, none ticked with Save disabled, saving, saved, no webhook, member). **Not drawn:** §11.1 row 11, an `approval.requested` row in the Budgets delivery log labelled "Approval".

Compare sheets (`shots/a6-compare-<screen>-<state>-<width>-<theme>.png`, A1 left, A2 right; full page except where a drawer or dialog is open). The key ones:

| State | Sheet |
|---|---|
| Inbox, list | `a6-compare-inbox-normal-{1600,1280,760,375}-{light,dark}.png` |
| Row opened (drawer / inline) | `a6-compare-inbox-ap-x-1-1280-light.png`, `…-375-light.png` |
| Redacted / cut / app gone | `a6-compare-inbox-ap-x-redacted-1280-light.png`, `…-ap-x-cut-…`, `…-ap-x-gone-…` |
| Approve (A1 dialog vs A2 opened row), approving, approved | `a6-compare-inbox-ap-approve-1280-light.png`, `…-375-light.png`, `…-ap-approving-…`, `…-ap-approve-done-…` |
| Deny, edit and its errors | `a6-compare-inbox-ap-deny-1280-light.png`, `…-ap-edit-…`, `…-ap-edit-secret-…` |
| Races and ends | `a6-compare-inbox-ap-race-1280-light.png`, `…-ap-expired-open-…`, `…-ap-cancelled-…`, `…-ap-gone-decided-…` |
| Empty, loading, error, busy | `a6-compare-inbox-empty-1280-light.png`, `…-loading-…`, `…-error-…`, `…-ap-busy-…` |
| Member | `a6-compare-inbox-member-normal-1280-light.png` |
| Extras on | `a6-compare-inbox-extras-1280-light.png`, `…-inbox-extras-x-1-…`, `a6-compare-runs-extras-1280-light.png` |
| Run page / peek | `a6-compare-trace-ap-waiting-1280-light.png`, `a6-compare-trace-ap-r-toolate-1280-light.png`, `a6-compare-peek-ap-waiting-1280-light.png` |
| System | `a6-compare-system-ap-polls-full-1280-light.png`, `…-375-light.png` |
| Webhook events | `a6-compare-events-normal-1280-light.png`, `a6-compare-events-ap-ev-none-1280-light.png` |

## Pick (owner)

**Decision (owner, 2026-12-22): A1, list + right drawer, Approve → confirm.** A1 is the spec for stage 6.3, built 1:1 including its chrome: "Approvals" becomes a real nav item under Control (replacing its "Later" entry). A2 (rows expand in place) is dropped. The extras follow the recommendations above:

| # | Extra | Answer | Consequence |
|---|---|---|---|
| E1 | Nav count badge | **yes** | 6.3 builds the waiting count on the Approvals nav item (from the inbox list's own count; no new route). |
| E2 | App last checked | **no** | not built; the core "App not waiting" pill (D11) stays. |
| E3 | Bulk approve / deny | **no** | not built; every decision is one call, one dialog. |
| E4 | Browser notifications | **no** | not built; the "Approval requests" webhook event covers being told elsewhere. |

```bash
cd sketches/console && node build.mjs
PW_CORE=<playwright-core/index.mjs> AXE=<axe.min.js> node tools/drill-approvals.mjs "$PWD" --shots   # SHOTS_ONLY=inbox / WIDTHS=1280 narrow a re-run
PW_CORE=<playwright-core/index.mjs> node tools/shoot-approvals-extras.mjs "$PWD"
PW_CORE=<playwright-core/index.mjs> REC=a1 node tools/compare-approvals.mjs "$PWD"   # ONLY=inbox rebuilds one screen's sheets
```

# Phase 7 agents round (G6), variants A1 and A2

Stage 7.0 of `plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` (§11, §11.1). Drawn inside sketch A (`src/agents.js`, `src/agents.css`; guarded hooks in `core.js` (mock keys `v7`, `x7`), `variant-a.js` (`B.agentsPage`, `B.peekVersionKv`, `B.runsCols`) and `build.mjs`), switch **Agents** in the strip (`?v7=a1|a2`). "Agents" is a real nav item under Control in both variants (its "Later" tag is gone).

**The question:** where a version and its diff open (a page or a drawer), and whether the aliases sit on a tab or on top of the agent page.

- **A1 tabs + pages.** Agent page with tabs **Versions | Aliases | History** (Versions first; each version row carries its alias pills). A version opens as its own page under the breadcrumb (`…/agents/support-bot/versions/7`); "Compare with…" turns that page into the unified diff (`?compare=6`).
- **A2 one page + drawer.** Agent page as one scrolling page: the aliases card on top (alias, version, moved, Move, History), the versions table below. A version, its diff and an alias's history open in a right drawer (the run peek's grammar, as phase 6's A1).

This is the pair the plan suggests; it isolates the two layout choices that matter and keeps everything else identical. Both share the agents list, the create-version dialog (prefilled; byte and note counters; params as key/value rows; invalid, secret by position, unchanged, limit, over 64 KiB, saving, created), the move-alias dialog (current version, target picker, "What changes", a confirm button that names the move and says "back" when the target is in the alias's history, 409 `ALIAS_MOVED` naming who and when, moving, new alias, 20 aliases reached), the runs list Version column and version filter (shown once an agent is chosen), the run page and peek "Version 3" line (fallback config, hidden, non-numeric text), the two audit rows and the deep-link not-found pages.

**Sample data** (one story on every screen): `support-bot` v1–v7, `prod → v7` and `staging → v7`, prod moved back to v6 by Rui Costa a day ago and forward again 2 h ago. Sketch A's featured run belongs to `refund-agent`, so the run page shows `refund-agent` **Version 3** (that agent has v1–v3, both aliases on v3; older runs carry v2, one carries the fallback config) rather than rewriting phase 2–6's run data. The identical-config diff compares **v3 and v5** (v5 reverts v4), because a v7 identical to v6 would be refused (`AGENT_VERSION_UNCHANGED`); the too-large diff compares **v1 and v2** (28 KB and 29 KB pasted FAQs of 2,053 and 2,143 short lines, over the 4 M-cell cap). `triage` has 312 versions for "50 of 312" and Load more; `order-status` has one version and no aliases (empty aliases, empty history). Sizes are the canonical config's UTF-8 bytes computed from the configs drawn, through `C.bytes`; times through `C.rel`.

## Measured (`tools/drill-agents.mjs`, `drill-agents-results.json`)

| | A1 tabs + pages | A2 one page + drawer |
|---|---:|---:|
| Clicks from the agents list to the v6 → v7 diff | 3 | 3 |
| Clicks from the agent page to the Move dialog | 2 (Aliases tab, Move) | **1** |
| Versions table starts at (document y), 1280 / 375 | **262** / **598** | 426 / 794 |
| Version rows in the first viewport at 375 | **5** | 0 |
| Prompt and diff width at 1280 | **full content width** | 560 px drawer |
| A shareable URL for one version or diff | page URL | `?ver=7&compare=6` on the agent page |

**180 sweeps** (2 variants; every §11.1 state at 1280 light; the agents list, agent page, version detail, diff and the move dialog at 1600/1280/760/375 × light/dark; list, agent page, version, diff, both dialogs, empty list and run page at 375 light; member and logins-off views): **0 horizontal overflow, 0 clipped boxes, 0 overlapping cell text, 0 page errors.** The 10 extras shots pass the same row-overlap check. **axe-core 4.14**, 34 runs over the key states: no finding on the agents screens; the 40 nodes reported are sketch A's existing chrome (switcher button `label-content-name-mismatch`, the drawer element's `aria-allowed-role` as in the run peek, the trace's empty waterfall header). Found and fixed in this round: with 20 aliases the version rows' alias pills ran under "Created" (now two pills + "+N"); at 375 px the aliases table pushed "History" off screen (actions now stack); `heading-order` and `aria-allowed-attr` on the history picker; the vision pass found "Last run" saying "no runs in the last 365 d" on versions prod had pointed at (now follows the alias moves), and "Latest v7 · created 27 d ago" read as the version's age ("agent created"); the version sizes did not match the configs drawn (now computed from them, so the table, the dialog's byte counter and the audit row agree); the create dialog's Save button sat below the fold at 1280 × 800 (the footer of the two long dialogs is now sticky).

## Recommendation

**A1 tabs + pages.** A prompt is up to 32 KiB and its diff is the thing an admin reads before moving `prod`; both get the full content width and their own URL, as GitHub's compare view and Langfuse's prompt version pages do, and a tabbed resource page (Versions | Aliases | History) is the grammar of LaunchDarkly's flag page and GitHub's repository settings. The alias state is not hidden: each version row on the default tab shows its alias pills. The cost is one more click to reach Move (2 vs 1). **Reverses if** the owner moves aliases more often than reading versions, where A2's aliases card (Move in one click, on top) saves more than the full-width diff gives; at 375 px A2 shows no version row in the first screen.

## Extras (drawn behind the strip's "Extras 7" ticks, `?x7=…`, all off by default; each needs the owner's yes)

| # | Extra | Recommend | Why |
|---|---|---|---|
| E1 | **Last run per version** (`lastrun`): a column on the versions table and a row on the version detail, "last run 3 min ago" or "no runs in the last 365 d" | **yes** | shows whether a version is still live before moving an alias back, as Langfuse shows per-version usage; one grouped read per page (plan V12). |
| E2 | **Copy config as JSON** (`copyjson`) on the version detail | **yes** | the app's `fallback` is a copy of a version, and Langfuse's docs tell users to ship exactly that; without it the admin copies four fields by hand. |
| E3 | **Last read by an app** per alias (`lastread`) | **no** | needs a throttled write on the 304 path; the run pages already show which version runs. |
| E4 | **Promote staging → prod** (`promote`) | **no** | it is the Move dialog with a preselected version; one more button for the same action (drawn disabled while both point at v7). |
| E5 | **Split diff toggle** (`split`) | **no** | one unified view fits prompts and 375 px; GitHub's split view is a later nicety. |
| E6 | **Nav count badge** on Agents (`badge`) | **no** | nobody waits on the number of agents; it repeats nothing actionable. |

The extras shots (`shots/agents-*-*-extras-*`) have every extra ticked; no extra appears in any other shot.

## Screens and states drawn (§11.1)

1 nav item (default, active). 2 agents list: many rows (last change first), one row, empty (admin "Create version" / member "Ask an admin"), loading, error, 503 database busy, member, first-version dialog. 3 agent page: header, aliases block (Move, History), empty aliases, versions table with alias pills, "50 of 312" + Load more, loading, error, member, logins off. 4 version detail: verbatim prompt (scrolls in its block), model, tools (empty: "No tools allowed"), params table (empty), size and short hash, note, aliases, "Compare with…", "Create version from this" (admins), "Runs on this version". 5 diff: unified with `+`/`−` markers and colour, field changes (model, tools, params), identical, too large (both sizes and links), version pickers. 6 create version: prefilled, first, invalid (`params row 2 (value)`), secret (`params row 4 (key)`, class only), unchanged ("Same as v7 — nothing to save"), limit, over 64 KiB, saving, created (v8 highlighted). 7 move alias: move back to v6, moving, 409 `ALIAS_MOVED`, moved, new alias, 20 aliases reached. 8 alias history: moves with "moved back", "created → v1", newest first, Load more, empty. 9 run page and peek: Version 3 (link), Fallback config (tooltip), hidden, non-numeric text. 10 runs list: Version column, version filter in the URL (`?agent=refund-agent&ver=3`), no match. 11 deep links: unknown agent, unknown version ("support-bot has no version 99 (latest is v7)"). 12 audit rows: "Created an agent version" and "Moved an alias". **Not drawn:** row 13 (not needed); the screen contract's "Agents (G6)" section is written after the pick.

Compare sheets (`shots/agents-compare-<screen>-<state>-<width>-<theme>.png`, A1 left, A2 right; full page except where a drawer or dialog is open). The key ones:

| State | Sheet |
|---|---|
| Agents list | `agents-compare-list-normal-{1600,1280,760,375}-{light,dark}.png` |
| Agent page | `agents-compare-agent-normal-{1600,1280,760,375}-{light,dark}.png` |
| Version detail | `agents-compare-version-normal-{1600,1280,760,375}-{light,dark}.png` |
| Diff, identical, too large | `agents-compare-diff-normal-1280-light.png`, `…-ag-diff-same-…`, `…-ag-diff-big-…` |
| Move alias, race, new alias, limit | `agents-compare-agent-ag-move-{1600,1280,760,375}-{light,dark}.png`, `…-ag-move-race-1280-light.png`, `…-ag-alias-new-…`, `…-ag-alias-limit-…` |
| Create version and errors | `agents-compare-agent-ag-create-1280-light.png`, `…-ag-create-secret-…`, `…-ag-create-unchanged-…`, `…-ag-created-…` |
| Alias history | `agents-compare-history-normal-1280-light.png`, `…-ag-moved-…`, `…-ag-hist-empty-…` |
| Run page / peek / runs | `agents-compare-trace-normal-1280-light.png`, `…-ag-run-fallback-…`, `agents-compare-peek-normal-1280-light.png`, `agents-compare-runs-ver-normal-1280-light.png` |
| Audit, not found | `agents-compare-audit-normal-1280-light.png`, `agents-compare-nf-agent-normal-1280-light.png`, `agents-compare-nf-version-normal-1280-light.png` |
| Member | `agents-compare-agent-member-normal-1280-light.png` |
| Extras on | `agents-compare-agent-extras-1280-light.png`, `…-version-extras-…`, `…-diff-extras-…`, `…-list-extras-…` |

```bash
cd sketches/console && node build.mjs a
PW_CORE=<playwright-core/index.mjs> AXE=<axe.min.js> node tools/drill-agents.mjs "$PWD" --shots   # SHOTS_ONLY=agent / WIDTHS=1280 / VARIANTS=a1 narrow a re-run
PW_CORE=<playwright-core/index.mjs> node tools/shoot-agents-extras.mjs "$PWD"
PW_CORE=<playwright-core/index.mjs> REC=a1 node tools/compare-agents.mjs "$PWD"   # ONLY=agent rebuilds one screen's sheets
```

## Pick (owner)

**Decision (owner, 2026-12-23): A1, agent page with tabs; a version and its diff are their own pages.** A1 is the spec for stage 7.3, built 1:1 including its chrome: "Agents" becomes a real nav item under Control (replacing its "Later" entry). A2 (one scrolling page, right drawer) is dropped. The extras follow the recommendations above:

| # | Extra | Answer | Consequence |
|---|---|---|---|
| E1 | Last run per version | **yes** | 7.3 builds the column and the version-detail row; 7.2 serves it with one grouped read per page from `spans` (no write; "no runs in the last N days" past span retention). |
| E2 | Copy config as JSON | **yes** | 7.3 builds the button on the version page; the copied JSON is the app's `fallback` shape. |
| E3 | Last read by an app | **no** | not built; no write on the 304 path. |
| E4 | Promote shortcut | **no** | not built; Move covers it. |
| E5 | Split diff toggle | **no** | not built; one unified diff. |
| E6 | Nav count badge | **no** | not built. |

# Phase 8 evals round (G7), variants E1 and E2

Stage 8.0 of `plans/20261223T132243Z-butler-console-v1-phase-8-plan.md` (§11, screens S1–S13 and extras E1–E9 in §11.1), drawn inside sketch A (`src/evals.js`, `src/evals.css`; `?v8=e1|e2`, extras `?x8=test,lastverdict`). The screen contract is §20 of `screen-contract.md`.

- **E1 "trend first":** suite page = gate card → pass-rate trend → by-version table → runs table; run page = verdict banner (reasons, score means, baseline line) + full-width case table; a case opens its history page.
- **E2 "runs first + split":** suite page = gate line + tabs (Runs · Trend · By version); run page = stats strip + "Why it failed" + cases | case detail split (drawer below 1100 px).

Measured with `tools/drill-evals.mjs` (`drill-evals-results.json`): 264 legs, 0 failures (overflow, clipping, row-cell overlap, dialog footer in view, dialog labels ≤ 2 lines at ≥ 760 px, half-empty cards, dialog result blocks inside the visible dialog area); clicks from the suites list to a case history E1 3, E2 4. Sheets: `shots/evals-compare-*` (viewport) and `shots/evals-full-suite-*`, `shots/evals-full-run-*` (full page).

## Pick (owner)

**Decision (owner, 2026-12-24): E1, trend first; the run page is a verdict banner over a full-width case table.** E1 is the spec for stage 8.3, built 1:1 including its chrome: "Evals" becomes a real nav item under Control (replacing its "Later" entry). E2 (runs-first tabs, split case pane) is dropped; its code stays behind `?v8=e2` as the round's record. The extras:

| # | Extra | Answer | Consequence |
|---|---|---|---|
| E1 | 30-day sparkline per suite in the suites list | **no** | not built; the suite page has the trend. |
| E2 | "Test this gate" in the gate dialog | **yes** | 8.3 builds the button and its result panel (scrolled into view above the sticky footer); 8.2 serves `POST …/evals/:suite/gate/test` (read-only, the post route's verdict function). |
| E3 | Compare any two runs | **no** | not built; the run page shows the diff vs the baseline. |
| E4 | Nav badge counting failing suites | **no** | not built. |
| E5 | Backlink on the run (trace) page to its eval case | **no** | not built; no index on `run_span_id`. |
| E6 | Score distribution chart on the run page | **no** | not built. |
| E7 | CI snippet panel on a populated suite page | **no** | not built; the empty state and the docs carry it. |
| E8 | Last eval verdict per version (agent page) | **yes** | 8.3 builds the "Last eval" column and version-detail row; 8.2 serves `lastEvals`: per suite, the newest run of that version on the gate's baseline ref (default `refs/heads/main`), any verdict; PR runs never show. |
| E9 | Gate history on the suite page | **no** | not built; the audit log has the gate rows. |

```bash
cd sketches/console && node build.mjs a
PW_CORE=<playwright-core/index.mjs> AXE=<axe.min.js> node tools/drill-evals.mjs "$PWD" --shots   # VARIANTS=e1 / SCREENS=system,list / SHOTS_ONLY=suite / WIDTHS=1280 narrow a re-run
PW_CORE=<playwright-core/index.mjs> REC=e1 node tools/compare-evals.mjs "$PWD"   # ONLY=suite; FULL=1 for full-page sheets
```

# Phase 9 reach round (G8), variants A and B

Stage 9.0 of `plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` (§11, screens S1–S9 and extras X1–X5 in §11.1), drawn inside sketch A (`src/reach.js`, `src/reach.css`; `?v9=a|b`, extras `?x9=send,override,unpriced,srcfilter,lastchecked`). With no `?v9` the sketch shows the earlier phases unchanged (pixel-identical to the pre-phase-9 build, `tools/pixel-diff.py`). The screen contract is §21 of `screen-contract.md`.

- **A "own places":** the project page gets its own "Send traces with OpenTelemetry" section (three KPI cards, then endpoint, key, content line and the env snippet); model prices are an Admin page of their own ("Model prices" in the sidebar); an OTLP run carries an "OTLP" tag beside its source name in the Agent cell; the trace page carries a "Sent with OpenTelemetry" callout; System gets its own "OpenTelemetry ingest" section; the budget card draws two meters (all spend vs soft, stoppable spend vs hard).
- **B "folded in":** "Connect an app" tabs (Steward SDK | OpenTelemetry) with a one-line status; prices are a tab of the Usage page; the tag sits in the Status cell; the trace title carries a pill; System folds the OTLP numbers into Ingest; the budget card draws one stacked meter with both markers.

Measured with `tools/drill-reach.mjs` (`drill-reach-results.json`, re-runs in `drill-reach-rerun-results.json`): 228 legs in the full sweep; after the fixes the re-run of project, trace and prices screens is 198 legs, 0 failures (overflow, clipping, row-cell overlap, dialog footers in view also after scrolling, dialog labels ≤ 2 lines at ≥ 760 px, alerts between dialog header and footer, meter-legend collisions, no callout under an open drawer, no "Later · G8" box). The runs page at 375 px still overflows by 87 px with or without `?v9` (phase 7's Version column; not this round's). Sheets: `shots/reach/*.png` (A | B), index `shots/reach/README-sheets.md` with the live-sketch links; progress record `research/20261224-console-phase9-premises/build-9.0/PROGRESS.md`.

## Pick (owner)

**Decision (owner, 2026-12-24): A, own places.** A is the spec for stage 9.4, built 1:1 including its chrome: "Model prices" becomes a real Admin nav item, the project page's "OTLP endpoint and serve keys · Later · G8" box is replaced by the "Send traces with OpenTelemetry" section, and the budget card draws two meters. B (folded in) is dropped; its code stays behind `?v9=b` as the round's record. The extras follow the recommendations:

| # | Extra | Answer | Consequence |
|---|---|---|---|
| X1 | "Send a test span" on the project page | **no** | not built; the env snippet plus the live counters confirm the setup, and the Console never keeps the key secret the button would need. |
| X2 | Per-project price overrides | **no** | not built; one install-wide table fits an install of about 10 projects run by one owner. |
| X3 | "Unpriced models (30 days)" list on the prices page | **yes** | 9.4 builds the list under the prices table (§21.6); it tells the admin exactly which prices to add. The read is not served yet (§21.11 gap 1). |
| X4 | Source filter on the runs list | **no** | not built; the OTLP tag on each row is enough. |
| X5 | "Last checked (serve)" column on the System key table | **no** | not built as a column; a serve key's System row shows its last check in the "Last used" cell (§21.7), and the project keys table has the same value. |

**Sample-data stand-ins (accepted by the owner):**
- The plan's unpriced model "gpt-x" is `llama-3.3-70b-instruct` (a self-hosted model that plausibly has no price).
- The audit row "Set the price of gpt-x: in 2.50 → 3.00" is gpt-4o, in $2.50 → $3.00; the prices table shows gpt-4o at $3.00.
- The OQ6 numbers keep phase 5's support-bot limits (soft $40, hard $60) and Steward spend ($41.28), with OpenTelemetry spend $27.40 → all spend $68.68. "Steward hit the hard limit": Steward $60.12. "OpenTelemetry only": $52.10, drawn on support-bot.
- The project being deleted (and the purge queue row) is `nightly-evals`.
- support-bot is drawn with content on; `state=r-otlp-content-off` shows the off line.
- Serve key labels are short ("serve (staging)", "serve (old)", "serve (production)") so the keys table keeps the pre-phase-9 column widths at 1280.
- The import's sample file is 6.6 MB (limit 32 MB, the 9.1 ruling); the too-many state's file lists 34,120 models (max 30,000).

```bash
cd sketches/console && node build.mjs a
PW_CORE=<playwright-core/index.mjs> node tools/drill-reach.mjs "$PWD" --shots   # SCREENS=project,prices / VARIANTS=a / WIDTHS=1280 / SHOTS_ONLY=trace narrow a re-run
PW_CORE=<playwright-core/index.mjs> REC=a node tools/compare-reach.mjs "$PWD"   # ONLY=project
BASELINE=1 PW_CORE=<playwright-core/index.mjs> node tools/drill-reach.mjs "$PWD" && python3 tools/pixel-diff.py "$PWD"   # earlier phases unchanged
```

# steward serve round (stage S0), variants A and B

Stage S0 of `plans/20261225T235403Z-steward-serve-plan.md` (§11, rows 1–11 and three possible extras), drawn inside
sketch A (`src/serve.js`, `src/serve.css`; `?v10=a|b`, extras `?x10=spark,copylink,usagecol`, all off by default).
With no `?v10` the sketch is pixel-identical to the pre-round build; `?v10` without `?v9` draws on phase 9's pick (A),
whose serve keys this round extends.

- **A "inline":** the project keys table gains "Spend this month"; each serve key shows its limits summary under its
  label and the hard-limit sentence under its pill; admins get "Edit limits" in the row; the run page shows "Caller"
  as a header stat.
- **B "key panel":** the keys table gains "Spend this month" and a short state pill; a serve key row opens a side
  panel (the run peek drawer's grammar) with the full state sentence, spend, limits and "Edit limits"; the run page
  shows "Caller: …" under its title.
- **Both:** Runs "Caller" column and caller filter, the Edit limits dialog (admin only) with its validation and
  `409 KEY_REVOKED` states, the revoked serve key (spend shown, edit disabled).
- **Extras (need the owner's yes):** E1 spend sparkline per key, E2 "Copy runs link" per key, E3 "By caller" on Usage.

Sample data (added beside phase 9's serve keys, December 2026 UTC, period ends 1 Jan 2027): `serve (production)`
(id of phase 9's one-time-secret dialog; soft $15, hard $20, 60 runs/min, 4 at once; $16.42 → over soft),
`serve (nightly)` (hard $5, 10 runs/min, 2 at once; $5.02 → hard reached), phase 9's `serve (staging)` (no limits;
$1.36) and `serve (old)` (revoked; $3.18). Serve spend $25.98 stays inside the project's Steward spend ($41.28, phase 5).
Sheets: `research/20261226-steward-serve-premises/build-s0/`.

```bash
cd sketches/console && node build.mjs a
PW_CORE=<playwright-core/index.mjs> OUT=<scratch> node tools/shoot-serve.mjs "$PWD" shots && PW_CORE=… OUT=<scratch> node tools/compare-serve.mjs
PW_CORE=… OUT=<scratch> node tools/shoot-serve.mjs "$PWD" pick && PW_CORE=… OUT=<scratch> node tools/pick-sheets-serve.mjs
```

Compare sheets of the round: `research/20261226-steward-serve-premises/build-s0/*.png` (A | B). The vision pass found
and fixed: A's keys table 469 px past its wrap at 1280 (now within it), the caller filter placed after the evals
toggle (now after Agent), running runs ignoring the caller filter, the "By caller" table nested into other rows (a
"$16.42" read as `$1` by a replacement string), the "No caller" row not adding up to the Cost KPI.

## Pick (owner)

**Decision (owner, 2026-12-26): a mix — A's project keys page + B's run header + E3.** `?v10=a` now draws the pick
and is the spec for stage S5, built 1:1 including its chrome: the keys table gains "Spend this month", each serve key
shows its limits summary under its label and the full hard-limit sentence under its pill, and admins get "Edit limits"
in the row; the run page names the caller in a "Caller: …" line under its title, so the stats stay on one row; Usage
gains a "By caller" table under "By agent". The Runs "Caller" column and filter and the Edit limits dialog were the
same in both variants and stay as drawn. Dropped: B's per-key side panel and short pills (code behind `?v10=b` as the
round's record) and A's "Caller" run stat (recorded only in the round's sheet `build-s0/run.png`). The extras:

| # | Extra | Answer | Consequence |
|---|---|---|---|
| E1 | Spend sparkline per serve key on the keys table | **no** | not built; the Usage page holds the trend (code behind `?x10=spark` as the record). |
| E2 | "Copy runs link" per serve key | **no** | not built; an invented affordance, and the runs page's caller filter is already in its URL (`?x10=copylink`). |
| E3 | "By caller" table on Usage | **yes** | S5 builds it in the existing Usage table grammar (screen contract §22.5); it needs S4's `GET /api/projects/:id/usage?by=serve_key` to follow the page's range and to carry runs and a "no caller" row (§22.7 gap 1). |

Spec sheets: `research/20261226-steward-serve-premises/build-s0/pick/` (index `README-sheets.md`). Their vision pass
found and fixed: the saving state left the fields editable (now read-only like phase 5's saving dialogs), and the
"run without a caller" shot opened a run that had one (the shot now picks a caller-less run). Without `?v10` the runs
list, project keys and run page stay pixel-identical to the pre-round build (6 pairs incl. `?v9=a`, 0 px).

