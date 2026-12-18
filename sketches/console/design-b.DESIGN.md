---
version: alpha
name: Steward Console — candidate B "Stone workbench"
description: Draft token sheet for sketch variant B. Warm stone neutrals, one violet accent, default density (40 px rows), 6 px radius, mono numerals. Light and dark use the same role names.
colors:
  primary: "#6d28d9"
  light:
    surface-sunken: "#f5f5f4"
    surface-default: "#fafaf9"
    surface-raised: "#ffffff"
    surface-overlay: "#ffffff"
    surface-hover: "#f0efed"
    surface-selected: "#f5f3ff"
    text-primary: "#1c1917"
    text-secondary: "#57534e"
    text-disabled: "#a8a29e"
    text-inverse: "#fafaf9"
    text-link: "#6d28d9"
    border-subtle: "#e7e5e4"
    border-default: "#d6d3d1"
    border-strong: "#78716c"
    border-focus: "#7c3aed"
    accent-solid: "#6d28d9"
    accent-hover: "#5b21b6"
    accent-text: "#6d28d9"
    accent-subtle: "#ede9fe"
    accent-on: "#ffffff"
    status-success-bg: "#f0fdf4"
    status-success-border: "#86efac"
    status-success-text: "#15803d"
    status-success-solid: "#16a34a"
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
    dataviz-cat-1: "#6d28d9"
    dataviz-cat-2: "#c2410c"
    dataviz-cat-3: "#0f766e"
    dataviz-cat-4: "#0369a1"
    dataviz-cat-5: "#be185d"
    dataviz-cat-6: "#78716c"
    scrim: "#1c1917"
  dark:
    surface-sunken: "#0c0a09"
    surface-default: "#1c1917"
    surface-raised: "#292524"
    surface-overlay: "#292524"
    surface-hover: "#2f2a27"
    surface-selected: "#2e1065"
    text-primary: "#f5f5f4"
    text-secondary: "#b5afaa"
    text-disabled: "#78716c"
    text-inverse: "#1c1917"
    text-link: "#c4b5fd"
    border-subtle: "#292524"
    border-default: "#44403c"
    border-strong: "#8a837d"
    border-focus: "#a78bfa"
    accent-solid: "#a78bfa"
    accent-hover: "#c4b5fd"
    accent-text: "#c4b5fd"
    accent-subtle: "#2e1065"
    accent-on: "#1c1917"
    status-success-bg: "#052e16"
    status-success-border: "#15803d"
    status-success-text: "#86efac"
    status-success-solid: "#22c55e"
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
    dataviz-cat-1: "#a78bfa"
    dataviz-cat-2: "#fb923c"
    dataviz-cat-3: "#2dd4bf"
    dataviz-cat-4: "#38bdf8"
    dataviz-cat-5: "#f472b6"
    dataviz-cat-6: "#a8a29e"
    scrim: "#0c0a09"
typography:
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  body-strong:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
  small:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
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
    letterSpacing: -0.01em
  heading-lg:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.02em
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, Liberation Mono, monospace"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  numeric:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, Liberation Mono, monospace"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    fontFeature: '"tnum" 1, "zero" 1'
rounded:
  none: 0px
  sm: 4px
  md: 6px
  lg: 8px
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
  row: 40px
  control: 32px
  topbar: 52px
  detail-panel: 440px
  page-gutter: 24px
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

# Steward Console — candidate token sheet B ("Stone workbench")

Draft for the phase 2 sketch round. If the owner picks variant B, this sheet becomes the repo's `DESIGN.md` (lint, export, shadcn-vue mapping per `ui-design-system`). The role names are identical to candidate A; only values differ.

## Overview

A calmer, project-first workbench: people open one project, look at its runs and spend, and read one trace at a time in a split view. Warm stone greys, one violet accent (chosen because it collides with no status hue), default density (40 px rows) and slightly larger headings. Numbers are set in mono so columns of cost and tokens line up even outside tables.

## Colors

- Neutrals are Tailwind's stone ramp (hex values copied, not classes). The page (`surface-default`) is off-white; panels (`surface-raised`) are white, so a panel reads as a sheet on the page without a shadow.
- **Accent (violet 700 light / violet 400 dark)**: primary buttons, links, focus ring, the active tab underline. Never used for status.
- **Status** has four roles per status (`bg`, `border`, `text`, `solid`). Status is never shown by colour alone: every pill has an icon and a word.
- **Data-viz** (`dataviz-cat-1…6`) is its own namespace in fixed order (model, tool, run/sub-run, workflow, other); each ≥ 3:1 against `surface-default` and `surface-raised` in its theme.
- Dark mode lifts each layer one step (`surface-default` → `surface-raised`) instead of adding shadows.

Contrast (WCAG 2.2, computed by `tools/contrast.mjs`, full table in `README.md`): every text role ≥ 4.5:1 on every surface it sits on; `border-strong`, `border-focus`, every `dataviz` and `status-solid` ≥ 3:1 on `surface-default`.

## Typography

- One sans (`system-ui` stack) and one mono (`ui-monospace` stack). No web fonts: the Console must work offline on a private server.
- Body 14/20, small 12/16, headings 16/20/28 with slight negative tracking on the two larger sizes. Weights 400/500/600.
- **Numerals in mono** (`numeric`, 13/20, tabular, slashed zero) for cost, tokens, durations and counts; IDs in mono 12/16 with middle truncation.

## Layout

- 4 px base, 8 px rhythm: spacing steps 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64.
- Density mode **default**: table rows 40 px (`row`), controls 32 px (`control`). `row-compact` (32 px) is the dense mode of the same components.
- Shell: a 52 px top bar (`topbar`) holding the project switcher as a breadcrumb, then a tab strip for the project's pages. Settings (projects, keys, users, audit, system) is its own area with a left sub-navigation.
- The trace is a resizable split view: span tree on the left, detail on the right (`detail-panel` 440 px default). Below 1024 px the detail stacks under the tree.

## Elevation & Depth

Flat. Panels are white sheets on the off-white page with a `border-subtle` edge. Only overlays (menu, dialog) get one soft shadow; in dark mode they rely on the lighter `surface-overlay`.

## Shapes

Radius 6 px on controls and pills (`rounded.md`), 8 px on panels (`rounded.lg`), 4 px on chart bars and waterfall bars.

## Motion & Micro-interaction

- Dialogs and menus: `standard` (200 ms, productive easing). Hover and focus: `fast` (120 ms) colour changes only.
- Nothing pulses or loops. A running run shows its elapsed time counting.
- Under `prefers-reduced-motion: reduce` every transition is 0 ms.

## Voice & Content Strategy

- Plain, factual, sentence case. No exclamation marks, no emoji.
- One word per concept: **run**, **span**, **trace**, **session**, **model call**, **tool call**, **tokens**, **cost**, **key**, **project**.
- Unknown cost is written **unpriced**, never `$0.00`. A run with no end 24 h after it was received is **abandoned**.
- Errors: what happened, how to fix it, then the request id and the server's `code`.
- Destructive buttons name the verb and the object: "Revoke key", "Delete project", "Disable user".

## Components

The phase 3 build maps these roles onto shadcn-vue's variables (`--background` → `surface-default`, `--card` → `surface-raised`, `--primary` → `accent-solid`, `--ring` → `border-focus` …) in one mapping block. Components used by the sketch: button (primary, secondary, ghost, destructive), input, select, breadcrumb + combobox (project switcher), tabs, badge/status pill, table (TanStack), resizable split (shadcn-vue `Resizable`, Reka `Splitter`), dialog, dropdown menu, tooltip, skeleton, alert, treegrid (span tree, a new composite), bar chart (SVG).

## Do's and Don'ts

- Do use tokens only; no raw colours in components.
- Do show status with icon + word + colour.
- Do keep cost `null` as "unpriced" and exclude it from totals with a visible count.
- Don't use gradients, glows, pulsing dots or emoji icons.
- Don't nest cards or use card grids in place of tables.
- Don't use the accent for status, or a status colour for actions other than destructive ones.
