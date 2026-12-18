# Console web composites

In place of Storybook doc pages (phase-3 plan D3, the G3 waiver in [`debt.md`](debt.md)). Every composite lives in
`console/web/src/components/`, is built on the shadcn-vue copies in `components/ui/` (see their
[`PROVENANCE.md`](../../console/web/src/components/ui/PROVENANCE.md)) and styles only with sketch A's classes on the
`DESIGN.md` tokens. States are tested with `@vue/test-utils` (`composites.test.ts`, `ui/copies.test.ts`) and swept on
real pages by the e2e gate (`console/web/e2e/a11y.spec.ts`: axe, contrast, overflow at 1600 / 1280 / 760 / 375 ×
light / dark). Lifecycle: `new` = added in stage 3.2; `stable` = unchanged since an earlier stage.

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
| `ProblemBlock` | a failed read | `error`, `retry?` | title, detail, fix, `status CODE`, "request <id>", "Retry after N s" (503), Retry; network error (every page's `error` state; 403 problem page; 503) | Retry is a button | `core.js:129-136` | new |
| `EmptyState` | nothing to show yet | `title`, `left?`, slot `actions` | the screen's empty copy and its one action (Projects, keys, Audit, not found) | the action | `core.js:138` | new |
| `SkeletonRows` | a table loading | `rows`, `cols` | bars in the table's layout, no pulse (every page's `loading` state) | none | `core.js:139` | new |
| `MemberNote` | instead of admin actions | none | members on every admin page | none | `core.js:142` | new |
| `FormAlert` | a refused form | `message`, `fix?`, `code` | 401, 409, 410, 429 on the auth cards and dialogs | none | `blocks.js:45` | new |
| `FormField` | a labelled input | `id`, `label`, `type?`, `autocomplete?`, `disabled?`, `error?`, `hint?`, `mono?` | hint; error (wired by `aria-describedby`, the field gets `aria-invalid`); disabled (member settings) | native | `blocks.js:10` | new |
| `AuthCard` | the signed-out screens | `title`, `form?` | Setup, Sign in, Invite, Reset, logins-off card | native form | `blocks.js:13` | new |
| `LoginsOffCard` | any auth route with logins off | none | the card with "Open projects" | link | `blocks.js:14` | new |
| `ConnectSnippet` | the exporter snippet of a project | `projectId` | the page's own origin + `/v1/events`; scrolls (and is a Tab stop) only when it overflows | Tab when it scrolls | `blocks.js:103-107` | new |
| `KeysTable` | a project's keys | `keys`, `isAdmin` | active / revoked, ingest health (`ok · N rejected · SDK x`, dropped, clock skew pill), Revoke for admins; empty | Revoke buttons | `admin.js:29-37` | new |
| `ProjectSettings` | a project's settings | `project`, `isAdmin` | admin form; member read-only; "forever" → `null`; saved toast | native form | `admin.js:18-27` | new |
| `ProjectSwitcher` | the shell's project choice | `isAdmin` | the current project = the page's project, else the remembered one, else the first (`src/currentProject.ts`, shared with the narrow top bar); loading; "No project yet"; error in the popover; admin footer "Create or manage projects" | combobox: type to filter, ↑/↓, Enter picks, Esc closes and returns focus | `variant-a.js:39-53` | new |
| `UserMenu` | the shell's account menu | `me` | logins on (Change password, theme, Sign out); logins off (the note and the theme) | menu button: Enter / ↓ opens, ↑/↓, Esc returns focus | `variant-a.js:45, :55` | new |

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
| `AddUserDialog` → `InviteLinkDialog` | add a person | none; `name`, `url`, `expiresAt`, `renewed?` | 409 `EMAIL_TAKEN` inline; the link with Copy and its expiry; "New invite link" | `admin.js:116-117, :129` | new |
| `ChangeRoleDialog` | change a role | `user` | radios; 409 `LAST_ADMIN` above them | `admin.js:127` | new |
| `ResetHintDialog` | reset a password | `email` | the `steward-console admin reset <email>` line with Copy | `admin.js:130` | new |
| `ChangePasswordDialog` | change own password | none | too short; wrong current password; done (other sessions signed out) | `admin.js:135` | new |

## Not composites

`layouts/ShellLayout.vue` (sidebar, drawer, top bar, `main`) and `layouts/AppShell.vue` (the Sidebar provider) are the
shell; `pages/*` are the screens. The live client (`live/client.ts`) is not a component: one stream per browser,
shared over a `BroadcastChannel` (plan P26).
