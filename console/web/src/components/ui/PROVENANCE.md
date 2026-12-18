# Provenance of the copied shadcn-vue components

Copied with the shadcn-vue CLI **2.9.0** (`npx shadcn-vue@2.9.0 add …`, style `reka-nova`, Tailwind v4, base `reka`)
into a scratch project on 2026-12-18, then moved here; the CLI never ran in this package (P15: it would add
`shadcn-vue` and `cn` as dependencies and a Google Fonts `@import`). Primitives: `reka-ui` 2.12.0. Every copy imports
`cn` from `@/lib/utils` (clsx 2.1.1 + tailwind-merge 3.7.3) instead of the `cn` package. Upgrades: `npx
shadcn-vue@<version> add <item> --diff` in a scratch project, then merge by hand keeping the edits below.

Every copy is **restyled to sketch A**: its Tailwind class strings are replaced by sketch A's own classes
(`sketches/console/src/base.css`, `variant-a.css`), which `src/styles/app.css` defines on the DESIGN.md tokens. Only
the files a 3.2 screen uses are kept (`ui-design-system`: no component without a consumer).

| Directory | Registry item | Files kept | Local edits |
|---|---|---|---|
| `alert/` | `alert` | `Alert.vue`, `index.ts` | variants = `.callout` + `danger` / `warning` / `info` (stock `default` / `destructive`); `role` is a prop (stock: always `alert`; the sketch's info and warning callouts are not alerts); title, description and action parts not copied |
| `badge/` | `badge` | `Badge.vue`, `index.ts` | variants = the status pill tones `.pill-success/danger/warning/info/neutral` (stock primary/secondary/destructive/outline/ghost/link) |
| `button/` | `button` | `Button.vue`, `index.ts` | variants = `.btn` + `btn-primary` (default) / `btn-secondary` / `btn-ghost` / `btn-danger`; sizes default / `btn-sm` / `btn-icon-sm` (stock Tailwind strings, `outline`, `link`, `xs`, `lg`, `icon*` sizes removed) |
| `command/` | `command` | `Command.vue`, `CommandInput.vue`, `CommandList.vue`, `CommandItem.vue`, `CommandEmpty.vue`, `index.ts` | `CommandInput` renders sketch A's `.search` label (icon + input) instead of the stock `InputGroup`, so `input-group` and `textarea` are not copied; `CommandItem` reads the group context with a `null` fallback (the stock `useCommandGroup()` throws when an item is not inside a `CommandGroup`, and no group is kept: the switcher's list rendered empty until the e2e gate caught it); `CommandItem`'s built-in check icon removed (the switcher draws its own on the current project); stock colours removed; `CommandDialog`, `CommandGroup`, `CommandSeparator`, `CommandShortcut` not kept (the index still exports the group context `CommandItem` reads) |
| `dialog/` | `dialog` | `Dialog.vue`, `DialogClose.vue`, `DialogContent.vue`, `DialogOverlay.vue`, `DialogTitle.vue`, `DialogDescription.vue`, `index.ts` | content = `.dlg` (480 px; `.dlg-wide` 640 px), overlay = `.dlg-backdrop` (`scrim` at 45 %; stock `bg-black/10` + backdrop blur removed); title/description unstyled (the composite `AppDialog` lays out sketch A's head/body/foot); the fade animation kept |
| `dropdown-menu/` | `dropdown-menu` | `DropdownMenu.vue`, `DropdownMenuTrigger.vue`, `DropdownMenuContent.vue`, `DropdownMenuItem.vue`, `index.ts` | `modal` defaults to **false** (stock true: a modal menu sets `aria-hidden` on the page while its focusable elements stay, axe `aria-hidden-focus`; Esc and an outside click still close it and focus returns to the button); content = `.pop`, item = `.menu-item` (sketch A's menu list); sub-menus, checkbox/radio items, labels, separators, shortcuts not kept |
| `input/` | `input` | `Input.vue`, `index.ts` | no own classes: `.field input` (base.css) styles it |
| `native-select/` | `native-select` | `NativeSelect.vue`, `index.ts` | wrapper = `.select-wrap`, chevron = `.select-chev` 14 px (sketch admin.js:116); option/optgroup components not kept (plain `<option>`) |
| `popover/` | `popover` | `Popover.vue`, `PopoverTrigger.vue`, `PopoverContent.vue`, `index.ts` | content = `.pop`; anchor, header, title, description not kept |
| `sheet/` | `sheet` | `Sheet.vue`, `SheetContent.vue`, `SheetOverlay.vue`, `SheetTitle.vue`, `SheetDescription.vue`, `index.ts` | content keeps only position + slide animation (the sidebar passes `.a-side .a-side-drawer`); **the stock `data-[side=left]:w-3/4 sm:max-w-sm` (a 384 px drawer) is removed** (D8, plan §10.7 row 6); the stock `z-50` is removed so sketch A's stacking holds (drawer 30 and scrim 29 from `.a-side-drawer` / `.a-side-scrim`, popovers and menus 40 above them: the user menu opened inside the drawer was under it and could not be clicked); overlay = `.a-side-scrim` (`scrim` at 35 %) |
| `sidebar/` | `sidebar` | `Sidebar.vue`, `SidebarProvider.vue`, `utils.ts`, `index.ts` | **D8**: width = the DESIGN.md `sidebar` token (232 px; stock 16rem) docked and in the drawer (stock 18rem); docked from **1024 px** (stock 768); the **Ctrl/⌘+B shortcut** and the **`sidebar_state` cookie** (read and write) removed; `TooltipProvider` removed (no tooltips); the wrapper is sketch A's `.a-shell` grid and the docked sidebar is the `.a-side` grid column (stock: a fixed container + a gap element); only the off-canvas behaviour is kept; menus, groups, items, rail, trigger, inset, input, skeleton, separator not copied (sketch A's own markup in `layouts/ShellLayout.vue`) |
| `skeleton/` | `skeleton` | `Skeleton.vue`, `index.ts` | a `<span class="skel">` (sketch A's bar); **`animate-pulse` removed** (DESIGN.md: nothing pulses or loops) |
| `sonner/` | `sonner` (`vue-sonner` 2.1.0) | `Sonner.vue`, `index.ts` | one unstyled toast with the `.toast` class at the bottom centre (sketch core.js:155); the per-type icons and the inline colour variables (`hsl(var(--popover) / 0.9)` …) removed |
| `table/` | `table` | `Table.vue`, `TableHeader.vue`, `TableBody.vue`, `TableRow.vue`, `TableHead.vue`, `TableCell.vue`, `index.ts` | wrapper = `.table-wrap` with `v-scroll-focus` (`tabindex="0"` only while the table scrolls sideways: WCAG 2.1.1, axe `scrollable-region-focusable`), table = `.tbl`; cell/row classes removed (`.tbl` styles them); caption, empty, footer not kept |

Not copied although phase-3 plan §10.4 lists them: `tooltip` (sketch A shows long values in `title` attributes, it
draws no tooltip) and `separator` (sketch A draws borders, no separator element). `tabs` comes with stage 3.3.

## Vendored

| File | Source | Version |
|---|---|---|
| `src/styles/shadcn-vue.css` | `shadcn-vue/dist/tailwind.css` (the package's `./tailwind.css` export: custom variants, `scroll-fade` and `shimmer` utilities, accordion keyframes), unchanged | shadcn-vue 2.9.0 |
