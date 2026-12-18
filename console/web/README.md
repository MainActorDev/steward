# Steward Console web app (`@mainactordev/steward-console-web`)

The Console's browser app: Vue 3.5, Vite 8, Tailwind 4 on the repo-root [`DESIGN.md`](../../DESIGN.md), shadcn-vue
copies over Reka UI, vue-router 4, TanStack Query. It is built 1:1 from sketch A (`sketches/console/`) per the phase-3
plan (`plans/20261216T045901Z-butler-console-v1-phase-3-plan.md` §10, §11). The Console server serves the built `dist/`
(`STEWARD_CONSOLE_WEB_DIR`); production never runs Vite. Screens and roles: [`docs/console.md`](../../docs/console.md)
"Web app".

## Commands (Node ≥ 24.16, from the repo root)

| Command | What |
|---|---|
| `pnpm --filter @mainactordev/steward-console-web check` | `vue-tsc` (app + tooling) + Vitest (unit and component tests, G3) + `vite build` |
| `pnpm --filter @mainactordev/steward-console-web build` | `dist/` for the server |
| `pnpm --filter @mainactordev/steward-console-web e2e` | Playwright + axe against the **built** app served by the Console (needs `dist/` and `STEWARD_TEST_PG`, a Postgres role that may `CREATE DATABASE`; `npx playwright install chromium` once) |
| `pnpm --filter @mainactordev/steward-console-web theme` | regenerate `src/styles/theme.css` from the token export and `DESIGN.md` |
| `bash console/web/scripts/design-check.sh` | DESIGN.md lint (0 errors), export drift, theme drift (needs the network for `npx`) |
| `bash console/web/scripts/g1.sh [base]` | G1: no off-token literal on the lines the change adds (needs ripgrep) |
| `pnpm --filter @mainactordev/steward-console-web dev` | the Vite dev server on **localhost only** with `/api` and `/v1` proxied to a local Console on `127.0.0.1:7430` |

**Vite safety rule** (plan §17): never run `vite` or `vite preview` with `--host`, and never set `server.host`, in
scripts, CI or tests. The e2e gate runs against the Console serving `dist/`, not the dev server.

## The e2e gate

`playwright.config.ts` → `e2e/global-setup.ts` creates a scratch database, starts the Console twice (logins on on
`STEWARD_E2E_PORT` (7491), logins off on the next port; both `127.0.0.1`, jobs off), reads the claim token from stdout
and seeds the sketch's people and projects through the HTTP API, then posts the monitoring seed (`e2e/fixtures/seed-runs.ts`:
real events through `/v1/events`, shaped like the sketch's sample data) and ages what ingest cannot (the abandoned
run's receive time, the job history, key health), then writes the admin's and the member's storage states. States a seeded server cannot show on demand (empty, loading, error, 403, 503 + `Retry-After`, the contract's
409/410/429 answers) are `page.route()` stubs of the page's own reads (`e2e/fixtures/states.ts`), so no test-only code
ships. Every test fails on a CSP violation, a page error or a console error.

| Spec | Covers |
|---|---|
| `auth` | setup (409 `ALREADY_CLAIMED`, 410), sign in (401, 429 with `Retry-After`, `next`, expired session), invite and reset (410, no token, a real invite), change password, logins off |
| `projects`, `keys` | the projects table, create (409 `PROJECT_EXISTS`), keys with ingest health, key-once, revoke, settings ("forever" → `null`), delete with its preview; member and logins off; empty / loading / error / 403 / 503 |
| `users`, `audit` | users table, add → invite link (409 `EMAIL_TAKEN`), row menu (409 `LAST_ADMIN`, reset hint, disable), sign everyone out; the audit log, JSON on expand, Older |
| `shell` | 232 px sidebar from 1024 px, 48 px top bar and 232 px drawer below, no Ctrl/⌘+B, no `sidebar_state` cookie, switcher, user menu, theme, sign out, not found |
| `csp` | the CSP on every screen and asset, immutable assets, no inline script or style, 0 violations |
| `a11y` | G4: every screen × state × role at 1600 / 1280 / 760 / 375 × light / dark: axe (wcag2a … wcag22aa) 0 serious/critical, 0 horizontal overflow, text contrast ≥ 4.5:1 (worst pairs in `test-results/contrast/`), every form control's boundary ≥ 3:1 against its surface and its fill (WCAG 1.4.11, `border-control`), status = icon + word; keyboard walks; reduced motion |
| `runs` | the landing, columns, the running group (not filtered), filters in the address, Newer / Older, the peek drawer (Esc returns focus to the row), empty / loading / `DB_BUSY` / live lost, rows above the fold (≥ 15 / 11 / 9 at 1280 / 760 / 375); member and logins off |
| `trace` | the tree in the sketch's order with the waterfall axis, the APG keyboard walk, "Next error" through errors and denials, the panel from 1440 px and the drawer below (Esc), running and abandoned banners, the 404 with the retention days |
| `monitor` | Sessions and the session drawer; Errors (counted once, meanings, "unknown code", the derived abandoned group, "Newest run" to the span); Usage (KPIs, the chart's role / label / titles / legend, data-viz contrast ≥ 3:1 in both themes, ranges, all unpriced, empty) |
| `system` | healthy (no banner, no Long-polls tile), degraded banners as alert / status with icon and words, a fresh Console, database down, member, backups off |
| `live` | a batch moves a run into "Running now" and to Finished without a reload; seven tabs on seven projects hold one stream over HTTP/1.1 and only the named project's tab refetches, the stream moves when tabs close; a stopped server counts down 2, 4, 8 s and a restart reconnects (its own Console); revoke-all sends the tab to sign-in (its own Console and database: it signs everyone out); a 503 waits its `Retry-After` |
| `visual` | G6 captures named like `sketches/console/shots/a-*.png` in `test-results/g6/` with DOM rects per capture (`rects/`) for the review; G5 `toHaveScreenshot` of every screen's normal state (1280 both themes, Runs / trace / project / Usage at 375) against `e2e/__screenshots__/<platform>/`, values that move with the clock masked; a platform without baselines skips G5 with the capture attached (`--update-snapshots` writes them). The `g6` project runs first, on the freshly seeded data, before the specs that change it |

## Adding a shadcn-vue component

Never run the CLI in this package (it adds `shadcn-vue` and `cn` as dependencies and a Google Fonts `@import`, which
the CSP blocks). In a scratch project: `npx shadcn-vue@2.9.0 add <item>` (style `reka-nova`), copy only the files a
screen uses into `src/components/ui/<item>/`, change `from 'cn'` to `from '@/lib/utils'`, replace the stock Tailwind
class strings with sketch A's classes, and add a row with every local edit to
[`src/components/ui/PROVENANCE.md`](src/components/ui/PROVENANCE.md). A composite goes in `src/components/` with its
states in a component test and an entry in [`docs/design-system/components.md`](../../docs/design-system/components.md).

## Changing a token

`DESIGN.md` first, then `npx @google/design.md@0.5.0 lint DESIGN.md`, `npx @google/design.md@0.5.0 export --format
css-tailwind DESIGN.md > console/web/src/styles/tokens.export.css`, `pnpm --filter @mainactordev/steward-console-web
theme`; never a colour literal in a component. Records: [`docs/design-system/`](../../docs/design-system/README.md).
