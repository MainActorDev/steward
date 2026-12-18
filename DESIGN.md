---
version: alpha
name: Steward Console
description: Design system of the Steward Console web app (token sheet A, "Slate ledger"). Cool slate neutrals, one blue accent, compact density (32 px rows), 4 px radius. Light and dark use the same role names.
colors:
  primary: "#2563eb"
  light:
    surface-sunken: "#f1f5f9"
    surface-default: "#ffffff"
    surface-raised: "#ffffff"
    surface-overlay: "#ffffff"
    surface-hover: "#f1f5f9"
    surface-selected: "#eff6ff"
    text-primary: "#0f172a"
    text-secondary: "#475569"
    text-disabled: "#94a3b8"
    text-inverse: "#ffffff"
    text-link: "#1d4ed8"
    border-subtle: "#e2e8f0"
    border-default: "#cbd5e1"
    border-control: "#64748b"
    border-strong: "#64748b"
    border-focus: "#2563eb"
    accent-solid: "#2563eb"
    accent-hover: "#1d4ed8"
    accent-text: "#1d4ed8"
    accent-subtle: "#dbeafe"
    accent-on: "#ffffff"
    status-success-bg: "#ecfdf5"
    status-success-border: "#6ee7b7"
    status-success-text: "#047857"
    status-success-solid: "#059669"
    status-warning-bg: "#fffbeb"
    status-warning-border: "#fcd34d"
    status-warning-text: "#b45309"
    status-warning-solid: "#d97706"
    status-danger-bg: "#fef2f2"
    status-danger-border: "#fca5a5"
    status-danger-text: "#b91c1c"
    status-danger-solid: "#dc2626"
    status-info-bg: "#f0f9ff"
    status-info-border: "#7dd3fc"
    status-info-text: "#0369a1"
    status-info-solid: "#0284c7"
    dataviz-cat-1: "#2563eb"
    dataviz-cat-2: "#c2410c"
    dataviz-cat-3: "#0f766e"
    dataviz-cat-4: "#9333ea"
    dataviz-cat-5: "#be185d"
    dataviz-cat-6: "#64748b"
    scrim: "#0f172a"
  dark:
    surface-sunken: "#020617"
    surface-default: "#0f172a"
    surface-raised: "#1e293b"
    surface-overlay: "#1e293b"
    surface-hover: "#1e293b"
    surface-selected: "#172554"
    text-primary: "#f1f5f9"
    text-secondary: "#a6b3c6"
    text-disabled: "#64748b"
    text-inverse: "#0f172a"
    text-link: "#93c5fd"
    border-subtle: "#1e293b"
    border-default: "#334155"
    border-control: "#64748b"
    border-strong: "#7c8ba1"
    border-focus: "#60a5fa"
    accent-solid: "#60a5fa"
    accent-hover: "#93c5fd"
    accent-text: "#93c5fd"
    accent-subtle: "#172554"
    accent-on: "#020617"
    status-success-bg: "#022c22"
    status-success-border: "#047857"
    status-success-text: "#6ee7b7"
    status-success-solid: "#10b981"
    status-warning-bg: "#3b1d04"
    status-warning-border: "#b45309"
    status-warning-text: "#fcd34d"
    status-warning-solid: "#f59e0b"
    status-danger-bg: "#450a0a"
    status-danger-border: "#b91c1c"
    status-danger-text: "#fca5a5"
    status-danger-solid: "#ef4444"
    status-info-bg: "#082f49"
    status-info-border: "#0369a1"
    status-info-text: "#7dd3fc"
    status-info-solid: "#0ea5e9"
    dataviz-cat-1: "#60a5fa"
    dataviz-cat-2: "#fb923c"
    dataviz-cat-3: "#2dd4bf"
    dataviz-cat-4: "#c084fc"
    dataviz-cat-5: "#f472b6"
    dataviz-cat-6: "#94a3b8"
    scrim: "#020617"
typography:
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    fontFeature: '"tnum" 1'
  body-strong:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    fontFeature: '"tnum" 1'
  small:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    fontFeature: '"tnum" 1'
  label:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  heading-sm:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
  heading-md:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
  heading-lg:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, Liberation Mono, monospace"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
rounded:
  none: 0px
  sm: 2px
  md: 4px
  lg: 4px
  full: 9999px
spacing:
  "0": 0px
  "1": 2px
  "2": 4px
  "3": 6px
  "4": 8px
  "5": 12px
  "6": 16px
  "7": 20px
  "8": 24px
  "9": 32px
  "10": 40px
  "11": 48px
  "12": 64px
  row-compact: 32px
  row-default: 40px
  row: 32px
  control: 28px
  sidebar: 232px
  detail-panel: 380px
  page-gutter: 16px
motion:
  fast:
    duration: 120ms
    timingFunction: cubic-bezier(0.2, 0, 0.38, 0.9)
  standard:
    duration: 200ms
    timingFunction: cubic-bezier(0.2, 0, 0.38, 0.9)
components:
  button-primary-light:
    backgroundColor: "{colors.light.accent-solid}"
    textColor: "{colors.light.accent-on}"
    rounded: "{rounded.md}"
  button-primary-dark:
    backgroundColor: "{colors.dark.accent-solid}"
    textColor: "{colors.dark.accent-on}"
    rounded: "{rounded.md}"
  page-light:
    backgroundColor: "{colors.light.surface-default}"
    textColor: "{colors.light.text-primary}"
  page-dark:
    backgroundColor: "{colors.dark.surface-default}"
    textColor: "{colors.dark.text-primary}"
  meta-on-sunken-light:
    backgroundColor: "{colors.light.surface-sunken}"
    textColor: "{colors.light.text-secondary}"
  meta-on-raised-dark:
    backgroundColor: "{colors.dark.surface-raised}"
    textColor: "{colors.dark.text-secondary}"
  pill-danger-light:
    backgroundColor: "{colors.light.status-danger-bg}"
    textColor: "{colors.light.status-danger-text}"
  pill-danger-dark:
    backgroundColor: "{colors.dark.status-danger-bg}"
    textColor: "{colors.dark.status-danger-text}"
  pill-warning-light:
    backgroundColor: "{colors.light.status-warning-bg}"
    textColor: "{colors.light.status-warning-text}"
  pill-warning-dark:
    backgroundColor: "{colors.dark.status-warning-bg}"
    textColor: "{colors.dark.status-warning-text}"
  pill-success-light:
    backgroundColor: "{colors.light.status-success-bg}"
    textColor: "{colors.light.status-success-text}"
  pill-success-dark:
    backgroundColor: "{colors.dark.status-success-bg}"
    textColor: "{colors.dark.status-success-text}"
  pill-info-light:
    backgroundColor: "{colors.light.status-info-bg}"
    textColor: "{colors.light.status-info-text}"
  pill-info-dark:
    backgroundColor: "{colors.dark.status-info-bg}"
    textColor: "{colors.dark.status-info-text}"
  row-selected-light:
    backgroundColor: "{colors.light.surface-selected}"
    textColor: "{colors.light.text-primary}"
  row-selected-dark:
    backgroundColor: "{colors.dark.surface-selected}"
    textColor: "{colors.dark.text-primary}"
  nav-active-light:
    backgroundColor: "{colors.light.accent-subtle}"
    textColor: "{colors.light.accent-text}"
  nav-active-dark:
    backgroundColor: "{colors.dark.accent-subtle}"
    textColor: "{colors.dark.accent-text}"
  link-light:
    backgroundColor: "{colors.light.surface-default}"
    textColor: "{colors.light.text-link}"
  link-dark:
    backgroundColor: "{colors.dark.surface-default}"
    textColor: "{colors.dark.text-link}"
  meta-on-default-light:
    backgroundColor: "{colors.light.surface-default}"
    textColor: "{colors.light.text-secondary}"
  meta-on-sunken-dark:
    backgroundColor: "{colors.dark.surface-sunken}"
    textColor: "{colors.dark.text-secondary}"
  nav-hover-light:
    backgroundColor: "{colors.light.surface-hover}"
    textColor: "{colors.light.text-primary}"
  nav-hover-dark:
    backgroundColor: "{colors.dark.surface-hover}"
    textColor: "{colors.dark.text-primary}"
  panel-light:
    backgroundColor: "{colors.light.surface-raised}"
    textColor: "{colors.light.text-primary}"
  panel-dark:
    backgroundColor: "{colors.dark.surface-raised}"
    textColor: "{colors.dark.text-primary}"
  menu-light:
    backgroundColor: "{colors.light.surface-overlay}"
    textColor: "{colors.light.text-primary}"
  menu-dark:
    backgroundColor: "{colors.dark.surface-overlay}"
    textColor: "{colors.dark.text-primary}"
  tooltip-light:
    backgroundColor: "{colors.light.text-primary}"
    textColor: "{colors.light.text-inverse}"
  tooltip-dark:
    backgroundColor: "{colors.dark.text-primary}"
    textColor: "{colors.dark.text-inverse}"
  button-primary-hover-light:
    backgroundColor: "{colors.light.accent-hover}"
    textColor: "{colors.light.accent-on}"
  button-primary-hover-dark:
    backgroundColor: "{colors.dark.accent-hover}"
    textColor: "{colors.dark.accent-on}"
---

# Steward Console — design system (sheet A, "Slate ledger")

The contract of `console/web`: sheet A of the phase 2 sketch round (`sketches/console/design-a.DESIGN.md`), picked by the owner with sketch variant A on 2026-12-18. Exported to `console/web/src/styles/tokens.export.css`; `console/web/scripts/theme.mjs` maps the roles onto the light and dark themes and shadcn-vue's variables (`docs/design-system/README.md`).

## Overview

A dense operator console: people scan many runs and spans, compare numbers and jump into one trace. The look is quiet and tool-like (cool slate greys, one blue accent used for the primary action, links, focus and the selected row). Density is compact by default (32 px rows), because the main screens are long tables and a span tree.

## Colors

- Neutrals are Tailwind's slate ramp (hex values copied, not classes): step jobs follow the Radix model (backgrounds, hover/selected, borders, text).
- **Accent (blue 600 light / blue 400 dark)**: primary buttons, links, focus ring, selected nav item. Never used for status.
- **Status** has four roles per status (`bg`, `border`, `text`, `solid`). Status is never shown by colour alone: every pill has an icon and a word.
- **Data-viz** (`dataviz-cat-1…6`) is its own namespace, applied in fixed order (model, tool, run/sub-run, workflow, other); each colour is ≥ 3:1 against `surface-default` in its theme.
- Dark mode lifts each layer one step (`surface-default` → `surface-raised`) instead of adding shadows.
- **Form-control boundaries** (text inputs, native selects, textareas, search fields) use `border-control` (slate 500 in both themes), never `border-default`. Sheet A drew them in `border-default` (1.48:1 light, 1.41:1 dark), below WCAG 1.4.11's 3:1 for the boundary of a UI component; the owner chose on 2026-12-18 to darken them (a deviation from the sketch). `border-control` is the lightest slate step that reaches 3:1 on every surface a field sits on or is filled with: ≥ 4.34:1 in light, ≥ 3.07:1 in dark. Table, card, section and overlay dividers stay `border-subtle` / `border-default`. Focus stays the 2 px `border-focus` outline outside the boundary; an invalid field takes `status-danger-solid`.

Contrast (WCAG 2.2, computed by `tools/contrast.mjs`, full table in `README.md`): every text role ≥ 4.5:1 on every surface it sits on, `border-strong`, `border-focus` and every `dataviz`/`status-solid` ≥ 3:1 on `surface-default`; `border-control` ≥ 3:1 on every surface in its theme (the e2e gate enforces it on every rendered control).

## Typography

- One sans (`system-ui` stack: SF Pro, Segoe UI, Roboto) and one mono (`ui-monospace` stack: SF Mono, Menlo, Consolas). No web fonts: the Console must work offline on a private server.
- Body 14/20, small 12/16, headings 16/20/24. Weights 400/500/600 only.
- Every number uses tabular figures (`font-variant-numeric: tabular-nums`) and is right-aligned in tables.
- IDs (run, span, trace, session, key ids) are mono 12/16 with middle truncation.

## Layout

- 4 px base, 8 px rhythm: spacing steps 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64.
- Density mode **compact**: table rows 32 px (`row`), controls 28 px (`control`). `row-default` (40 px) is the comfortable mode of the same components.
- Shell: a 232 px left sidebar (`sidebar`) with the project switcher at its top; below 1024 px it becomes an off-canvas drawer opened from a top bar.
- Detail: a right panel of 380 px (`detail-panel`) beside the trace; on the runs list it is a drawer over the table.

## Elevation & Depth

Flat. Hierarchy comes from borders (`border-subtle`, `border-default`) and surface steps. Only overlays (drawer, dialog, menu) get one shadow, and in dark mode they rely on the lighter `surface-overlay` instead.

## Shapes

Radius 4 px on controls, panels and pills (`rounded.md`); 2 px on bars in charts and the waterfall; full only on avatar initials.

## Motion & Micro-interaction

- Drawers and dialogs: `standard` (200 ms, productive easing). Hover and focus: `fast` (120 ms) colour changes only.
- Nothing pulses or loops. A running run shows its elapsed time counting, which is information, not decoration.
- Under `prefers-reduced-motion: reduce` every transition is 0 ms.

## Voice & Content Strategy

- Plain, factual, sentence case. No exclamation marks, no emoji.
- One word per concept: **run**, **span**, **trace**, **session**, **model call**, **tool call**, **tokens**, **cost**, **key**, **project**.
- Unknown cost is written **unpriced**, never `$0.00`. A run with no end 24 h after it was received is **abandoned**.
- Errors: what happened, how to fix it, then the request id and the server's `code`.
- Destructive buttons name the verb and the object: "Revoke key", "Delete project", "Disable user".

## Components

The phase 3 build maps these roles onto shadcn-vue's variables (`--background` → `surface-default`, `--primary` → `accent-solid`, `--input` → `border-control`, `--ring` → `border-focus` …) in one mapping block. Components used by the sketch: button (primary, secondary, ghost, destructive), input, select, combobox (project switcher), badge/status pill, table (TanStack), tabs, dialog, sheet (drawer), dropdown menu, tooltip, skeleton, alert, treegrid (span tree, a new composite), bar chart (SVG).

## Do's and Don'ts

- Do use tokens only; no raw colours in components.
- Do show status with icon + word + colour.
- Do keep cost `null` as "unpriced" and exclude it from totals with a visible count.
- Don't use gradients, glows, pulsing dots or emoji icons.
- Don't nest cards or use card grids in place of tables.
- Don't use the accent for status, or a status colour for actions other than destructive ones.
- Don't draw a form control's boundary in `border-default` or `border-subtle`: it is `border-control` (≥ 3:1).
