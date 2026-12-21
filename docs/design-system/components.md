# Console web composites

In place of Storybook doc pages (phase-3 plan D3, the G3 waiver in [`debt.md`](debt.md)). Every composite lives in
`console/web/src/components/`, is built on the shadcn-vue copies in `components/ui/` (see their
[`PROVENANCE.md`](../../console/web/src/components/ui/PROVENANCE.md)) and styles only with sketch A's classes on the
`DESIGN.md` tokens. States are tested with `@vue/test-utils` (`composites.test.ts`, `ui/copies.test.ts`) and swept on
real pages by the e2e gate (`console/web/e2e/a11y.spec.ts`: axe, contrast, overflow at 1600 / 1280 / 760 / 375 ×
light / dark). Every form control (`FormField`, the `Input` / `NativeSelect` / `CommandInput` copies, `RunFilters`)
draws its boundary in `border-control`, ≥ 3:1 on every surface (WCAG 1.4.11, gated); dividers stay `border-default`. Lifecycle: `new` = added in stage 3.2; `3.3` = added in stage 3.3 (tested in `monitoring.test.ts`);
`changed 3.3` = a 3.2 composite stage 3.3 extended; `stable` = unchanged since an earlier stage.

Reuse order before adding one (`ui-design-system`): an in-repo composite → a shadcn-vue item → a raw Reka part → a new
composite.

## Status and values

| Composite | When to use | Props | States (screen that shows each) | Keyboard | Sketch | Lifecycle |
|---|---|---|---|---|---|---|
| `StatusPill` | any status: never colour alone | `status`, `label?` | every status of `status.ts`: `active`, `revoked`, `invited`, `disabled`, … with icon + word + tone; an unknown status shows raw, neutral (Users, Projects → keys) | none | `core.js:120-126` | new |
| `CostCell` | a cost | `cost`, `unpricedCalls?`, `compact?` | priced; unpriced (never `$0.00`); partly unpriced with the count (3.3 screens; unit-tested now) | none | `core.js:37-41` | new |
| `IdCell` + `CopyButton` | an id or a secret value | `id`, `keep?`, `copy?`, `copyLabel?`; `text`, `label?` | middle-truncated with the full value in `title`; with Copy (toast "Copied") (keys table, key-once dialog, invite link) | Copy is a button: Enter / Space | `core.js:55-56, :141` | new |
| `RelTime` | a timestamp | `iso`, `empty?` | relative + absolute UTC in `title`; `empty` text when null ("never": Last used, Last event) | none | `core.js:48-53` | new |

## Page parts

| Composite | When to use | Props | States (screen) | Keyboard | Sketch | Lifecycle |
|---|---|---|---|---|---|---|
| `PageHeader` | the top of every shell page | slots: default (title), `crumbs`, `sub`, `actions` | with and without actions (admin vs member, every admin page) | none | `variant-a.js:57, :96, :137` | new |
| `ProblemBlock` | a failed read | `error`, `retry?`, `text?` (own title / detail / fix: the trace 404 with the retention days) | title, detail, fix, `status CODE`, "request <id>", "Retry after N s" (503), Retry; network error (every page's `error` state; 403 problem page; 503) | Retry is a button | `core.js:129-136` | new |
| `EmptyState` | nothing to show yet | `title`, `left?`, slot `actions` | the screen's empty copy and its one action (Projects, keys, Audit, not found) | the action | `core.js:138` | new |
| `SkeletonRows` | a table loading | `rows`, `cols?`, `head?`, `num?` | bars in the table's layout, no pulse; with `head` the table's own header stays (Runs); a Tab stop only when it scrolls (every page's `loading` state) | none | `core.js:139`, `blocks.js:93` | changed 3.3 |
| `SkeletonBlock` | a block loading (System, the trace) | `lines` | bars of the sketch's widths | none | `core.js:140` | 3.3 |
| `MemberNote` | instead of admin actions | none | members on every admin page | none | `core.js:142` | new |
| `FormAlert` | a refused form | `message`, `fix?`, `code` | 401, 409, 410, 429 on the auth cards and dialogs | none | `blocks.js:45` | new |
| `FormField` | a labelled input | `id`, `label`, `type?`, `autocomplete?`, `disabled?`, `error?`, `hint?`, `mono?` | hint; error (wired by `aria-describedby`, the field gets `aria-invalid`); disabled (member settings) | native | `blocks.js:10` | new |
| `AuthCard` | the signed-out screens | `title`, `form?` | Setup, Sign in, Invite, Reset, logins-off card | native form | `blocks.js:13` | new |
| `LoginsOffCard` | any auth route with logins off | none | the card with "Open runs" (the landing: the last project's Runs) | link | `blocks.js:14` | changed 3.3 |
| `ConnectSnippet` | the exporter snippet of a project | `projectId` | the page's own origin + `/v1/events`; scrolls (and is a Tab stop) only when it overflows | Tab when it scrolls | `blocks.js:103-107` | new |
| `KeysTable` | a project's keys | `keys`, `isAdmin` | active / revoked, ingest health (`ok · N rejected · SDK x`, dropped, clock skew pill), Revoke for admins; empty | Revoke buttons | `admin.js:29-37` | new |
| `ProjectSettings` | a project's settings | `project`, `isAdmin` | admin form; member read-only; "forever" → `null`; saved toast | native form | `admin.js:18-27` | new |
| `ProjectSwitcher` | the shell's project choice | `isAdmin` | the current project = the page's project, else the remembered one, else the first (`src/currentProject.ts`, shared with the narrow top bar); loading; "No project yet"; error in the popover; admin footer "Create or manage projects" | combobox: type to filter, ↑/↓, Enter picks, Esc closes and returns focus | `variant-a.js:39-53` | new |
| `UserMenu` | the shell's account menu | `me` | logins on (Change password, theme, Sign out); logins off (the note and the theme) | menu button: Enter / ↓ opens, ↑/↓, Esc returns focus | `variant-a.js:45, :55` | new |

## Monitoring (stage 3.3)

| Composite | When to use | Props | States (screen) | Keyboard | Sketch | Lifecycle |
|---|---|---|---|---|---|---|
| `KindIcon` | a span's kind | `kind`, `word` | run / sub-run / model / tool / other in the `kind-*` colours, the word in `title` and for screen readers (trace, errors, peek) | none | `blocks.js:146` | 3.3 |
| `LiveLine` | under a live page's title | `updatedAt` | "Live · updated N s ago"; "Live updates paused. Reconnecting in N s" + Reconnect (Runs) | Reconnect is a button | `blocks.js:113-115` | 3.3 |
| `RunFilters` | the Runs filters | `filters`, `agents`; emits `change` | search, status chips (`aria-pressed`), agent (native `select`), Clear all | native controls | `blocks.js:58-72` | 3.3 |
| `RunsTable` + `RunRowCells` | runs | `runs`, `running`, `runningTotal`, `selected`; `run` | "Running now (N)" group with each agent's current span, then "Finished"; running elapsed counts up, abandoned "no end"; the selected row marked | rows: Tab, Enter opens the peek | `variant-a.js:60-67`, `blocks.js:75-90` | 3.3 |
| `SideDrawer` | a right drawer over a list | `label`, `wide?`, `returnTo?` | scrim + non-modal panel (420 / 560 px); focus in on open, back to the row on close (peek, session) | Esc closes | `variant-a.css:58-66` | 3.3 |
| `RunPeek` | a run's summary | `run`, `projectId` | ok / error / running ("Now") / abandoned (callout); "Spans worth a look" from the trace (first five failed spans and sub-runs) | Open trace is focused first | `variant-a.js:72-93` | 3.3 |
| `SpanTreegrid` + `WaterfallBar` + `WaterfallAxis` | a run's spans | `tree`, `spans`, `selected`, `end`; emits `select`, `toggle` | expanded / collapsed rows, sub-run tag, error / denied pills, model cost, run rows with the subtree cost, bars on one axis (striped while open, warning-striped when abandoned) | APG treegrid: one Tab stop, ↑/↓, →/←, Home/End, Enter | `variant-a.js:102-117`, `blocks.js:121-152` | 3.3 |
| `SpanDetail` | one span | `span`, `spans`, `traceId`, `closable?` | run / model (requested vs served, attempts, four token kinds, cost or unpriced) / tool (invocation, argument and result sizes, interceptor decisions); the error callout (a denial names its hook and reason) | Close is a button | `blocks.js:169-190` | 3.3 |
| `SessionDrawer` | one session | `projectId`, `sessionId` | numbers, runs table with sub-runs indented under their parent; loading; error | Esc closes | `variant-a.js:121-129` | 3.3 |
| `UsageKpis` | the Usage numbers | `usage` | deltas against the previous period (up/down tone), the cost's unpriced note; all unpriced | none | `blocks.js:236-242` | 3.3 |
| `CostChart` | cost (or tokens) per day | `usage` | stacked bars by model in `dataviz-cat-*`, three y ticks, four x labels, legend with "(unpriced, not drawn)"; all unpriced → tokens; empty days draw nothing | none (`role="img"` + label, a `<title>` per bar) | `blocks.js:243-255` | 3.3 |
| `SystemBanners` | System health | `banners` | danger (`role="alert"`) / warning (`role="status"`), icon + title + what to do | none | `admin.js:79-81` | 3.3 |
| `JobsTable` | the scheduled jobs | `jobs` | ok / failed (the error expands to the stored details) / never run; schedule words, next run | details: Enter / Space | `admin.js:86-88` | 3.3 |
| `KeyHealthTable` | ingest health of every key | `keys` | dropped (warning), rejected, skew (warning pill over 5 min in the last 24 h, either sign; older muted with its date), SDK; "Content refused (24 h)" (4.3) | none | `admin.js:89-90` | 3.3, 4.3 |

## Run content (stage 4.3, sketch A1)

| Composite | When to use | Props | States (screen) | Keyboard | Sketch | Lifecycle |
|---|---|---|---|---|---|---|
| `ContentTab` | the span drawer's Content panel | `projectId`, `span`, `isAdmin` | meta line (items · redacted · stored) + "Delete run content" (admins); the dashed earlier-messages line linking to the span that holds them; "Sent to the model" / Reply / tool Arguments and Result; Load more; off / kept / expired / deleted / not stored / loading / error / member / logins off | Load more is a button; the panel is the `tabpanel` of `SpanDetail`'s APG tablist (←/→, Home/End, Enter/Space) | phase-4 A1 `content.js` | 4.3 |
| `ContentItem` | one stored item | `item`, `tool?` | role label #n · size · redacted count; text or code box; tool result with the Error pill (red box); cut item "of N KB"; sanitised U+FFFD count | none | A1 | 4.3 |
| `RedactionMarks` (`Marked`, `pieces`) | text with `[REDACTED:<class>]` markers | `text` | `<mark>` with the accessible name "redacted <class>"; `[image: …]` token dashed; never `v-html` | none | A1 | 4.3 |
| `ContentBox` | the "Run content" box in the run peek and session drawer | `scope` (`run` / `session`), `projectId`, `id`, `isAdmin`, `startedAt?` | stored (incl. sub-runs), redacted N values, kept until, deleted by …; Delete content (admins) | Delete content is a button | A1 shared peek / session | 4.3 |
| `ProjectContentSection` | the Project page's Run content section | `project`, `isAdmin` | switch with confirm; keep days with the span-days limit; the failing-rule banner; built-ins line; snippet; members read only | native controls; snippet region focusable | A1 project | 4.3 |
| `RedactionRulesEditor` | the project's redaction rules | `project`, `isAdmin` | rules table (# / Name / Pattern / Flags; "Timed out" pill; "No rules yet."), inline add/edit form with a sample and Test (disabled until typed), move up/down, remove; `RULE_INVALID` / `RULE_MATCHES_EMPTY` / `RULE_TOO_SLOW` / `TOO_MANY_RULES` inline; secret warning | buttons per row; table region focusable at 375 | A1 project | 4.3 |

## Dialogs

All are `AppDialog` (title + Close, body, actions; Reka `Dialog`: focus moves to the first field or action, is
trapped, Esc closes, focus returns to the opener or to `returnFocus`).

| Composite | When to use | Props | States (screen) | Sketch | Lifecycle |
|---|---|---|---|---|---|
| `AppDialog` | any dialog | `title`, `wide?`, `description?`, `returnFocus?`, v-model `open` | 480 px; 640 px `wide` | `core.js:147-153` | new |
| `ConfirmDialog` | a destructive confirmation | `title`, `confirmLabel`, `busy?`, `disabled?`, `error?` | idle; busy; refused (problem above the actions, stays open) (Disable user, Sign everyone out) | `admin.js:111, :131, :133` | new |
| `CreateProjectDialog` | new project | none | validation; 409 `PROJECT_EXISTS` inline on Id | `admin.js:106` | new |
| `CreateKeyDialog` → `KeyOnceDialog` | new key | `projectId`; `secret`, `keyId`, `scope`, `projectId` | label required; the secret shown once with Copy and the snippet | `admin.js:108-110` | new |
| `RevokeKeyDialog` | revoke a key | `projectId`, `keyrow` | confirm; refused | `admin.js:111` | new |
| `DeleteProjectDialog` | delete a project | `projectId` | counts from `delete-preview` before confirming; type the id to enable | `admin.js:113-115` | new |
| `DeleteContentDialog` | delete a run's, a session's or a whole project's content | `scope` (`run` / `session` / `project`), `projectId`, `id`, `contentOn?` | counts from the content delete preview; type the id to enable; the backups line with `backupKeepDays`; project scope refused while content is on ("turn it off first"); refused (problem stays open) | A1 shared dialogs | 4.3 |
| `AddUserDialog` → `InviteLinkDialog` | add a person | none; `name`, `url`, `expiresAt`, `renewed?` | 409 `EMAIL_TAKEN` inline; the link with Copy and its expiry; "New invite link" | `admin.js:116-117, :129` | new |
| `ChangeRoleDialog` | change a role | `user` | radios; 409 `LAST_ADMIN` above them | `admin.js:127` | new |
| `ResetHintDialog` | reset a password | `email` | the `steward-console admin reset <email>` line with Copy | `admin.js:130` | new |
| `ChangePasswordDialog` | change own password | none | too short; wrong current password; done (other sessions signed out) | `admin.js:135` | new |

## Not composites

`layouts/ShellLayout.vue` (sidebar, drawer, top bar, `main`) and `layouts/AppShell.vue` (the Sidebar provider) are the
shell; `pages/*` are the screens. The live client (`live/client.ts`) is not a component: one stream per browser,
shared over a `BroadcastChannel` (plan P26); `live/useLive.ts` maps its events to the queries they touch. The models
behind the monitoring composites are plain modules with unit tests: `trace.ts` (tree, waterfall, keys), `usageChart.ts`
(chart geometry), `system.ts` (banner words), `api/errorCodes.ts` (the SDK's codes and their meaning).
