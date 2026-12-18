# Steward Console design system — project records

The contract is the repo-root [`DESIGN.md`](../../DESIGN.md) (Google's DESIGN.md format, alpha): sheet A of the phase 2
sketch round, picked by the owner with sketch variant A (`sketches/console/README.md`). Everything the web app
(`console/web`) styles comes from it. These records are kept by the `ui-design-system` skill's rules.

| Record | Value |
|---|---|
| DESIGN.md CLI | `@google/design.md` **0.5.0**, run with `npx` only (never a dependency) |
| Lint | `npx @google/design.md@0.5.0 lint DESIGN.md` → 0 errors, 40 `orphaned-tokens` warnings, 1 info (the count of the sketch round: roles the sheet's own `components:` entries never reference — borders, data-viz, scrim; the shadcn-vue mapping in `theme.css` uses them, the linter cannot see it) |
| Export | `npx @google/design.md@0.5.0 export --format css-tailwind DESIGN.md > console/web/src/styles/tokens.export.css` (one Tailwind v4 `@theme`: `--color-light-*`, `--color-dark-*`, fonts, sizes, weights, radii, spacing) |
| Themes | light and dark, same role names. The export has no theme selectors and no motion, so `console/web/scripts/theme.mjs` writes `console/web/src/styles/theme.css`: `:root` = the light roles, `.dark` = the dark roles, each a `var()` of the export (no literal), motion read from DESIGN.md's front matter |
| shadcn-vue mapping file | `console/web/src/styles/theme.css`, "shadcn-vue variables → roles" block — the only place a shadcn-vue variable is set (`--background` → `surface-default`, `--primary` → `accent-solid`, `--ring` → `border-focus`, `--sidebar*` → the sidebar roles, `--radius` → `rounded.md`) |
| shadcn-vue | CLI `shadcn-vue@2.9.0` with `npx` only; style `reka-nova` (`console/web/components.json`, hand-written); every copy restyled to sketch A's classes and listed in `console/web/src/components/ui/PROVENANCE.md` |
| Fixed test widths | **1600, 1280, 760, 375** px (the sketch drill's widths) |
| Density | compact: rows `row` 32 px, controls `control` 28 px |
| Drift checks | `pnpm --filter @mainactordev/steward-console-web test` (`scripts/design.test.ts`: DESIGN.md token block = sheet A, `theme.css` = `theme.mjs` output, no font import or remote URL in the CSS); `console/web/scripts/design-check.sh` (lint 0 errors + export equal to the committed file; needs the network for `npx`) |
| G1 | `console/web/scripts/g1.sh [base]`: the skill's `g1-token-literals.sh console/web src/styles/tokens.export.css --changed <base>` minus the vendored `shadcn-vue.css` (waived, [`debt.md`](debt.md)); needs ripgrep; run in CI |
| Anti-pattern scan | `npx impeccable@4.13.16 detect src` (after `impeccable telemetry off`): 0 `design-system-*` findings; 1 `side-tab` warning on `.tbl tbody tr[aria-selected]`, sketch A's selected-row stripe (`base.css`) kept 1:1 for the 3.3 runs list |
| Waivers | [`debt.md`](debt.md) |
| Component docs | [`components.md`](components.md) (in place of Storybook pages, D3) |

Changing a token: edit `DESIGN.md` first, lint, re-export, `pnpm --filter @mainactordev/steward-console-web theme`,
then sweep the code; never a literal in a component (`ui-design-system` "changing the contract").
