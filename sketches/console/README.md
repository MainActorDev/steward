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
