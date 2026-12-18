# Design-system debt and gate waivers

One row per waiver of the `ui-design-system` verification gate (file, rule, reason, owner, date). A waiver is
revisited when its "revisit" condition comes true.

| File | Rule | Reason | Owner | Date | Revisit |
|---|---|---|---|---|---|
| `console/web` | **G3: Storybook `addon-vitest` with `a11y: { test: 'error' }`, per-component stories and doc pages** | Phase-3 plan §1a V3 / D3: the ~20 composites are each used on real pages that G4 sweeps at 4 widths × 2 themes × every drawn state with axe; Storybook would add 4 packages, browser-mode Vitest and a second rendering harness for the same states. G3 is `vue-tsc` + Vitest with `@vue/test-utils` (each composite in each state) + `vite build`; per-state accessibility, contrast and visuals run in G4/G5 on real pages; component docs live in [`components.md`](components.md) | repo owner | 2026-12-18 (stage 3.2) | when a composite is used outside the pages G4 sweeps |
| `console/web/src/styles/shadcn-vue.css` | G1 literals in vendored CSS | the vendored `shadcn-vue/tailwind.css` (2.9.0) holds utility definitions (`scroll-fade`, `shimmer`) with stock values, incl. `#000` stops in the `scroll-fade` mask gradients (mask alpha, not a colour on screen); no screen uses those utilities; kept whole so `shadcn-vue` upgrades diff cleanly | repo owner | 2026-12-18 | next shadcn-vue upgrade |
