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
