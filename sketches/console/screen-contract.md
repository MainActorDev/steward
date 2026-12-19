# Steward Console — screen contract (phase 2 sketch round)

Source of truth for what each screen must do; both variants (`variant-a.html`, `variant-b.html`) implement every screen here. Field names are the server's real names (`console/server/src`, migrations `0001`–`0003`, `src/telemetry/events.ts`); fields for read routes that phase 3 has not built yet (runs, trace, sessions, errors, usage, system) are marked *(proposed, 3.1)* and use the column names of `spans`, `usage`, `job_runs` and `project_keys`.

Design references: `docs/design/20261216T092837Z-steward-console.md` (G1–G8, data model, accounts), plan `plans/20261216T045901Z-butler-console-v1-plan.md` §3.2 and §7.

## 0. Conventions for every screen

| Item | Rule |
|---|---|
| Roles | `admin` changes things; `member` reads everything (incl. other projects) and changes only their own password. With logins off the actor is `local (logins off)` with admin rights (E9). |
| Permission-denied | Members never see a button they cannot use: admin-only actions are **not rendered**, and the page header shows one line, "Members can view this page. An admin makes changes." A member who opens an admin-only URL (e.g. `…/keys/new`) gets the 403 page: `FORBIDDEN`, "Your role can't do this. Ask an admin." |
| Loading | Nothing under 1 s; then skeleton rows in the real layout (header, filters and chrome stay); over 10 s a line "Still loading" with a Cancel. |
| Error | Problem JSON from the server, shown as: title, detail, the fix, then `code` and request id in mono, plus Retry. `503 DB_BUSY` / `DB_UNAVAILABLE` show the `Retry-After` seconds. The rest of the shell stays usable. |
| Empty | Says what would be here and the one action that fills it (for members: who can do it). |
| Partial | Data that is incomplete is labelled, not hidden: **unpriced** cost (never `$0.00`), **abandoned** runs, **running** runs, "dropped N events" per key. |
| Long values | One line + ellipsis + full value in `title`; IDs middle-truncated (`7c1e…a9f2`) with a copy button; long error text wraps in detail panels only. |
| Numbers | Right-aligned, tabular; USD with `Intl.NumberFormat` (≥ 4 decimals under $0.01); tokens compact (`12.4K`) with exact value in `title`; durations `ms`/`s`/`m s`. |
| Time | Relative in lists ("3 min ago") with the absolute UTC time in `title`; absolute in detail panels. Shown time is the app's `ts`; `received_at` appears in detail when they differ by > 5 min (skew). |
| Status | Icon + word + colour, never colour alone. Run statuses: `running`, `ok`, `error`, `aborted`, `abandoned`; span statuses: `ok`, `error`, `denied`; workflow adds `paused`. |
| URL state | Filters, cursor and selected span live in the URL so a link reproduces the view. |

## 1. Shell, navigation and project switcher

**Task:** get to any destination for the current project, switch project, reach admin pages.

**Destinations (all G1–G8):**

| Group | Destination | Capability | Scope | In phase 3 build |
|---|---|---|---|---|
| Monitor | Runs (+ trace) | G2 | project | yes |
| Monitor | Sessions | G2 | project | yes |
| Monitor | Errors | G2 | project | yes |
| Monitor | Usage (cost & tokens) | G2 | project | yes |
| Control | Approvals | G5 | project | later (phase 6) |
| Control | Budgets | G4 | project | later (phase 5) |
| Control | Agents | G6 | project | later (phase 7) |
| Control | Evals | G7 | project | later (phase 8) |
| Admin | Projects & keys (incl. OTLP endpoint and serve keys, G8; content capture switch, G3) | G1 (+G3, G8 parts later) | global | yes (G3/G8 parts later) |
| Admin | Users & invites | G1 | global | yes |
| Admin | Audit log | G1 | global | yes |
| Admin | System | Q1, Q5 | global | yes |
| Run trace | Content tab in the span detail (G3) | G3 | span | later (phase 4) |

**Decision on not-yet-built destinations:** the sketch shows them **present but marked "Later"** (muted item, phase tag, a placeholder page that states what lands there); a mockup toggle hides them to show the phase 3 build. **The phase 3 build hides them** and keeps one nav registry where each later phase switches its entry on. Why: the sketch must prove every G1–G8 slot fits the navigation now (plan §7), but a shipped item that leads nowhere is a dead end for people installing the Console, and "coming soon" pages age badly in open source.

**Data:** `GET /api/auth/me` → `{ logins, actor: { kind, label, role }, user: { id, email, name, role, disabled, active, createdAt } | null }`; `GET /api/projects` → `{ projects: [{ id, name, retentionSpansDays, retentionUsageDays, createdAt, updatedAt }] }`.

**Primary action:** none (navigation).

**Project switcher:** combobox listing every project (`name`, `id` in mono), type-to-filter, current one checked; the URL carries the project (`/p/:projectId/...`); switching keeps the same page (Runs → Runs). Last used project remembered per browser.

**States:** no projects yet (admin: "Create a project"; member: "An admin creates projects") · loading (switcher skeleton) · error (switcher shows the problem; admin pages still work) · long project name (ellipsis, id shown in mono) · logins off (user menu shows "local (logins off)", no Sign out) · narrow widths (sidebar/tab strip collapses to a menu button; nothing scrolls the page sideways).

## 2. Setup (claim the first admin)

**Task:** the installer turns the claim token from `docker compose logs console` into the first admin account.
**Route:** `/setup`, public until the first admin exists. **API:** `POST /api/auth/setup { token, email, name, password }` → `201 { user }`.
**Data shown:** where to find the token (`docker compose logs console | grep 'CLAIM TOKEN'`), fields token, name, email, password (min 12, max 1,024), confirm password.
**Primary action:** "Create admin account" → signed-in Runs (or "Create your first project").
**States:** normal · submitting (button busy, fields locked) · `400 INVALID_REQUEST` (field errors inline, focus to first invalid field, form kept) · `410 TOKEN_USED_OR_EXPIRED` ("This claim token was already used. Sign in instead.") · `409 ALREADY_CLAIMED` (the setup page answers "Setup is done" with a link to Sign in) · `400` "logins are off" (the Console is in local mode; no setup needed) · long email.

## 3. Sign in

**Route:** `/login`. **API:** `POST /api/auth/login { email, password }` → `{ user }` + session cookie.
**Primary action:** "Sign in". Secondary: "Forgot password?" → explains that an admin runs `steward-console admin reset <email>` (no email sending).
**States:** normal · submitting · `401 UNAUTHENTICATED` "Wrong email or password." (never says which) · `429 RATE_LIMITED` "Too many failed sign-ins. Try again in N min." (from `Retry-After`) · `503 DB_UNAVAILABLE` · session expired (banner "You were signed out; sign in again" and return to the page you were on).

## 4. Accept invite

**Route:** `/invite#token=…` (token in the fragment, never sent in a log line). **API:** `POST /api/auth/accept-invite { token, password }` → `204`.
**Data shown:** "Set a password to join this Console", password + confirm (min 12), the rule shown before typing.
**Primary action:** "Set password and continue" → Sign in with the email pre-filled.
**States:** normal · mismatch / too short (inline) · `410 TOKEN_USED_OR_EXPIRED` ("This invite link was used or is older than 24 hours. Ask an admin for a new one.") · missing token in URL (same message).

## 5. Reset password

**Route:** `/reset#token=…`. **API:** `POST /api/auth/reset { token, password }` → `204`. Same layout as Accept invite; validity 1 hour; `410` says "older than 1 hour". After success every other session of that user is signed out (server rule), stated in the success line.

## 6. Account (own password)

**Route:** user menu → "Change password" (dialog). **API:** `POST /api/auth/password { currentPassword, newPassword }` → `204`; other sessions signed out.
**States:** wrong current password (`400`, "The current password is wrong.") · success toast "Password changed. Other sessions were signed out." · logins off: item not shown.

## 7. Runs list (G2)

**Task:** see what ran recently and what is running now; find the run that failed or cost too much; open its trace.
**Route:** `/p/:projectId/runs?status=&agent=&session=&q=&cursor=`. **API** *(proposed, 3.1)*: `GET /api/projects/:id/runs?cursor=&limit=50&status=&agentId=` → `{ runs: [...], next: <opaque cursor over (started_at, span_id)> | null }` (no exact totals); live: `GET /api/projects/:id/live` (SSE "runs changed" with run ids → refetch page 1).
**Row fields:** `status` (incl. derived `running` = no `ended_at`, `abandoned` = no end 24 h after `received_at`), `started_at` (relative), `run_id` (= the run span's `span_id`, mono, truncated), `agent_id` (+ `agent_version` later, G6), `session_id`, duration (`ended_at − started_at`, or elapsed for running), model calls, tool calls, tokens (sum of the 4 kinds from `usage`), cost (`sum(cost_usd)`; if any row unpriced: "$0.0412 + 2 unpriced"; if all unpriced: "unpriced"), `error_code` when not ok.
**Running now:** a section above the table with the runs that have no end and are < 24 h old (elapsed time counting, current hop, last span name), updated over SSE; a "Live" indicator with "updated N s ago"; when the stream drops: "Live updates paused. Reconnecting…" then "Reconnect".
**Filters:** status (multi), agent, session, text search on run id; visible as chips with "Clear all"; in the URL.
**Paging:** "Newer" / "Older" by cursor; no page numbers, no total count (design: no exact totals). Page size 50.
**Primary action:** open a run (row click → variant A: right drawer with summary + "Open trace"; variant B: the trace page).
**States:** normal · empty project ("No runs yet" + the `consoleExporter` snippet with this project's id; admin: "Create a key"; member: "Ask an admin for a project key") · empty after filters ("No runs match" + Clear filters) · loading (skeleton rows, filters usable) · error (problem JSON in the table area) · partial (unpriced, abandoned, running rows in the normal state) · live stream lost · long agent ids / session ids · member (no key button in the empty state).

## 8. Run trace (G2; G3 content later)

**Task:** understand one run: which calls happened in what order, how long each took, what each cost, and where it failed.
**Route:** `/p/:projectId/runs/:runId?span=`. **API** *(proposed, 3.1)*: `GET /api/projects/:id/traces/:traceId` → spans `{ span_id, parent_span_id, kind (run|model|tool|workflow), name, status, error_code, started_at, ended_at, received_at, agent_id, attrs }` + usage per model span `{ provider, model_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced }`. `attrs` carries the event fields kept as-is (E4): `hop`, `requestedModel`, `served.attempts`, `tool`, `invocationId`, `argBytes`, `resultBytes`, `decisions[]`, `stopReason`, `finalAnswer`.
**Header:** run status, agent, session (link), started (absolute), duration, hops, model calls, tool calls, tokens, cost (+ unpriced count), trace id and run id with copy.
**Tree + waterfall:** one treegrid row per span: expand/collapse, kind icon + name (`model.call` shows the served model, `tool.call` the tool name), status, duration, tokens, cost; a waterfall bar on a shared time axis; child runs (spawned agents sharing the trace) nest under their parent with their own run row. Keyboard: arrow keys move, Left/Right collapse/expand, Enter opens detail (APG treegrid).
**Detail panel (selected span):** kind, name, status + `error_code`, start/end (absolute, app clock) and `received_at`; model spans: requested vs served model, provider, `served.attempts` (retry), 4 token kinds, cost or "unpriced (no price known for this model)"; tool spans: tool, `invocationId`, `argBytes`, `resultBytes`, `decisions` (hook, action, reason); span id / parent id with copy; **Content** tab (G3, later: messages and tool args, redacted, escaped text).
**Primary action:** select a span. Secondary: "Next error" jumps to the next failed span; copy ids.
**States:** normal (~25 spans, one failed tool call and its retry, one unpriced model call, a sub-agent run) · running (open spans have no end; bars extend to "now" and grow; header says running) · abandoned (banner: "No end received 24 h after the last event. The app may have crashed; the tail of this run is missing.") · loading (header + skeleton tree) · error (404 `NOT_FOUND` "This run doesn't exist in this project or its spans were deleted by retention (365 days)") · very deep / long names (indent capped, names ellipsized, full name in detail) · narrow (detail becomes a drawer (A) or stacks under the tree (B)).

## 9. Sessions (G2)

**Task:** follow a conversation or workflow across its runs; see what a session cost.
**Route:** `/p/:projectId/sessions`, detail `/p/:projectId/sessions/:sessionId`. **API** *(proposed, 3.1)*: grouped by `session_id`: `{ session_id, runs, first_started_at, last_started_at, agents[], errors, tokens, cost_usd, unpriced }`, cursor-paged by last activity.
**Detail:** the runs of the session in time order (same row as the runs list) and the totals.
**States:** normal · empty ("No sessions yet. Runs get a session when the app passes `sessionId`.") · loading · error · runs without a session (not listed; a line says how many runs have none) · long session ids.

## 10. Errors (G2)

**Task:** see what is failing, how often, since when, and jump to an example.
**Route:** `/p/:projectId/errors?range=24h|7d|30d`. **API** *(proposed, 3.1)*: groups of failed spans by `(kind, name or tool, error_code)` → `{ kind, name, error_code, count, runs, first_seen, last_seen, sample_run_id }`; abandoned runs counted as their own group (`ABANDONED`, derived).
**Row:** error code (mono) + plain meaning (e.g. `TOOL_THREW` "the tool raised an exception", `PROVIDER_TIMEOUT`, `HOOK_DENIED`, `BUDGET_EXCEEDED`), where (tool or model), count, runs affected, last seen, a link to the newest run.
**Primary action:** open the newest run with that error at the failing span.
**States:** normal · empty ("No errors in the last 24 h") · loading · error · a code the UI does not know (shown raw, no meaning line).

## 11. Usage — cost and tokens (G2)

**Task:** know what the project spends, on which model and agent, per day; see how much is unpriced.
**Route:** `/p/:projectId/usage?range=7d|30d|90d&by=day|model|agent`. **API** *(proposed, 3.1)*: aggregates over `usage` by `date_trunc('day', ts)`, `model` (+ `provider`), `agent_id`: `{ calls, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, unpriced_calls, unpriced_tokens }`.
**Shows:** KPIs (cost, tokens, model calls, unpriced calls) each with the previous period; a daily bar chart of cost (stacked by model, legend with direct labels); tables by model and by agent. **Unpriced:** the totals exclude unpriced calls and say so next to the number ("excludes 18 unpriced calls, 412K tokens"); unpriced rows show "unpriced" in the cost column, never `$0.00`.
**Primary action:** change range / grouping.
**States:** normal (incl. one model fully unpriced) · empty ("No model calls in this range") · all unpriced (cost KPI reads "unpriced", chart shows tokens instead) · loading · error · long model ids.

## 12. Projects & keys (G1; G3 and G8 parts later)

**Task (admin):** create a project, set retention, create a key for an app and copy it once, revoke keys, delete a project. **Task (member):** see projects, keys and their last use.
**Routes:** `/admin/projects`, `/admin/projects/:id`. **API:** `GET /api/projects`, `GET /api/projects/:id`, `POST /api/projects { id, name, retentionSpansDays?, retentionUsageDays? }` (`409 PROJECT_EXISTS`, `400` id rule `^[a-z0-9][a-z0-9_-]{0,63}$`), `PATCH /api/projects/:id`, `DELETE /api/projects/:id { confirm: <id> }` → `{ deleted, rows }`, `GET /api/projects/:id/keys` → `{ keys: [{ id, projectId, label, scope, createdBy, createdAt, lastUsedAt, revokedAt }] }`, `POST /api/projects/:id/keys { label }` → `201 { key, secret }`, `POST /api/projects/:id/keys/:keyId/revoke`.
**Project list row:** name, `id` (mono), keys active, last event (*proposed*), retention (spans N days, usage "forever" when `retentionUsageDays` is null), created.
**Project detail:** settings form (name, retention spans days, retention usage days or forever); keys table (label, key id mono, scope, created by, created, last used, status active/revoked + date); per-key ingest health from `project_keys` (*proposed read*: `exporter_stats` summed → dropped, `rejected_total`, `skew_ms` flag, SDK version); "Connect an app" snippet; later: content capture switch + redaction rules (G3), OTLP endpoint `https://<host>/otlp` and serve keys (G8).
**Key shown once:** after "Create key", a dialog shows `stw_<keyId>_<secret>` in mono with Copy, the snippet `consoleExporter({ url: '<public url>/v1/events', key })`, and the sentence "This is the only time the key is shown. Only its hash is stored." Closing asks nothing more (the key list shows the new key id).
**Destructive:** "Revoke key" (confirm dialog naming the label and key id; apps using it get 401 and keep their queue), "Delete project" (type the project id to confirm; lists the row counts that will be deleted).
**States:** normal · no projects · project with no keys · one revoked key · key with dropped events and clock skew (warning pill) · loading · error · `409 PROJECT_EXISTS` inline · member (read-only; no create/revoke/delete) · long project name / label.

## 13. Users & invites (G1)

**Task (admin):** add people, pass on their invite link, change roles, disable people, sign everyone out. **Member:** see who has access.
**Route:** `/admin/users`. **API:** `GET /api/users` → `{ users: [{ id, email, name, role, disabled, active, createdAt }] }`; `POST /api/users { email, name, role }` → `201 { user, invite: { url, expiresAt } }`; `POST /api/users/:id/invite` → `{ invite }` (`409 ALREADY_ACTIVE`); `PATCH /api/users/:id { name?, role?, disabled? }` (`409 LAST_ADMIN`); `POST /api/sessions/revoke-all` → `{ deleted }`.
**Row:** name, email, role, state (active · invited, not yet joined (`active: false`) · disabled), created. Row menu (admin): Change role, New invite link (only while invited), Disable / Enable, "Reset password" → shows the CLI command (resets are CLI-only).
**Invite link shown once:** dialog with the URL (`<public url>/invite#token=…`), Copy, "valid for 24 hours, until <expiresAt>", and "No email is sent; pass the link on yourself."
**States:** normal (incl. one invited, one disabled user) · only you (empty-ish: "You are the only user") · loading · error · `409 EMAIL_TAKEN` inline · `409 LAST_ADMIN` ("You are the last enabled admin. Make someone else an admin first.") · member (read-only) · logins off (page explains users exist only when logins are on) · long names/emails.

## 14. Audit log (G1)

**Task:** see who changed what and when.
**Route:** `/admin/audit`. **API:** `GET /api/audit?before=&limit=50` → `{ entries: [{ id, at, actorLabel, action, targetType, targetId, detail }], next }`.
**Row:** time, actor (`actorLabel`, kept after the user is gone; `local (logins off)` and `cli` shown as such), action in words (`key_revoked` → "Revoked key"), target (type + id mono), a one-line summary of `detail` (e.g. "role member → admin"), expandable JSON. Filters *(proposed)*: action, actor. Paging: "Older" by `before` cursor.
**States:** normal · empty ("Nothing changed yet") · loading · error · long detail JSON (collapsed to one line, full on expand).

## 15. System (Q1, Q5; failure modes)

**Task (operator):** know the Console is healthy: ingest works, backups are good, jobs run, nothing is silently lost, the disk is not filling.
**Route:** `/admin/system`. **API** *(proposed, 3.3)*: `GET /api/system`.
**Shows:**
- **Banners** (top, only when true): retention missed 2 runs; disk at ≥ 80% of the configured budget; last backup older than 24 h; last restore check failed.
- **Ingest:** events/min, error rate, p95 ack latency, DB pool use (of 20), open SSE streams (of 200) and long-polls (of 200).
- **Storage:** DB size (`pg_database_size`), backup volume free bytes (from the backup job's `freeBytes`).
- **Jobs** (`job_runs`: `job`, `started_at`, `ended_at`, `result` ok/failed/skipped/running, `duration_ms`, `details`): backup (daily 03:00 UTC: file, bytes, pruned), restore check (weekly Sun 04:00: counts equal / differ, `staleDropped`), retention (hourly :17: `deleted` per table); last run, last success, next run; failed rows expand to `details.error`.
- **Per key ingest health:** project, key label, last used, dropped (sum over `exporter_stats` instances), `rejected_total`, clock skew (`skew_ms`, flagged at > 5 min), SDK version.
- **Unknown events** (`unknown_events`): count by `type`/`v` in 30 days (an app on a newer Steward).
**Primary action:** none; links to the key or job detail.
**States:** healthy · degraded (banner + failed job row + skewed key + dropped events) · backups off (`STEWARD_CONSOLE_BACKUP_DIR` unset: "Backups are off" warning with the setting name) · loading · error (`/readyz` failing: "The database is not reachable") · member (read-only; same data).

## 16. Later destinations (placeholders in the sketch, hidden in the phase 3 build)

| Destination | What it will hold (design) | Phase |
|---|---|---|
| Approvals (G5) | inbox of paused tool calls: tool, redacted args, run link, expiry countdown; Approve / Deny with reason / Edit args (admin only); live over SSE | 6 |
| Budgets (G4) | month-to-date spend vs soft and hard USD limits, unpriced share, webhook and its delivery log, alerts sent | 5 |
| Agents (G6) | agents, immutable versions, aliases (`prod`, `staging`) and moving them (admin, audited) | 7 |
| Evals (G7) | suites, runs per git SHA and agent version, gate verdict, trend, case results linked to traces | 8 |
| Content tab (G3) | redacted messages and tool args/results of a span, escaped text, truncated flag; drawn in phase 4, see §17 | 4 |
| OTLP & serve keys (G8) | endpoint `https://<host>/otlp`, serve-scope keys | 9 |

## 17. Run content (G3) — phase 4 addendum

Added in stage 4.0 (`plans/20261219T000000Z-butler-console-v1-phase-4-plan.md` §10). It replaces the "Content · Later" tab (§8, §16) and the "Run content · Later · G3" box (§12). Both sketch variants draw every item below; they differ only where §17.6 says. Field names are those of the plan's routes (§9 there) and the `content` table (K14); every response shape is *proposed, 4.2*.

**Conventions for content.** Content is shown as escaped text only (no markdown, no HTML); `[REDACTED:<class>]` (built-in, in the app and again in the Console) and `[REDACTED:rule:<name>]` (this project's rule, Console) render as a `<mark>` named "redacted <class>"; `[image: <name>]` is a placeholder chip (pictures are never stored); U+FFFD is shown as text with the count of replaced characters. Long items scroll inside a bounded, focusable region (240 px). Members read everything (C4) and change nothing; reading content is not recorded (owner Q2 = no).

### 17.1 Content tab (span detail)

**Task:** see what went into and came out of one model or tool call, redacted.
**Where:** the span detail's tablist `Details | Content` (APG tabs: Left/Right, Home/End; the tab is in the URL, `?span=<id>&tab=content`). Panel at ≥ 1440 px, drawer below. Shown on model and tool spans only.
**API:** `GET /api/projects/:id/spans/:spanId/content?cursor=` → `{ state: 'shown'|'off'|'none'|'expired'|'deleted', items: [{ kind: 'model.input'|'model.output'|'tool.args'|'tool.result', seq, role, text, toolCalls: [{ id, name, arguments }], toolCallId, error, bytes, storedBytes, truncated, redactionsSdk, redactionsConsole, sanitized }], prefix: { count, spanId, runId } | null, deleted: { at, actorLabel } | null, retentionContentDays, next }` (K16, K17: 200 items or 1 MiB per page).
**Shows:** a meta line (`N items · N redacted · size stored`, admin: "Delete run content"); model spans in two groups, "Sent to the model · N messages (new in this call)" and "Reply"; tool spans one group, "Tool call" with Arguments and Result; per item: role or kind, tool name for tool results, position `#seq` in the list sent, stored size, redaction count; assistant tool calls with their arguments; a failed tool result marked Error.
**States:** shown · shown while content is now off (a line says stored content stays until retention) · prefix ("12 earlier messages of this session were stored with another run. Open them", a link to that span, D16; worded for parallel runs too) · truncated ("Showing the first 65 KB of 210 KB. The rest was cut before it was sent.") · sanitised ("2 characters could not be stored as sent and show as �") · hostile text shown as text · more than one page ("Showing the first 200 items" + Load more; no total) · `off` ("Content capture is off for this project" + both switches; admin: "Open Run content settings") · `none` ("Nothing was captured for this span" + why; a denied call says so) · `expired` ("Deleted by retention: this project keeps content 30 days and run details 365 days") · `deleted` ("Deleted by <actor> on <time>. Content the app sends again for it is refused.") · loading (skeleton blocks) · error (problem block, the rest of the trace keeps working) · member (no delete).
**Error callout (13.2-6a):** on the Details tab, a failed tool span with stored content shows the first line of its stored result under the code, "First line of the stored result. Content" (link to the tab).

### 17.2 Run peek and session drawer: "Run content" box

**Run peek** (Runs → row): Stored (`items · size`, "incl. N sub-runs"), Redacted (values), Kept until (date, content days); admin: "Delete content". Off: "Content capture is off for this project" (+ settings link for admins). Deleted: "Deleted by <actor> on <time>."
**Session drawer:** `N items from N runs · size`; admin: "Delete content". Same off and deleted lines.
**API:** `GET …/runs/:runId/content/delete-preview` and `GET …/sessions/:sessionId/content/delete-preview` → `{ items, bytes, runs }` (member).

### 17.3 Delete dialogs (admin)

| Dialog | Says | Confirm | Button | API |
|---|---|---|---|---|
| Run ("Delete this run's content?") | the run and its N sub-runs, `items, size`; the spans, tokens and cost stay; content the app sends again for these runs is refused | type the run id (16 hex) | Delete content | `DELETE …/runs/:runId/content { confirm }` |
| Session ("Delete this session's content?") | every run of the session, `items from N runs, size`; runs that start after the delete are stored as usual | type the session id | Delete content | `DELETE …/sessions/:sessionId/content { confirm }` |
| Project ("Delete all run content?", owner Q1 = yes) | every stored item of the project, `items from N runs, size`; spans, cost rows, keys and rules stay; content sent again for these runs is refused; if capture is still on, new runs are stored again | type the project id | Delete all content | `DELETE /api/projects/:id/content { confirm }` (+ preview), 4.3 |

Every dialog ends with "Backups keep deleted content (this content) for up to 14 days. The audit log records who deleted it, with the counts." (`STEWARD_CONSOLE_BACKUP_KEEP`, D19). The button stays disabled until the id matches. After a delete: toast "Content deleted", and the Content tab, run peek and session drawer show the deleted state. Audit actions: `content_deleted` "Deleted run content" (target `run` | `session`), `content_purged` "Deleted all run content", `redaction_rules_changed` "Changed redaction rules".

### 17.4 Project page: "Run content" section

Between Settings and the Later box (now OTLP only, G8) and above the danger zone.
**Data:** `GET /api/projects/:id` gains `contentEnabled`, `retentionContentDays`, `redactionRules: [{ name, pattern, flags }]`, `redactionFailedAt`, `redactionFailedRule`; the failure counts from `/api/system` `redaction[]` (K23).
**Shows:**
- **Store run content** switch (`role="switch"`, off by default) with its line ("Model messages and replies, tool arguments and results, from apps that also pass `content: true`") and three facts: redacted twice (built-ins in the app and here, then the project's rules; pictures never stored), who sees it (every member; reading is not recorded), turning it off (refuses new content; stored content stays until it is N days old or an admin deletes it). Changing it asks first: "Store run content for this project?" / "Stop storing run content?" (`PATCH { contentEnabled }`, audited).
- **Keep content** N days (≤ the span days; inline `400 RETENTION_CONTENT_TOO_LONG` "Content can't be kept longer than run details (365 days).").
- **Redaction rules** "N of 50, run in this order": the warning callout "Never put a real secret in a rule. Rules are visible to members and kept in the audit log." (D20); the always-on built-ins line; a table (order with move up/down, name, pattern, flags "none" | "ignore case", Edit, Remove with a confirm); the rule form (name, flags, pattern; "Try it on sample text" with Test, "The sample is not stored"); inline 400s `RULE_INVALID`, `RULE_MATCHES_EMPTY`, `RULE_TOO_SLOW` ("This pattern took longer than 200 ms on the self-test. Avoid nested repeats such as (\w+\s?)+."), `TOO_MANY_RULES`. `PUT …/redaction-rules` (full list, audited); Test needs `POST …/redaction-rules/test` (4.3, built only if the pick keeps it).
- **Failure banner** (danger): "Rule order_ref timed out 38 min ago. Content of 14 batches was not stored in the last 24 h: 9 timed out, 3 waited too long for a worker, 2 were over this project's redaction time. Spans, tokens and cost were stored. Fix or remove the rule; saving the rules clears this." + "Go to the rules"; the failing rule's row carries a "Timed out" pill; the key's ingest health shows "N content items refused".
- **Turn it on in the app**: the `consoleExporter({ …, content: true })` + `interceptors: [...yourInterceptors, ...exporter.interceptors]` snippet with this project's id.
- **Danger zone**: two rows, "Delete all run content" (counts) then "Delete project".
**States:** normal (on, 2 rules) · content off · rule timing out · rule + retention 400s · switch confirm · delete-all dialog · member (switch disabled, no buttons, member note) · loading / error (section hidden with the page's problem block).

### 17.5 System page and key health (OD1)

Banner (warning) in the existing list, only while a project caused refusals in the last 24 h after its last rules save: "Redaction is limited for project support-bot: rule order_ref timed out." / "Content of 14 batches was not stored in the last 24 h (9 timed out, 3 waited too long, 2 over its redaction time). Spans and cost were stored. Other projects are not affected." + "Open the project's rules". A project refused only because of others is never named. "Ingest health per key" gains "Content refused (24 h)" (`contentRefused24h`; "off" for projects with content off).

### 17.6 The variant split (the owner picks one)

| | A1 transcript (recommended) | A2 compact |
|---|---|---|
| Content tab, model call | role blocks (System / User / Assistant / Tool result), text shown, tool calls under the assistant text, divided by hairlines | one 32 px row per item: role or kind, the start of the text, redactions, size; expands in place (`aria-expanded`); "Expand all" |
| Content tab, tool call | two labelled blocks, Arguments and Result, both open | two rows, both closed |
| Rules editor | the form opens inline under the rules table | the form opens in a dialog per rule |

Not drawn in either (plan §10.2): a run-level conversation page, content search, content in the Runs list or Sessions table, per-key content counters, any "content viewed" audit (Q2 = no).
