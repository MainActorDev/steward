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
| Budgets (G4) | month-to-date spend vs soft and hard USD limits, unpriced share, webhook and its delivery log, alerts sent; drawn in phase 5 (B1 Budgets page picked), see §18 | 5 |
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

## 18. Budgets (G4) — phase 5 addendum

Added in stage 5.0 (`plans/20261221T152000Z-butler-console-v1-phase-5-plan.md` §11, §11.1, §8b; routes §10, error codes and audit actions §13c). **Owner pick (2026-12-21): B1 Budgets page**, with the extras "Send test webhook" **yes**, nav dot **no**, "Dismiss for this month" on the soft banner **yes**, "Last budget check" on key health **yes** (README, phase 5 "Pick (owner)"). It replaces the "Budgets · Later" nav item and placeholder (§1, §16). Not built: B2's "Budget and alerts" section on the project admin page (and its `?section=budget` links), the nav dot, and any control not listed here. Field names are those of the plan's §6.3 and §7; every response shape is *proposed, 5.2*.

**Conventions for budgets.** The period is the UTC calendar month by `received_at` (D4). Money uses the same USD formatter as Usage and the run pages (`$41.28`); the 6-decimal wire values (§6.3) appear only in `title`. Unpriced calls count as $0 toward a limit and are shown as a share, never hidden (D13). Members read everything and change nothing; admin-only controls are not rendered for them (§0). The webhook URL is shown as its host only after saving (`https://hooks.example.net/…`); the signing secret is shown once.

### 18.1 Nav and route

- **Nav:** "Budgets" under Control is a real project item (default and active states). No badge or dot (the nav-dot extra was declined). The build shows it only when the server has the budget routes (feature-detect by version; plan 13b).
- **Route:** `/p/:projectId/budgets`; switching project keeps the page (§1). Header "Budgets", subtitle "Month-to-date spend from priced model calls · UTC month"; members see the member note.
- **Page order:** project banner (§18.8) · meter (§18.2) · Alerts this period · Limits · Webhook · Deliveries. Loading and error replace the blocks under the meter.

### 18.2 Month-to-date meter

**API:** `GET /api/projects/:id/budget` (member) → `{ state: 'none'|'ok'|'soft'|'hard', spentUsd, softUsd, hardUsd, periodStart, periodEnd, calls, unpricedCalls, alerts: [{ threshold, limitUsd, spentUsd, crossedAt, delivery }] }`.
**Shows:** "Spent this month" (large); a state pill ("Under the soft limit" / "Over the soft limit" / "Over the hard limit" / "No budget set"); a bar (`role="meter"`, `aria-valuetext` "$41.28 of the $60.00 hard limit") with a marker per set limit and a legend row (Spent · Soft · Hard), no axis labels. The scale is 1.25 × the highest limit, so the hard marker sits at 80 % and spend past it fills the bar in the danger colour beyond its marker; markers carry a 2 px surface halo (non-text contrast ≥ 3:1 against track and fill). Then the limits (Soft / Hard limit, or "not set"), the period line "December 2026 (UTC) · resets 1 Jan 2027, 00:00 UTC (07:00 your time)" and, when `unpricedCalls > 0`, the info callout "18 of 1,204 calls this month have no price and are not counted."
**States:** no budget (spend shown, no bar; "No limits are set. Spend is still counted; set a soft limit to get an alert, a hard limit to stop model calls.") · under soft · over soft (warning) · over hard (danger; "Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC).") · unpriced share · month just started ("the month just started: spend is back to $0.00") · loading (skeleton) · error (problem block, §0). Not drawn, from plan D16: a budget set mid-month on a project whose usage retention already deleted earlier rows of the month notes "spend since <oldest kept row>".

### 18.3 Alerts this period

Table, newest first: Threshold (Soft / Hard pill) · Limit · Spend at crossing · Crossed (relative, absolute in `title`) · Webhook (delivery pill, or "no webhook"). Empty: "No limit crossed this month. One alert per threshold per month." One alert per threshold per period, also after a limit edit (OQ1). Test deliveries (§18.6) never appear here.

### 18.4 Limits

**Admin:** two USD fields (`border-control`, `inputmode="decimal"`, suffix USD): Soft limit ("Sends one alert when month-to-date spend passes it."), Hard limit ("Apps using the budget guard stop model calls above it."); "Save limits"; the line "Leave a field empty for no limit. Limits are greater than $0." → `PATCH /api/projects/:id/budget { softUsd, hardUsd }` (admin, audited `budget_updated` with old and new limits). Inline `400 BUDGET_INVALID` on the field: "The soft limit must not be above the hard limit." (soft > hard) or "Limits are greater than $0." (≤ 0). Saved: a "Saved" status line.
**Member:** the two values read-only ("not set" or the amount), no inputs, no button.
While a limit is set, the project's settings note "usage from the current month is kept until the month ends" (D16).

### 18.5 Webhook (one per project)

**API:** `GET /api/projects/:id/webhook` (member) → `{ host, enabled, disabledReason, disabledAt, lastDelivery: { at, status } } | null`; `PUT` `{ url }` (admin) → `{ host, secret }` (secret once; audited `webhook_set`, host only); `DELETE` (admin, audited `webhook_removed`); `POST …/webhook/secret` (admin) → `{ secret }` once (audited `webhook_secret_rotated`, no value).
**Shows:** Receiver `https://<host>/…` with an Enabled / Disabled pill; Last delivery (pill + time); Signing "Standard Webhooks (`webhook-signature`)". Admin actions, in order: Change URL · Rotate secret · Send test webhook (§18.6) · Remove.
**States:** none (admin: "No webhook. Add one to get a signed POST when a limit is crossed." + "Add webhook"; member: "No webhook.") · set · disabled by `410` (danger callout "Webhook disabled" / "The receiver answered 410 Gone <time>, so deliveries stopped." + for admins "Use Change URL (the same URL is fine) to turn deliveries back on."; audited `webhook_disabled`, actor system) · secret key not set (warning callout "Webhooks are off on this Console."; admin: "Set STEWARD_CONSOLE_SECRET_KEY in console.env and restart to add a webhook. Budgets and the hard stop work without it." + a disabled "Add webhook"; member: "An admin has to set the Console's secret key first. Budgets and the hard stop work without it."; saving answers `409 SECRET_KEY_MISSING`; Deliveries hidden).

| Dialog | Says | Buttons | States |
|---|---|---|---|
| Add webhook / Change webhook URL | Receiver URL; hint "https only. The Console shows the host only after saving; a new signing secret is shown once." | Cancel · Save | saving ("Saving…", disabled, `aria-busy`); refused: inline `400 WEBHOOK_URL_REFUSED` "Use an https URL on a public address. Private, loopback and link-local addresses are refused (WEBHOOK_URL_REFUSED)." (the answer names a reason class, never an address list) |
| Secret once ("Webhook saved" / "New signing secret") | warning "Copy the signing secret now. You won't see it again." / "Your receiver uses it to check the `webhook-signature` header."; the `whsec_…` value in mono with Copy | I copied it | the secret is in the DOM only inside this dialog and gone after it closes; never in `localStorage` or the URL (13b done-when 3) |
| Rotate signing secret? | "A new secret replaces the current one at once. Receivers using the old secret will fail until updated." | Cancel · Rotate secret (danger) | then the secret-once dialog |
| Remove webhook? | "No alerts are sent until a webhook is added again. The delivery log is kept for 30 days." | Cancel · Remove (danger) | |

### 18.6 Send test webhook (extra, owner yes)

- **Admin only** (not rendered for members), in the webhook's actions whenever a webhook is set.
- **Route (plan §10, R16):** `POST /api/projects/:id/webhook/test`, audited `webhook_tested` (host only). **One per 10 s per project**; a second within 10 s answers `429` (shown as a toast with the wait from `Retry-After`; the button is disabled while its request is in flight). Same SSRF guard, sender pool, retries (3 attempts) and delivery log as a real alert; payload type `budget.test` (§6.4 envelope, `data.test: true`).
- **Never an alert row:** a test does not touch Alerts this period, the banners, the meter or the alert's "Webhook" pill.
- After a click: toast "Test webhook queued (budget.test); see Deliveries"; the row appears in Deliveries with Threshold "Test".
- On a webhook disabled by `410` the button stays (sketch): the test is sent, so an admin can check the receiver, and does not turn deliveries back on (only Change URL does).
- *Superseded in 5.3 (server behaviour wins):* the server answers `409 WEBHOOK_DISABLED` to a test on a disabled webhook and sends nothing; the button stays and the toast tells the admin to use Change URL.

### 18.7 Deliveries

**API:** `GET /api/projects/:id/webhook/deliveries?cursor=` (member) → `{ deliveries: [{ id, createdAt, threshold: 'soft'|'hard'|'test', attempt, status: 'pending'|'sending'|'delivered'|'failed'|'refused', httpStatus, errorClass, nextAttemptAt }], next }`.
**Shows:** heading "Deliveries · kept 30 days"; one row per message, newest first: Time (relative, absolute in `title`) · Threshold (Soft / Hard / Test) · Attempt `n/3` · Status pill (Delivered, Retrying + "next in N min", Sending, Failed, Refused (410)) · HTTP · Error (`error_class` from the fixed list of plan §15: `dns`, `blocked_address`, `tls`, `timeout`, `http_4xx`, `http_5xx`, `redirect`, `gone`; the sketch's `http_status` sample reads as `http_5xx`) · Message id `msg_<first 8 hex>…` (the `webhook-id`). Never the URL path or the receiver's answer body. "Load more" by cursor; the table scrolls sideways inside its wrap at narrow widths and the wrap is a Tab stop when it scrolls.
**States:** rows · retrying with the next attempt time · failed after 3 attempts · refused by `410` · empty ("No deliveries yet.") · hidden while there is no webhook or the secret key is not set.

### 18.8 Project banners (every page of the project)

One at a time, the more severe wins; members see them without edit links. Both read the current period's alert rows and end at the UTC month boundary with no job (§8b).
- **Soft** (warning, `role="status"`): "Spend this month passed the soft limit ($41.28 of $40.00)." + "Open Budgets" (not on the Budgets page itself) + **"Dismiss for this month"** (extra, owner yes). Shown while the period has a `soft` alert row and no `hard` row.
- **Hard** (danger, `role="alert"`): "Model calls are stopped: spend passed the hard limit." / "Apps using the budget guard refuse new model calls until the limit is raised or the month ends (UTC)." + for admins "Change limits" (→ Budgets). Shown while the period has a `hard` alert row and spend is still ≥ the hard limit (raising the limit clears it at the next page load). **Never dismissible**: it has no dismiss button, and a dismissed soft banner does not hide it.
- *Amended in 5.3 (owner ruling):* both banners follow the budget answer's current `state` (`soft` / `hard`), not the period's alert rows, which only supply text: raising the hard limit above spend turns the hard banner into the soft one at the next page load, and lowering a limit below spend shows its banner at once.
- **Dismissal of the soft banner:** hides it on every page of that project for the **current UTC period only**, for any viewer (members too: it changes nothing on the server). Stored **per browser**, not per user: `localStorage` key `steward.budget.softDismissed.<projectId>` holding the period (`2026-12`); a different period (next month's crossing) shows the banner again. Why per browser: the plan gives the dismissal no server state (migration 0006 in §7 has no column or table for it and §10 no route), the banner is derived from the period's alert rows (§8b), and it is a view preference like the last used project (§1). Consequence, stated in 5.3: another browser, a private window or cleared site data shows the banner again until the month ends. The dismissal is not audited, and the Budgets meter still shows "Over the soft limit".

### 18.9 Run stopped by the budget

- **Runs list and run peek:** run status `error` with code `BUDGET_EXCEEDED`; the peek shows the danger callout "Stopped by the project's hard budget" / `BUDGET_EXCEEDED · steward.budget denied the next model call`.
- **Trace:** banner "Stopped by the project's hard budget" / "Run status `error`, code `BUDGET_EXCEEDED`: the budget guard refused the model call below." + "See the budget" (→ Budgets).
- **Denied model span** (span status `denied`): the span detail opens with "Denied by `steward.budget`" / `decision deny · code BUDGET_EXCEEDED · state hard · spent $60.02 of $60.00 hard`, from the span's `attrs.decisions` (plan §6.1).

### 18.10 System page (§15) and key health

A section "Budgets and webhooks" (admin and member read):
- **Secret key:** `set` · `not set — webhooks off` · `set, 1 webhook under an unknown key id — run steward-console secrets rotate` (warning tone when not `set`). The key and its id are never shown. Not drawn, from plan D8: "instances disagree on the secret key".
- **Webhook sender:** `running on this instance · N of 16 in flight` · `jobs off on every instance — no webhooks are sent` (warning).
- **Budget query:** p99 over the last 5 min and `budget_query_errors` (D15).
- **Counts (24 h, all projects):** Delivered · Failed (with a link to each project that has failures, → its Budgets page) · Pending.
- **Banners (danger, in the existing list):** "A webhook is failing: code-review's last 3 deliveries failed." (last 3 of an enabled webhook failed) and "A webhook was disabled: support-bot's receiver answered 410 Gone." / "Open its webhook and use Change URL (the same URL is fine) to turn deliveries back on.", each linking to that project's Budgets page.
- **States:** healthy · secret key not set · unknown key id · jobs off · failing webhook · disabled by `410`.

**Key health "Last budget check"** (extra, owner yes): a new column in "Ingest health per key" after the existing ones: relative time of `project_keys.last_budget_check_at` (absolute in `title`), or "never". It is written when the key asks for budget state (`GET /v1/budget`, which only exporters with `budget: true` call), at most once per minute per key (§7), so it can be up to a minute old; "never" means no app process using this key runs the budget guard (or it runs an SDK before 0.11).

## 19. Agents (G6) — phase 7 addendum

Added in stage 7.0 (`plans/20261223T041615Z-butler-console-v1-phase-7-plan.md` §11, §11.1; contracts §6.3, §6.4; routes §10; error codes and audit actions §13c; limits D1, D15; runs filter D16). **Owner pick (2026-12-23): A1 tabs + pages**, with the extras E1 "Last run per version" **yes** and E2 "Copy config as JSON" **yes**; E3 "Last read by an app", E4 "Promote staging → prod", E5 split diff and E6 nav count **no** (README, phase 7 "Pick (owner)"). It replaces the "Agents · Later" nav item and placeholder (§1, §16). **Not built:** A2's one-page agent layout and its right drawer (`?ver=`, `?hist=`), the E3–E6 controls, and any control not listed here. Sketch source: `src/agents.js` with `?v7=a1` (the default); evidence `tools/drill-agents.mjs`, `drill-agents-results.json`, `shots/agents-a1-*`.

**Conventions for agents.** One sample story on every screen (§19.12). Versions read `v7` in tables, pills, pickers and crumbs and **"Version 7"** on the run page and peek; the wire value is the number `7` on `/api` and the decimal string `"7"` (or `"fallback"`) on runs and spans (§6.1). Times are relative (`C.rel`: "2 h ago", absolute in `title`); sizes are the canonical config's UTF-8 bytes (D1) through the byte formatter ("3.6 KB"); counts through the number formatter ("1,000", "50 of 312"). Agent ids, aliases, versions, model names, tool names, params keys and values, and hashes are monospace. **Members read everything and change nothing**: "Create version", "Create version from this", "Move" and "New alias" are not rendered for them (History, "Runs on this version" and "Copy config as JSON" stay), and every agents page shows the member note **"Admins create versions and move aliases."** (lock icon) under the header (§0). Logins off (`local (logins off)`) is the admin view. A prompt is **never rendered** (no markdown, no HTML): it is text in a `<pre>` that wraps long lines. Widths and themes: every screen at 1600, 1280, 760 and 375 px, light and dark; the drill sweeps the agents list, agent page, version detail, diff and move dialog at all four widths × both themes and every other state at 1280 light (plus 375 for the list, agent page, version, diff, both dialogs, empty list and run page): 0 overflow, 0 clipped boxes, 0 overlapping cell text, 0 page errors.

### 19.1 Nav and routes

- **Nav:** "Agents" under Control is a real project item (default and active states), no badge (E6 declined). The build shows it only when the server has the agents routes (feature-detect by version, as Budgets, §18.1).
- **Routes (hash routes in the sketch, the same paths in the build):**

| Route | Screen |
|---|---|
| `/p/:projectId/agents` | agents list (§19.2) |
| `/p/:projectId/agents/:agentId` (`?tab=versions`, the default) | agent page, Versions tab (§19.3) |
| `…/agents/:agentId?tab=aliases` | agent page, Aliases tab (§19.4) |
| `…/agents/:agentId?tab=history&alias=<alias>` | agent page, History tab (§19.8); no `alias` = the first alias |
| `…/agents/:agentId/versions/:version` | version detail (§19.5) |
| `…/agents/:agentId/versions/:version?compare=<other>` | diff, `<other>` → `:version` (§19.6) |
| `/p/:projectId/runs?agent=<agentId>&ver=<version>` | runs list filtered by version (§19.10) |

- **Breadcrumb** on every page below the list: `Agents › support-bot` (agent page), `Agents › support-bot › v7` (version and diff); every part but the last is a link. Switching project from an agent page lands on that project's agents list.
- **Tabs** (`role="tablist"`, links with `aria-selected`, `?tab=` in the URL so a tab is shareable): **"Versions 7"** · **"Aliases 2"** · **"History"** (the counts are muted).

### 19.2 Agents list

**API:** `GET /api/projects/:id/agents` (member) → `{ agents: [{ agentId, latestVersion, latestCreatedAt, latestCreatedBy, createdAt, aliases: [{ alias, version, movedAt, movedBy }] }] }` (see §19.13 item 1 for the `latest*` fields).
**Shows:** header "Agents", subtitle "Versioned prompts and configs; apps load one through an alias", admin button **"+ Create version"** (opens §19.7 with an empty form and an "Agent id" field). Table (`caption` "Agents, last change first"; rows clickable, the agent id is the link): **Agent** (mono, truncates) · **Aliases** (up to 3 pills `prod → v7`, each linking to that version, then "+N"; no alias: muted "no aliases") · **Latest** (`v7`, right-aligned) · **Last change** ("2 h ago · Ana Lima": the newer of the latest version's creation and the latest alias move, with its actor). Sorted by last change, newest first. At most 200 rows (D15), no paging.
**States:**
- many rows (the sample: `triage` 40 min ago · `support-bot` 2 h ago · `refund-agent` 3 h ago · `order-status` 5 h ago) · one row;
- **empty:** "No agents yet" / "An app loads a version through an alias with `agentLoader({ agentId, alias })`; see docs/console.md, Agent versions." (the docs reference is a link in the build) + admin **"+ Create version"** / member muted "Ask an admin to create one.";
- **loading:** a 4-row skeleton table; **error:** the problem block (§0) titled "Couldn't load agents", detail "The Console answered with an error.", fix "Retry. If it keeps failing, check the server log for this request id.", `500 INTERNAL`, request id, **Retry**;
- **database busy** (`503 DB_BUSY`, `retry-after: 2`): warning callout "The database is busy (503 DB_BUSY)" / "Showing the list from 12 s ago. The Console retries by itself; creating versions and moving aliases may fail until it recovers." above the last good table (§19.13 item 8);
- member view (no "Create version"; member note).

### 19.3 Agent page, Versions tab

**API:** `GET /api/projects/:id/agents/:agentId?cursor=` (member) → `{ agentId, createdAt, latestVersion, versionCount, aliases: [{ alias, version, movedAt, movedBy }], versions: [{ version, createdAt, createdBy, note, bytes, configSha256, aliases: [alias] }], next }`, keyset, newest first, 50 per page; with E1 each version also carries `lastRunAt` (§19.11).
**Header:** title `support-bot` (mono); subtitle "Latest v7 · agent created 27 d ago" + link **"Runs of this agent"** (→ `/runs?agent=support-bot`); admin button **"+ Create version"** (prefilled from the latest version, §19.7). Member note for members. Then the tabs (§19.1).
**Versions table** (`caption` "Versions of support-bot, newest first"; rows clickable → version detail): **Version** (`v7`, link) · **Note** (truncates with `title`; none: "—") · **Aliases** (the aliases on this version as small pills, at most 2, then "+N" with the rest in `title`) · **Created** ("2 h ago · Ana Lima") · **Last run** (E1, §19.11) · **Size** ("697 B", right-aligned). Under it: "7 of 7 · newest first"; when more exist, "50 of 312 · newest first" + **"Load more"** (next keyset page; the total is `versionCount`, never the page length).
**States:** normal · 312 versions (`triage`: "50 of 312", Load more) · **created** (after a create, the new row — `v8` "Escalate orders over $300" — is highlighted, `aria-selected`) · loading (header, a 3-line skeleton, a 6-row skeleton table) · error (problem block "Couldn't load this agent") · database busy (the §19.2 callout) · member view · unknown agent (§19.9).

### 19.4 Agent page, Aliases tab

**API:** the same agent answer (`aliases`).
**Table** (`caption` "Aliases of support-bot"): **Alias** (mono) · **Version** (`v7`, link to the version) · **Moved** ("2 h ago · Ana Lima") · actions: admin **"Move"** (secondary, small; opens §19.7b) and the link **"History"** (→ `?tab=history&alias=prod`). At 375 px the two actions stack and "Moved" truncates. Under the table (admin): ghost **"+ New alias"** (opens the new-alias form, §19.7c) and muted "2 of 20 aliases".
**States:** normal (`prod → v7` moved 2 h ago by Ana Lima; `staging → v7` moved 2 h ago by Ana Lima) · **empty** (`order-status`): "No aliases yet" / "Point one at a version to let apps load it." + admin **"+ New alias"** · member view (no Move, no New alias; History stays).

### 19.5 Version detail

**API:** `GET /api/projects/:id/agents/:agentId/versions/:version` (member) → `{ version, createdAt, createdBy, note, bytes, configSha256, aliases: [alias], config: { systemPrompt, model, tools, params } }` (§19.13 item 2); with E1 also `lastRunAt`.
**Header:** title `support-bot v7`; subtitle the note (none: "No note"). **Actions row:** admin primary **"Create version from this"** (§19.7, prefilled from this version) · secondary **"Compare with…"** (→ `?compare=<version − 1>`; not drawn for v1) · ghost **"Runs on this version"** (→ `/runs?agent=support-bot&ver=7`) · ghost **"Copy config as JSON"** (E2, §19.11).
**Facts** (`dl`): Created "2 h ago · Ana Lima" · Note · Aliases (pills, or "none") · Model (mono) · Size · hash ("697 B · `9b4c11de`", the first 8 hex of `configSha256`) · Last run (E1).
**Blocks:** "System prompt · verbatim, 14 lines" then the prompt in a `<pre>` (wraps, scrolls inside its block above 420 px, focusable, `aria-label` "System prompt of v7"); "Tools · the allow-list" then the names as mono chips (none: "No tools allowed."); "Params" then a Key / Value table, values as JSON (`0.2`, `"en"`) (none: "No params.").
**States:** normal · loading (4-line skeleton) · error (problem block "Couldn't load this version") · member view (no "Create version from this") · unknown version (§19.9).

### 19.6 Diff between two versions

**Data:** both versions' answers (§19.5); the diff is computed in the browser (§19.13 item 3).
**Header:** title `support-bot` + muted `v6 → v7`; subtitle link **"Back to v7"**. Then **"Compare [v6 ▾] → [v7 ▾]"**: two version pickers (`aria-label` "Base version" / "Compared version"); changing either updates the URL.
**Body:** "System prompt", the stat line **"3 lines added · 2 removed"** (green / red text), then the unified diff in a `<pre>` (`aria-label` "System prompt diff, v6 to v7"): one line per row, a marker column `+` (added, success background and a 3 px success bar) or `−` (removed, danger background and bar) or blank (unchanged), plus visually hidden "added: " / "removed: " for screen readers — never colour alone. Then "Fields": a `dl` of the field changes, each only when it changed: **Model** `a → b`; **Tools** `+ lookup_order` / `− search_kb`; **Params** `+ locale_fallback: "en"`, `− key`, `temperature: 0.3 → 0.2`. No field change: "Model, tools and params are unchanged."
**States:**
- normal (v6 → v7: prompt 3 added, 2 removed; Tools `+ lookup_order`; Params `+ locale_fallback: "en"`, `temperature: 0.3 → 0.2`);
- **identical** (same `configSha256`; sample v3 and v5): info callout **"v3 and v5 have the same config"** / "Prompt, model, tools and params are identical (hash `a93be6c1`)." and no Fields block;
- **too large** (more than 4,000,000 cells after trimming the common first and last lines, plan p7; sample v1 and v2): warning callout **"Too large to compare line by line"** / "The prompts differ in too many lines (v1: 28 KB, 2,053 lines; v2: 29 KB, 2,143 lines). Open each version to read it: v1 · v2" (both links), then Fields as usual;
- loading and error as §19.5.

### 19.7 Dialogs (admin only; `POST`/`PUT` with CSRF, audited)

**a. Create version.** **API:** `POST /api/projects/:id/agents/:agentId/versions` `{ config: { systemPrompt, model, tools, params }, note? }` → `201 { version }` (creates the agent on first use; audited `agent_version_created`).
Wide dialog **"New version of support-bot"** (first version: **"Create the first version"**). Body, in order: the error callout when any; "Prefilled from v7. Saving creates v8; versions never change after they are saved." (first version instead: **Agent id** field, placeholder `support-bot`, hint "Lowercase letters, digits, dot, dash or underscore; up to 128. The agent is created with its first version."); **System prompt** textarea (mono, 6 rows) with hint "`498 / 32,768 bytes` · shown verbatim, never rendered" (UTF-8 bytes, live); **Model** (mono); **Tools** "(one name per line; the allow-list)" textarea; **Params** fieldset "(key, JSON value; no nesting)": one row per param, Key and Value (JSON) inputs (`aria-label` "Param 1 key" / "Param 1 value (JSON)") and a remove button "Remove param 1", then ghost **"+ Add param"**; **Note** "(what changed, optional)" with counter "`25 / 500`" (code points, D1). Footer (sticky while the dialog scrolls): **Cancel** · primary **"Save as v8"** (first version: **"Create agent and v1"**).
States and exact errors (danger callout `role="alert"`, title then text then the code in mono; the named field gets `aria-invalid` and a danger border):

| State | Callout title | Callout text | Code |
|---|---|---|---|
| invalid | "params row 2 (value): not valid" | "A value must be a string, a number, true, false or null; nested objects are not allowed." | `AGENT_VERSION_INVALID` (400) |
| secret found | "params row 4 (key): secret found" | "This looks like an API key (class: openai_key). The value is not shown or stored. Remove it; the app reads its own credentials." | `AGENT_VERSION_SECRET` (400) |
| unchanged | "nothing changed" | "Same as v7 — nothing to save. Change a field, or close the dialog." | `AGENT_VERSION_UNCHANGED` (409) |
| limit | "limit reached" | "support-bot has 1,000 versions, the limit per agent. (The other limits: 200 agents per project, 256 MiB of config per project.)" | `AGENT_LIMIT` (409) |
| over 64 KiB | "not valid" | "The config is 66.2 KB; the limit is 64 KiB. The system prompt alone may be up to 32 KiB." | `AGENT_VERSION_INVALID` (400) |

The field path comes from the answer (§13c: "field path only; a params key by position"); a secret is never echoed (the secret-shaped key shows masked in its own input, as typed). **Saving:** the button reads "Saving…", disabled, `aria-busy`. **Success:** the dialog closes and the agent page shows the new version highlighted (§19.3 "created").

**b. Move alias.** **API:** `PUT /api/projects/:id/agents/:agentId/aliases/:alias` `{ version, expectedVersion }` → `200` / `409 ALIAS_MOVED { current, by, at }` / `404` / `409 AGENT_LIMIT` (audited `agent_alias_moved`). Opened by "Move" on a row (§19.4).
Wide dialog **"Move prod"**: `dl` **Alias** `prod` · **Now** `v7` "· moved 2 h ago by Ana Lima"; **Move to** select listing every version newest first as "v6 · Drop the greeting line; shorter answers" (the note cut at 40 characters), the current one disabled as "v7 (current)"; **"What changes"** list: "Prompt: N lines added, M removed" (or "Prompt: too large to compare line by line"), then the Fields changes as in §19.6 (here "Prompt: 2 lines added, 3 removed", "Tools: − lookup_order", "Params: − locale_fallback temperature: 0.2 → 0.3"); link **"See the full diff"** (→ the diff current → target; closes the dialog); muted "Apps on prod pick up v6 at their next refresh (within about a minute); running runs keep their version." Footer (sticky): **Cancel** · primary that names the move: **"Move prod to v6"**, or **"Move prod back to v6"** when the target is an earlier version the alias pointed at before (§19.13 item 4). `expectedVersion` is the "Now" version shown.
States: normal (move back to v6) · **moving** ("Moving…", disabled, `aria-busy`) · **race** (`409 ALIAS_MOVED`): warning callout `role="alert"` **"prod was moved to v5 by Rui Costa 4 s ago"** (the time relative, from `at`) / "Nothing changed from your side. The current version below is refreshed; check the target and confirm again." + `ALIAS_MOVED`, with "Now" and the picker refreshed from `{ current, by, at }` (here "Now v5", "What changes" "Prompt: 0 lines added, 1 removed", button "Move prod to v6") · **moved** (the dialog closes, toast "Moved", the History tab gains the row "v7 → v6 · moved back · Ana Lima · just now").

**c. New alias** (from "+ New alias"; the same `PUT` with `expectedVersion: null`). Dialog **"New alias"**: **Alias name** (mono, value `canary`), hint "Starts with a lowercase letter; letters, digits and dashes; up to 32. An app loads it with `alias: 'canary'`."; **Version** select (newest first, v7 selected); muted "2 of 20 aliases on support-bot." Footer: **Cancel** · primary **"Create alias canary → v7"**. **20 aliases reached** (`409 AGENT_LIMIT`): danger callout "20 aliases reached" / "support-bot already has 20 aliases, the limit per agent. Move an existing alias instead." + `AGENT_LIMIT`; the name field `aria-invalid`; the primary disabled; "20 of 20 aliases on support-bot."

### 19.8 Alias history (History tab)

**API:** `GET /api/projects/:id/agents/:agentId/aliases/:alias/moves?cursor=` (member) → `{ moves: [{ from: number | null, to, by, at }], next }`, keyset, newest first, 50 per page.
**Shows:** a chip per alias (`prod` · `staging`, links; the current one `aria-current`), then a table (`caption` "Moves of prod, newest first"): **Move** ("v6 → v7", the target a link; the first move reads **"created → v1"**; a move to an earlier version the alias held before carries the neutral pill **"moved back"**) · **By** · **When**. Under it: "8 moves · newest first" + **"Load more"** when `next` is set.
**Sample (prod):** v6 → v7 Ana Lima 2 h ago · v7 → v6 **moved back** Rui Costa 1 d ago · v6 → v7 Ana Lima 1 d ago · v5 → v6 Ana Lima 6 d ago · v3 → v5 Ana Lima 8 d ago · v2 → v3 Rui Costa 13 d ago · v1 → v2 Ana Lima 20 d ago · created → v1 Ana Lima 27 d ago.
**States:** normal · after a move (the new row on top) · **empty** (`order-status`, no aliases): "No moves yet. Each move of an alias is kept here for as long as the agent exists." · loading and error as §19.3.

### 19.9 Not found by deep link (r3, V13)

- **Unknown agent** (`/p/:id/agents/ghost`; `404 AGENT_NOT_FOUND`, also for a malformed id): crumb `Agents › ghost`, header "Not found", empty state **"No agent ghost in this project"** / "Agent ids are case-sensitive; check the link." + secondary **"Back to agents"**.
- **Unknown version** (`…/versions/99`; `404` from the version route): crumb `Agents › support-bot › v99`, header "Not found", empty state **"support-bot has no version 99 (latest is v7)"** + secondary **"Back to support-bot"**. The same for `?compare=99` on a diff.

### 19.10 Runs: version column, filter, run page and peek

**API:** runs list and trace answers already carry `agentVersion` (string or absent); the runs list takes `agentVersion` **only with `agentId`** (D16; alone → `400 INVALID_REQUEST`).
- **Runs list:** a **Version** column right after Agent: `v3` (mono) for a number, **"Fallback config"** (muted italic, `title` "The app could not reach the Console at start and used the config it ships") for `"fallback"`, any other string as plain mono text with `title` "Not a Console version number", empty for none. The group header rows span the extra column.
- **Version filter:** a select **"All versions"** appears next to the Agent filter **only once an agent is chosen**; options: the agent's six newest versions (`v3`, `v2`, `v1`), the URL's version if older, and "Fallback config". In the URL as `ver=` (API `agentVersion`); choosing another agent clears it; "Clear filters" clears it. Sample `?agent=refund-agent&ver=3` lists the refund-agent runs on v3. No match (`ver=1`): the runs list's existing empty state "No runs match".
- **Run page header stats:** **Version** right after Agent: **"Version 3"** linking to `…/agents/refund-agent/versions/3`; "Fallback config" (muted, tooltip as above); a non-numeric string (`2026-12-rc1`) as text, no link; no version → the stat is not shown.
- **Run peek:** the same as a `Version` row after `Agent`.

### 19.11 Built extras (owner yes)

- **E1 Last run per version.** Versions table column **"Last run"** (after Created) and a **"Last run"** row in the version detail facts: "last run 3 min ago" or, with no run span inside the project's span retention, muted **"no runs in the last 365 d"** (N = the project's span retention, never "never ran"). **Data:** one grouped query per versions page (plan §11.1 E1, V12: `max(started_at)` by `agent_version` over `spans` with `kind = 'run'`), returned as `lastRunAt` per version on the agent answer and on the version answer (§19.13 item 5). Sample: support-bot v7 3 min ago, v6 2 h ago (prod pointed at it until 2 h ago), v5 6 d ago … v1 20 d ago; order-status v1 "no runs in the last 365 d".
- **E2 Copy config as JSON.** Ghost button **"Copy config as JSON"** (copy icon) in the version detail's actions, for members too (read-only); copies `JSON.stringify({ systemPrompt, model, tools, params }, null, 2)` — exactly the SDK's `fallback` shape (D11) — and shows the existing "Copied" toast. Never the note, the hash or any metadata.

### 19.12 Audit page rows and the sample story

- **Audit (§14):** two new actions in the normal row style, newest first: "Moved an alias `agent_alias_moved`" · type `agent` id `support-bot` · summary **"prod v6 → v7 (support-bot project)"**, detail `{ agentId, alias, from, to }`; "Created an agent version `agent_version_created`" · summary **"support-bot v7, 697 B (support-bot project)"**, detail `{ agentId, version, configSha256, bytes, note: true|false }` (D14: never the config or the note text).
- **Sample story (the build's fixtures and the 7.3 visual check use the same):** `support-bot` v1–v7 (v1 "First import from the old bot", v2 "Rewrite the FAQ section", v3 "Move the FAQ into the search_kb tool", v4 "Try a warmer greeting", v5 "Revert v4: the greeting confused repeat customers", v6 "Drop the greeting line; shorter answers", v7 "Answer in the customer's language; look up the order first"), `prod → v7` and `staging → v7`, prod moved back to v6 by Rui Costa 1 d ago and forward 2 h ago; `refund-agent` v1–v3 with both aliases on v3 (the featured run is `refund-agent` **Version 3**; older runs carry v2, one the fallback config); `triage` 312 versions (prod → v311, staging → v312); `order-status` v1, no aliases.

### 19.13 What the plan's contracts must add or decide (7.2 / 7.3)

The sketch draws these; §6.4 as written does not yet feed them. 7.2 resolves each before 7.3 builds the screen:
1. **Agents list "Last change"** needs the latest version's `createdAt`/`createdBy` and the agent's `createdAt`; §6.4 lists only "latest version" (the number) and the alias moves. Add `latestCreatedAt`, `latestCreatedBy` (and `createdAt` for the agent header) to the list and agent answers.
2. **Version answer metadata.** §6.4 says `…/versions/:version` → "full config"; the detail also shows created at/by, note, bytes, `configSha256` and the aliases on it. A deep link to a version outside the first versions page cannot take them from the agent answer, so the version answer carries them.
3. **Diff and "What changes" are computed in the browser** from two version answers (no diff route); the 4 M-cell cap (p7) is a 7.3 constant with a test. The move dialog therefore fetches the current and the target version (two reads) when it opens and on each target change.
4. **"moved back"** (history marker and the "Move prod back to v6" label) needs to know whether the alias held the target before. With keyset pages the browser sees only loaded moves. Decide: the moves answer carries `movedBack: boolean` per move (one `EXISTS` over earlier moves), and the dialog asks the same (or reads the first moves page and falls back to "Move prod to v6").
5. **E1 has no route field yet.** Add `lastRunAt` per version on the agent answer (one grouped query per page) and on the version answer, plus the project's span retention days for the "no runs in the last N days" text (the project answer has retention; confirm the field).
6. **`409 AGENT_LIMIT` needs to say which cap** (`limit: 'versions' | 'agents' | 'bytes' | 'aliases'`, with the cap value) for the drawn texts; §13c gives only "a D15 cap". Likewise `AGENT_VERSION_UNCHANGED` should carry the newest version number ("Same as v7") and the over-64 KiB `AGENT_VERSION_INVALID` the measured size ("The config is 66.2 KB"), or 7.3 measures the canonical bytes in the browser with the same canonicalisation.
7. **Versions total.** "50 of 312" needs `versionCount` on the agent answer (the r2 self-review's "versions list total"), not the page length.
8. **"Showing the list from 12 s ago"** on `503 DB_BUSY` assumes the browser keeps the last good answer; on a first load there is none and the page shows the problem block with "Retry after 2 s" instead.
9. **Runs filter value `fallback`.** The filter offers "Fallback config" (`agentVersion=fallback`); D16 speaks of versions. Confirm the route accepts the string `fallback` (it is a stored `agent_version` value, §6.1).
10. **Version pickers on a 312-version agent.** The sketch lists the 12 newest; 7.3 needs a picker that can reach any version (the loaded pages plus a number input), since `?compare=` takes any version.

## 20. Evals (G7) — phase 8 addendum

Added in stage 8.0 (`plans/20261223T132243Z-butler-console-v1-phase-8-plan.md` §11, §11.1; contracts §6.3, §6.4; routes §10; gate rules D5; error codes and audit actions §13c). **Owner pick (2026-12-24): E1 "trend first"** — gate card, trend, by-version table, runs; run page = verdict banner + full-width case table. E2 "runs first + split" is dropped (its sketch code stays behind `?v8=e2` as the record). §20.1–§20.10 are the shared screens; §20.11 and §20.12 are E1's suite and run pages. Extras: **E2 "Test this gate" yes** and **E8 "last eval verdict per version" yes** (owner); E1, E3–E7 and E9 **no**: not drawn, not built. Evals replaces the "Evals · Later" nav item and placeholder (§1, §16). Sketch source: `src/evals.js` (`?v8=e1`, the default; `?x8=test,lastverdict`, both extras on by default); evidence `tools/drill-evals.mjs`, `drill-evals-results.json`, `shots/evals-e1-*`, the round's sheets `shots/evals-compare-*` (viewport) and `shots/evals-full-*` (full page).

**Concurrency:** every gate save, gate clear and suite delete sends the ETag the web last read (`If-Match: "<etag>"`; the delete uses the preview's `gateEtag`), a first gate too: the suite exists (its first run created it) and answers the ETag of "no gate", which the web sends as `If-Match` (RFC 9110). The web never sends `*` in either header (8.3 finding + owner ruling); the server keeps `If-None-Match: *` for API users creating a gate before any run.

**Conventions for evals.** One sample story on every screen (§20.10). Pass rates are percentages with at most one decimal ("86%", "94.5%"); score means and minimums two decimals ("0.79"); counts through the number formatter ("1,000", "25 of 46"); times relative ("25 min ago", absolute in `title`) except the run page title, which is the absolute UTC time. Suite names, case ids, git SHAs and refs, aliases, score names and error codes are monospace. A verdict is always a pill with an icon and a word: **Pass** (success), **Fail** (danger), **No gate** (neutral; the wire's `none`), never colour alone. Case ids are text: never rendered, never a path part (the case history takes `?id=`, plan p9); long ones truncate with an ellipsis and the full id in `title`. **Members read everything and change nothing**: "Edit gate", "Add a gate", "Clear gate" and "Delete suite" are not rendered for them, and every evals page shows the member note **"Admins edit gates and delete suites."** (lock icon) under the header. Logins off is the admin view. Widths and themes: 1600, 1280, 760 and 375 px, light and dark. The drill sweeps the suites list, suite page, run page and gate dialog at every width × theme; every dialog state at every width (light); every other state at 1280 light, plus 375 for the list, run page, case history, 1,000-case run and dense trend. It also checks that every dialog's footer buttons are in the viewport (also after scrolling the dialog), that no dialog label wraps past 2 lines at ≥ 760 px, and that no stats card is more than half empty at 1280.

### 20.1 Nav and routes

- **Nav:** "Evals" under Control is a real project item (default and active states on every evals page), no badge (E4 declined). The build shows it only when the server has the evals routes (feature-detect by version, as Budgets, §18.1).
- **Routes (hash routes in the sketch, the same paths in the build):**

| Route | Screen |
|---|---|
| `/p/:projectId/evals` | suites list (§20.2) |
| `/p/:projectId/evals/:suite` (`?range=30\|90\|365`, `?ver=<n>`, `?tbl=1`) | suite page (§20.11) |
| `/p/:projectId/evals/:suite/runs/:runId` (`?failing=1`) | run page (§20.12) |
| `/p/:projectId/evals/:suite/cases?id=<caseId>` | case history (§20.3) |

- **Breadcrumb:** `Evals › support-replies` (suite), `Evals › support-replies › er_76…ad3` (run, the id shortened in the middle), `Evals › support-replies › <case id>` (case, truncating). Every part but the last is a link. Switching project from an evals page lands on that project's suites list.

### 20.2 Suites list

**API:** `GET /api/projects/:id/evals` (member) → per suite: `suite`, `gate` (or null), `lastRunAt`, `lastVerdict`, `lastPassRate`, `runs30d`.
**Shows:** header "Evals", subtitle "Suites posted by CI with `steward-eval post`, last run first". Table (`caption` "Eval suites, last run first"; rows clickable, the suite name is the link): **Suite** (mono, truncates) · **Gate** (the summary, §20.4, truncating with the full text in `title`; no gate: muted **"No gate — recorded only"**) · **Last verdict** (pill) · **Pass rate** (right) · **Runs (30 d)** (right) · **Last run** (relative). Sorted by last run, newest first.
**States:**
- populated (sample: `support-replies` Fail 86% 25 min ago · `triage-routing` · `refund-policy` Pass · `retrieval-kb` No gate), including a suite whose last verdict failed (`support-replies`);
- **empty:** "No eval suites yet" / "A suite is a named set of test cases your CI runs against an agent. Each run posts its results here; a gate can then pass or fail the CI job." + the CI snippet in a `<pre>` (`npx steward-eval post eval-results.json --junit junit.xml`; env `STEWARD_CONSOLE_URL`, `STEWARD_CONSOLE_KEY` "a key of scope evals") + **"Copy command"** + the link "docs/console.md, Evals and CI gates";
- **loading** (4-row skeleton) · **error** (problem block "Couldn't load eval suites", `500 INTERNAL`, request id, Retry) · **member** view (member note);
- **deleted** (after §20.6): info callout "Suite support-replies deleted" / "Its 46 runs are gone from every list; about 9,200 case rows are removed in the background." above the list, and the toast "Suite deleted".

### 20.3 Case history

**API:** `GET /api/projects/:id/evals/:suite/cases?id=<caseId>` (member) → the case's last 30 runs `{ runId, receivedAt, agentVersion, gitSha, gitRef, pass }`, newest first (§20.13 item 8).
**Header:** title the case id (mono, truncating, full id in `title`); subtitle "Last 30 runs of support-replies · 26 passed" ("Seen in one run so far" for a case in one run). Then the **strip**: 30 cells, oldest left, newest right; a pass cell is success-filled, a fail cell danger-filled with a lighter lower third (shape as well as colour); `role="img"`, `aria-label` "Last 30 runs: 26 passed, 4 failed; oldest left"; each cell's `title` is the absolute time and result. Below it the legend row "■ pass ■ fail · oldest left · newest right" (markers plus a legend, never labels under cells). Then the table (`caption` "Runs of this case, newest first"; rows → run page): **Run** (relative, link) · **Version** (`v7`, link to the phase-7 version page) · **Git** (SHA + short ref, truncating) · **Result** (pill).
**States:** normal (the 128-character id `locale/pt-BR/refund-request-after-31-days-…`) · a case id with emoji and `/` (`locale/ja/返品 📦 after 30 days`, as a query parameter) · a case seen in one run · loading · error.

### 20.4 Gate summary text (one format everywhere)

"pass rate ≥ 90% · helpfulness ≥ 0.80 · vs `prod` on `main`: drop ≤ 5 pts, no new failures": the parts in D5 order, each only when set; the ref drops `refs/heads/`. No gate: "No gate — recorded only". The suites list, the suite page and the clear-gate dialog use this text.

### 20.5 Gate dialog (admin; `PUT …/evals/:suite/gate` with `If-Match` — the 'no gate' ETag for the first gate; CSRF; audited `eval_gate_changed`)

Wide dialog **"Edit the gate of support-replies"** (first gate: **"Add a gate to retrieval-kb"**, with the line "A gate decides pass or fail for each new run of this suite; the CI step exits non-zero on fail. Runs already stored keep their verdict."). It follows sketch A's long-dialog grammar: the dialog scrolls inside the viewport and the **footer stays in view** (sticky, with a divider above, as §19.7a). Body, in order:
1. the callouts, when any (412, `GATE_INVALID`, cannot resolve);
2. **Minimum pass rate**: number + "%", hint "Share of cases that must pass.";
3. **Minimum score means (optional)** fieldset: one row per rule (score select of the suite's score names · minimum, mono · remove), then ghost **"+ Add score rule"**; a suite without scores: "This suite's runs carry no scores.";
4. **Baseline** fieldset (legend "Baseline"), in the approvals checkbox-row grammar (§18.5):
   - checkbox row **"Compare with a baseline"** with the hint line "The gate also compares each run with the last passing run of the version the alias points at.";
   - a row of three fields that wraps to stacked fields below 760 px: **Alias** (select of the agent's phase-7 aliases, no hint: the checkbox hint covers it) · **On git ref** (mono, prefilled `refs/heads/main`; hint "Full ref name, e.g. refs/heads/main.") · **Max pass-rate drop** (number + "pts");
   - checkbox row **"No new failures"** with the hint "A case that passed on the baseline must pass.";
   - radio group **"When no baseline run exists"** (admin's radio grammar, one option per line): "Skip the baseline rules" (D5 `onMissingBaseline: 'pass'`, the default) · "Fail the run" (`'fail'`);
5. **E2 "Test this gate"** (§20.9).

Footer: admin ghost danger **"Clear gate"** (left; not on a first gate) · **Cancel** · primary **"Save gate"** (first gate: **"Add gate"**).
**States:**
- normal (the sample gate) · **saving** ("Saving…", disabled, `aria-busy`) · **saved** (the dialog closes, toast "Gate saved", the gate reads "Set just now by Ana Lima");
- **field errors** (`400 GATE_INVALID`): danger callout `role="alert"` "2 fields are not valid" / "Fix the marked fields and save again." + `400 GATE_INVALID`; the fields get `aria-invalid` and their messages: pass rate `140` → "Between 0 and 100."; score `1.4` → "A score minimum is between 0 and 1.";
- **`412 GATE_CHANGED`** (a colleague saved first): warning callout "Rui Costa saved this gate 1 min ago" / "Their gate: pass rate ≥ 92% · … Your edits are kept below; check them and save again to replace it." + `412 GATE_CHANGED`; the next save sends their ETag;
- **first gate `412`** (the 'no gate' ETag lost the race, W10): "A gate was added meanwhile" / "Rui Costa added a gate to support-replies 40 s ago: pass rate ≥ 95%. Your rule is kept below; save again to replace theirs.";
- **cannot resolve** (the suite's last run had no agent id; sample `retrieval-kb`): warning callout "The baseline rule cannot resolve yet" / "The suite's last run carried no agent id, so an alias has nothing to point at. Runs need `agent` set (the SDK's `writeResults` option), or leave the baseline off." The suite page shows the same warning under the gate (W3);
- **clear confirmation**: dialog **"Clear the gate?"** / "Runs of support-replies will be recorded only: nothing fails CI. Stored runs keep their verdicts. The audit log keeps the old rule." + "Current gate: …" · **Cancel** · danger **"Clear gate"** (sends `{ gate: null }` with `If-Match`); **cleared**: toast "Gate cleared", the gate reads "No gate — recorded only" with admin **"Add a gate"**.

### 20.6 Suite delete (admin; `GET …/delete-preview`, then `DELETE …/evals/:suite` with `If-Match`; audited `eval_suite_deleted`)

Opened by ghost **"Delete suite"** in the suite header. Dialog **"Delete suite?"**: "This deletes `support-replies`, its gate and **46 runs with about 9,200 case results**. It can't be undone; the audit log keeps the counts." · muted "The runs disappear at once; case results are removed in the background (about a minute per year of eval data). The next CI post with this name starts a new suite. Agent runs the cases traced stay in Runs." · **Type `support-replies` to confirm** (as the project delete, §14) · **Cancel** · danger **"Delete suite"** (enabled once the name matches). Sticky footer as §20.5. **412** (the gate changed meanwhile): warning callout "The suite changed meanwhile" / "Rui Costa saved a new gate 30 s ago. Nothing was deleted; check and confirm again." + `412 GATE_CHANGED`. **Deleted:** back to the suites list (§20.2 "deleted").

### 20.7 Elsewhere in the Console (released screens, r3)

- **Audit log (S7):** "Changed a gate `eval_gate_changed`" · type "eval suite", id `support-replies` · summary **"pass rate ≥ 85% → ≥ 90%; added helpfulness ≥ 0.80 (support-bot project)"** (old → new rule), detail `{ suite, from, to }` (gate JSON in D5's names); a first gate reads "none → pass rate ≥ 95%". "Deleted a suite `eval_suite_deleted`" follows the same style with `{ suite, runs, approxCases }`.
- **Project delete preview (S8):** under the existing counts: "Eval data: **4 suites, 707 runs, about 650,000 case rows**. Eval results are removed in the background after the project is deleted (about a minute per year of eval data)." The case count is `sum(cases)` over this project's runs only (W6, W20).
- **Runs list and error groups (S9, W5, W17):** a chip **"Include eval runs"** (checkbox, off by default) after the filters, and muted "312 eval runs hidden" (capped as "1,000+ eval runs hidden", counted over the page's time range). Ticked: "including 312 eval runs", and eval runs appear in the list (session `eval:…`), `?eval=1` in the URL. A project with only eval runs: empty state "No runs in this range" / "This project has only eval runs: 312 are hidden. Tick **Include eval runs** above to see them." The Errors page carries the same chip and count above its table.
- **Key dialog (S11, D14):** "Create key" gains a **Scope** radio group, one option per line: `ingest` "— posts telemetry" (default) · `evals` "— posts eval runs only; use this in CI". The keys table gains a **Scope** column after Key id (`ingest` / `evals`, mono); sample key "ci (github actions)", scope `evals`, health "posts eval runs only".
- **System page (S12, D10):** section **"Eval data purge"**, row "Case results of deleted suites and projects": idle → muted "idle · nothing to remove"; running → "running · 1 run, about 9,200 case rows left · started 40 s ago"; jobs off → warning pill "waiting" + "1 run, about 9,200 case rows left · waiting: background jobs are off (`STEWARD_CONSOLE_JOBS=off`)"; last batch failed (`lastError { at, code }`) → warning pill "retrying" + "1 run, about 9,200 case rows left · last batch failed: `DB_BUSY`, 3 min ago" (absolute time in `title`; the next batch retries; the line clears on the next good batch); then the note "Runs disappear at once on delete; their case rows are removed here in batches, about a minute per year of eval data."

### 20.8 Not found by deep link

- **Unknown suite** (`404 SUITE_NOT_FOUND`, also for a malformed name): crumb `Evals › ghost-suite`, header "Not found", empty state **"No suite ghost-suite in this project"** / "Suite names are case-sensitive. A suite appears when CI first posts a run with that name." + secondary **"Back to evals"**.
- **Unknown run** (`404 EVAL_RUN_NOT_FOUND`): crumb `Evals › support-replies › er_missing`, **"No run er_missing in support-replies"** / "The link may point at a run that was deleted with its suite, or at another project." + **"Back to support-replies"**.

### 20.9 Built extras (owner yes)

- **E2 "Test this gate"** (in the gate dialog, under the form): secondary small **"Test this gate"** + muted "Checks the rule above against the last run (25 min ago, `5e0c2d9`); nothing is saved." The result is a callout (danger for fail, success for pass): **"The last run would fail this gate"**, the reasons as on the run page ("pass rate 86% is below the minimum 88%", "helpfulness mean 0.79 is below 0.80", "5 cases fail that passed on the baseline (prod v7, 2 h ago)"), then "With the saved gate it failed too. The 30 runs before it: 26 would pass, 4 would fail." Read-only; it uses the same verdict function as the post route.
- **E8 "Last eval" per version** (phase-7 agent page, Versions tab, and the version detail): column **"Last eval"** after Aliases, and a "Last eval" row in the version facts. Per suite of this agent: the verdict pill + the suite name (mono, truncating), linking to that run, `title` "support-replies: last run on refs/heads/main, <absolute time>, 93%". **Which run (reviewer ruling):** the newest run of that version **on the suite gate's baseline ref** (`refs/heads/main` when the gate has no baseline or the suite has no gate), any verdict. PR-ref runs never show here (a repo's status badge shows the default branch). None: muted "no eval runs on main". Sample: support-bot v7 **Pass** (main, 2 h ago; the newer PR runs are ignored), v6 / v5 Pass, v3 **Fail** (its newest main run failed), v4 / v2 / v1 "no eval runs on main"; triage v312 "no eval runs on main" (its only run is a PR run).

### 20.10 Sample story (the build's fixtures and the 8.3 visual check use the same)

Project `support-bot`. Suites:
- **`support-replies`**: agent `support-bot`, 200 cases, scores `helpfulness` and `tone`. Gate: pass rate ≥ 90%, helpfulness ≥ 0.80, vs `prod` on `refs/heads/main`, drop ≤ 5 pts, no new failures, on missing baseline skip; set 3 d ago by Ana Lima. 46 runs over about 28 days on v3, v5, v6 and v7.
  - Newest run, 25 min ago: `5e0c2d9` on `refs/pull/412/merge`, agent v7, **Fail**, 86% (172 / 200), helpfulness 0.79, 5 newly failing.
  - Its baseline: the v7 run on `refs/heads/main` 2 h 5 min ago (93%, Pass).
  - The run 1 h 40 min ago is a PR run (`refs/pull/411/merge`) on v7, Pass.
- **`triage-routing`**: agent `triage`, 1,000 cases, 640 runs in 90 days (the dense trend and the 1,000-case run).
- **`refund-policy`**: agent `refund-agent` v3, 48 cases, gate ≥ 95%, every run Pass.
- **`retrieval-kb`**: no agent, no gate, scores `recall_at_5` and `mrr`, verdict No gate.

Case ids include the 128-character `locale/pt-BR/refund-request-after-31-days-with-partial-shipment-…` and `locale/ja/返品 📦 after 30 days`. Phase-7 data is unchanged (prod → v7 since 2 h ago).

---

**Suite and run pages: E1, the owner's pick.**

### 20.11 Suite page

**API:** `GET …/evals/:suite` (gate, trend points, version comparison) and `GET …/evals/:suite/runs?cursor=` (keyset, 25 per page, `total`).
**Header:** title the suite (mono); subtitle "46 runs · last 25 min ago · agent `support-bot`" (the agent links to its phase-7 page); admin ghost **"Delete suite"**; member note.
- **Trend** (plain SVG, no library):
  - pass rate per run over the chosen range (segmented control **30 days · 90 days · 365 days**, `?range=`);
  - points coloured and shaped by verdict (Pass: success circle; Fail: danger diamond; No gate: hollow circle), a thin line through them, and the gate's `minPassRate` as a dashed line;
  - y labels (100%, 90%, 80%) and x labels ("30 days ago" · "now") are HTML outside the SVG, so they stay legible at 375 px; the legend row sits under the chart ("● pass ◆ fail ○ no gate ┄ min pass rate 90%");
  - filter select **"support-bot · all versions"** / "support-bot v7" … (`?ver=`; the API takes `agent` and `version` together);
  - **"Show as table"** swaps the chart for the text table (Run · Version · Verdict · Pass rate; "20 of 46 runs · newest first");
  - **one run:** the single point + "One run so far; the trend fills in as CI posts more.";
  - **dense** (> 500 runs in range, W13): "640 runs in 90 days: showing the daily mean and range. Use the table for single runs." and a band (daily min–max) with the daily mean line; legend "daily min–max · daily mean".
- **By agent version** table: Version (link) · Runs · Mean pass rate · one column per score mean · Last run. No agent: "These runs carry no agent version (retrieval evals run no agent loop)."
- **Runs** table (`caption` "Runs of support-replies, newest first"; rows → run page): Received (relative, link) · Git (SHA + short ref, truncating, full in `title`) · Version (`v7` link + alias pill `prod`) · Verdict · Pass rate · Baseline (relative link to the baseline run, or "—"). Footer "25 of 46 · newest first" + **"Load more"**.
- **States:** normal · loading (3-line skeleton + 8-row table) · error (problem block "Couldn't load this suite") · cannot resolve (§20.5) · gate saved or cleared (§20.5) · member · unknown suite (§20.8).

**E1 "trend first"** (`?v8=e1`): one scrolling page in this order: **Gate card** (bordered: "Gate" + admin "Edit gate" / "Add a gate"; the summary; "Set 3 d ago by Ana Lima · the CI step fails when a run fails the gate", or "Runs are stored and charted; nothing fails CI.") → **"Pass rate per run"** (trend) → **"By agent version"** → **"Runs"**. At 1280 × 800 the runs table starts at y ≈ 924 (below the fold); the page is ≈ 1,850 px.

### 20.12 Run page

**API:** `GET …/evals/:suite/runs/:runId` (run, verdict detail, baseline) and `GET …/runs/:runId/cases?cursor=&failing=` (failing first, 50 per page, `runStored` per case, D12).
**Pieces:**
- **Header:** title "support-replies · 2026-12-18 09:15:00" (UTC); subtitle SHA · ref · "support-bot v7" (link) · duration.
- **Reasons**, one per failed rule (D6 wording): "pass rate 86% is below the minimum 90%" · "helpfulness mean 0.79 is below 0.80" · "pass rate dropped 7 pts vs the baseline (max 5)" · "5 cases fail that passed on the baseline". No baseline yet (W3): "gate cannot resolve its baseline: no passing run of support-bot v7 (prod) on refs/heads/main yet; on missing baseline = pass".
- **Baseline line:** "vs `prod` (v7) on `refs/heads/main`, run <absolute time, link> · 93%". None yet: "No baseline: no passing run of `support-bot` v7 (prod) on `refs/heads/main` yet." Gate without a baseline: "No baseline rule on this gate."
- **Case filter:** segmented "All 200" · "Failing 28", muted "failing first, then by case id"; footer "50 of 200 cases" + **"Load more"** (the 1,000-case run: "50 of 1,000 cases").
- **Case cells:**
  - Case: mono, ellipsis + `title` (min 160 px, max 360 px; at 375 px max 180 px), with the warning pill **"newly failing"** (fails now, passed on the baseline);
  - Result: pill;
  - Scores: "0.52 · 0.90", score names in `title`;
  - Detail: the metric in mono + the detail, one line, ellipsis + `title`; deleted by retention: muted "detail deleted after 30 days"; passing: "—";
  - Trace: **"Open run"** (→ the run page of the case's run) · **"run in another project"** (`traceProject`; links there, `title` "The case ran in project eval-sandbox") · muted **"run not stored"** (`runStored: false`) · muted **"no trace"** (no trace id).
- **States:** fail · pass (the baseline run) · no gate (`retrieval-kb`: info tone, "No gate: recorded only") · no baseline · details deleted · case in another project · 1,000 cases · loading · error · unknown run (§20.8).

**E1 "verdict banner + case table"** (`?v8=e1`): a **verdict banner** (callout: danger for Fail, success for Pass, info for No gate) titled **"Failed the gate · 86% (172 of 200 cases)"** ("Passed the gate", "No gate: recorded only"), then the reasons list (Pass: "Every rule held."), then **"Score means: helpfulness 0.79 · tone 0.90"** inside the banner (no separate stats card), then the baseline line. Below it, "Cases" with the filter and a full-width table **Case · Result · Scores · Detail · Trace**; a row opens the case history page (§20.3). Clicks from the suites list to a case history: 3.

### 20.13 Contract gaps the sketch surfaced (all fed by 8.2)

The 8.0 round drew these before §6.4 named them; the server stage (8.2) now feeds every one:
1. **"Test this gate" route** — fed by 8.2: `POST /api/projects/:id/evals/:suite/gate/test` `{ gate }` → `{ verdict, reasons }` for the last run, plus the "30 runs before it" counts.
2. **E8 read** — fed by 8.2: `lastEvals` on the agent's version list rows and on the version detail (per suite: newest run of that version on the gate's baseline ref, default `refs/heads/main`, any verdict), served by a read on (suite, agent, version, ref) over all verdicts.
3. **"newly failing" per case** — fed by 8.2: `newlyFailing` per case on the cases answer, and the count behind "N cases fail that passed on the baseline".
4. **"Runs (30 d)" and the run total** — fed by 8.2: `runs30d` on the suites list, `total` on the suite and runs answers.
5. **"Set 3 d ago by Ana Lima" and the 412 callouts** — fed by 8.2: `gateUpdatedAt` / `gateUpdatedBy` on the suite answer; the `412 GATE_CHANGED` body carries the current gate, its ETag, who and when.
6. **Delete preview and System purge** — fed by 8.2: suite delete preview `{ runs, approxCases, gateEtag }`; System `evalPurge { runs, approxCases, startedAt, waiting, lastError { at, code } }`.
7. **"312 eval runs hidden"** — fed by 8.2: `hiddenEval { count, capped }` on the runs and error-group answers (`capped` draws "1,000+").
8. **Case history** — fed by 8.2: `agentVersion`, `gitSha`, `gitRef` per run.
9. **Wire names** — fed by 8.2: D5's names (`maxPassRateDrop`, `onMissingBaseline`, …); the sketch's shorthand (`maxDrop`, `onMissing`) is sample data only.
10. **Eval sessions** — fed by 8.2: the real `eval:<runKey>` session id (the sketch shows `eval:support-replies`).
11. **Dense trend** — fed by 8.2: the trend answer `{ range, runs, mode: 'runs' | 'daily', points, buckets }`; `mode: 'daily'` (past 500 runs in range) carries daily min / mean / max buckets.

## 21. Reach (G8) — phase 9 addendum

Added in stage 9.0 (`plans/20261224T143000Z-butler-console-v1-phase-9-plan.md` §11, §11.1; contracts §6.3–§6.5; routes §10; error codes and audit actions §13d). **Owner pick (2026-12-24): A "own places"** — the project page's own OpenTelemetry section, an Admin "Model prices" page, the OTLP tag in the runs list's Agent cell, a callout on the trace page, System's own "OpenTelemetry ingest" section, a two-meter budget card. B "folded in" is dropped (its sketch code stays behind `?v9=b` as the record). Extras: **X3 "Unpriced models" list yes**; X1, X2, X4, X5 **no**: not built. Sketch source: `src/reach.js`, `src/reach.css`; evidence `tools/drill-reach.mjs`, `drill-reach-results.json`, `drill-reach-rerun-results.json`, sheets `shots/reach/` (index `shots/reach/README-sheets.md`).

Field names below are the server's (branches `console/9.2-server-otlp`, `console/9.3-server-serve`: `console/server/src/read/schemas.ts`, `src/otlp/stats.ts`, `src/prices/routes.ts`, `src/read/system.ts`). Where the sketch draws something no answer carries, the item says so and §21.11 lists it; the build does not invent a field for it.

**Sketch links.** Every link is `variant-a.html?v9=a[&state=<state>][&x9=unpriced]#<route>`, opened from `sketches/console/`. The control strip sets theme and role.

**Conventions for reach.**
- Money goes through the money formatter (`C.usd`): two decimals at $1 and above, four below ("$0.0213"), never wire precision; the full wire value in `title`.
- Counts go through the number formatter ("3,412", "20,000").
- Times are relative with the absolute UTC time in `title`; "today" is the UTC day.
- Monospace: model names, `service.name` values, key ids, env variable names, the endpoint URL, error codes, `scope` words.
- A model or project name that does not fit truncates with an ellipsis and the full text in `title` (prices table Model column 180–320 px, 180 px below 760 px; System Project column ≤ 260 px).
- "OpenTelemetry" is the user-facing word; "OTLP" appears only in the runs-list tag, the System KPI "OTLP spans today" and env names.
- **Members read everything and change nothing**: "Add price", "Import LiteLLM file", "Edit", "Delete", "Create key" and "Add a price for …" are not rendered for them; the prices page shows the member note under its header.
- Logins off is the admin view.
- Widths and themes: 1600, 1280, 760 and 375 px, light and dark.

### 21.1 Nav and routes

| Route | Screen | Answer |
|---|---|---|
| `/admin/projects/:id` | project page with the OpenTelemetry section (§21.2) and keys (§21.3) | `GET /api/projects/:id` → `{ project, otlp }` |
| `/p/:projectId/runs` | runs list with OTLP runs (§21.4) | runs answer (`RunRow`) |
| `/p/:projectId/runs/:runId` (`?span=`) | trace page of an OTLP run (§21.5) | `TraceResponse` (spans carry `attrs.source = 'otlp'`) |
| `/admin/prices` | model prices + X3 list (§21.6) | `GET /api/model-prices` |
| `/admin/system` | System: OpenTelemetry ingest, project deletes, key rows (§21.7) | System answer: `otlp`, `projectPurge`, `keys` |
| `/admin/audit` | audit rows (§21.8) | audit answer |
| `/p/:projectId/errors` | OTLP error groups (§21.9) | errors answer |
| `/p/:projectId/budgets` | the budget card (§21.10) | `BudgetResponse` |

- **Nav:** "Model prices" is a real Admin item under "System" (all roles see it; members read). It is shown when the server has `/api/model-prices` (feature-detect by version, as Budgets, §18.1).
- The project page's "OTLP endpoint and serve keys · Later · G8" box is removed.

### 21.2 Project page — "Send traces with OpenTelemetry" (S1)

Placed after "Connect an app" and before "Settings". Answer: `otlp = { enabled, endpoint, spansToday, rejectedToday { invalid, projectCap, installCap }, contentDroppedToday, attrsTooDeepToday, sanitizedToday, waitingForRoot { spans, costUsd }, stewardScopeSeen, caps { spansPerDay, spansPerDayFloor } }`.

Top to bottom:
1. **Heading** "Send traces with OpenTelemetry" (h2).
2. **Callouts** (zero or more, in this order; see the states).
3. **Three KPI cards:**
   - "Spans today": `spansToday`; sub-line "of {caps.spansPerDay} a day · UTC".
   - "Rejected today": `invalid + projectCap + installCap`; sub-line = the non-zero reasons joined with " · ", wrapping, never ellipsised: "{projectCap} over the daily limit", "{installCap} over the install-wide limit", "{invalid} invalid". (The sketch's split of "invalid" into "12 invalid ids · 6 project mismatch" is not served: §21.11 gap 2.)
   - "Waiting for a root": `waitingForRoot.spans`; sub-line "cost waiting: {usd(costUsd)} in {spans} spans".
4. **Key-value list:**
   - "Endpoint": `endpoint` (mono) + copy button "Copy endpoint". The URL wraps below 760 px.
   - "Key": "Use a key of scope `ingest`: Create key" ("Create key" opens the key dialog, §21.3; members see "Use a key of scope `ingest`; an admin creates keys.").
   - "Content": the project's content setting. On: "Content is on for this project: prompts sent by OTLP apps are kept 30 days, redacted by this Console’s rules only (the app has no Steward SDK)." Off: "Content is off for this project: prompts sent by OTLP apps are dropped."
5. **Code block** (copyable):
   ```
   OTEL_EXPORTER_OTLP_ENDPOINT=<endpoint>
   OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<key>
   OTEL_METRICS_EXPORTER=none
   OTEL_LOGS_EXPORTER=none
   ```
6. **Muted line:** "OpenTelemetry apps get no live “running now” view, no hard budget stop, no approvals and no agent versions."

States (sketch `state=`):

| State | When | What changes | Sketch |
|---|---|---|---|
| receiving | `spansToday > 0` or `waitingForRoot.spans > 0` | as above | `#/admin/projects/support-bot` |
| no span yet | `spansToday = 0`, nothing waiting, no rejections | cards replaced by "No OpenTelemetry span received yet. Set these variables in the app, then send a request: the counters below start moving within a minute." | `state=r-otlp-empty` |
| content off | the project's content is off | the Content line's off text | `state=r-otlp-content-off` |
| Steward exporter seen | `stewardScopeSeen` | info callout "This project receives spans from Steward’s own OTLP exporter." / "Steward apps should use consoleExporter: it gives the live view, budget stop and approvals." | `state=r-otlp-steward` |
| daily limit reached | `rejectedToday.projectCap > 0` | warning callout "Daily span limit reached for this project ({spansPerDay})." / "{projectCap} spans were refused today; the app logs one warning per refused batch. Resets at 00:00 UTC. An admin raises the limit with STEWARD_CONSOLE_OTLP_SPANS_PER_DAY." | `state=r-otlp-cap` |
| install-wide limit | `rejectedToday.installCap > 0` | warning callout "{installCap} spans refused today: install-wide limit." / "This Console accepts {total} OpenTelemetry spans a day across all projects; every project keeps its first {spansPerDayFloor}. Resets at 00:00 UTC." ({total} is not in this answer: §21.11 gap 3) | `state=r-otlp-install` |
| endpoint off | `enabled = false` (`endpoint` null) | cards, list, code and muted line are not rendered; info callout "The OpenTelemetry endpoint is off on this Console." / "STEWARD_CONSOLE_OTLP=off: {publicUrl}/otlp answers 404. An admin turns it on in console.env and restarts." | `state=r-otlp-off` |
| Steward hit the hard limit | the budget state is `hard` and OTLP spans arrived this month | warning callout "Budget reached by Steward spend; OpenTelemetry apps keep running." / "Steward apps in this project are stopped at the hard limit ({hard}). {service} sends with OpenTelemetry, so the Console cannot stop it; its spend still counts for alerts." ({service} is not served: §21.11 gap 4; without it the build says "Apps that send with OpenTelemetry keep running") | `state=r-otlp-hardhit` |
| loading | the project answer is pending | a 3-line skeleton in place of the cards; no list or code | `state=r-otlp-loading` |
| error | 5xx | the problem block "OpenTelemetry status is not available" / "the database is unavailable; retry shortly" / "The endpoint keeps accepting spans while this page cannot read them." with Retry and the request id | `state=r-otlp-error` |
| project being deleted | the project is queued for purge (404 on the project answer) | the page is "Project not found" with the empty state "This project is being deleted" / "{name} ({id}) was deleted {rel} and its data is being removed in the background. It is no longer listed; its keys were revoked." and the button "Go to projects" | `state=r-otlp-deleting` |

Widths: at 760 px the cards keep one row (auto-fit, min 170 px); at 375 px they stack, and the endpoint wraps. Sheets: `shots/reach/project-*`.

### 21.3 Project page — keys with scope `serve` (S2)

- **Keys table:** the released columns (Label, Key id, Scope, Status, Last used, Ingest health, Created by, actions). A `serve` key row shows:
  - Scope: `serve` (mono).
  - Ingest health: "last checked {rel(lastUsedAt)}" (muted; a serve key's last check is `lastUsedAt`, stamped by `POST /v1/serve/authorize`).
  - Revoked keys: Status "Revoked {date}", the health cell "—", no Revoke button.
  - The column widths at 1280 stay as before phase 9; labels truncate with `title`.
- **Create key dialog:** the released fields plus a radio group "Scope":
  - `ingest` — "sends telemetry and OTLP" (default)
  - `evals` — "posts eval runs only — use in CI"
  - `serve` — "for callers of steward serve; cannot send data"

  Labels stay ≤ 2 lines at ≥ 760 px. Sketch: `state=r-key-new`, `state=r-key-serve`.
- **Serve key created (one-time secret)**, title "Serve key created", top to bottom:
  - warning callout "Copy this key now." / "This is the only time it is shown. Only its hash is stored.";
  - the secret (mono, one line, copy button "Copy key");
  - "Key id {id} · scope serve" (muted);
  - "Give this key to a caller of steward serve. It cannot send data. steward serve checks it with POST /v1/serve/authorize using its own ingest key; a revoke reaches it within 60 s.";
  - footer "Done".
  
  The secret never passes through a query cache (console-pitfalls, one-time secrets). Sketch: `state=r-key-serve-secret`.

### 21.4 Runs list — OTLP runs (S3)

- An OTLP run's Agent cell shows its source name (truncating, `title` "service.name: {name}") followed by the tag **OTLP** (outlined, mono, 11 px, `title` "Sent with OpenTelemetry (OTLP)"). The tag never wraps; the name gives way first.
- Cost:
  - all calls priced: the run's cost;
  - some calls unpriced: the cost plus "+ N unpriced" (the released format);
  - no call priced: "—" (muted) with `title` "cost unknown: no price for {model}".
- No other column changes; filters work as before (no source filter, X4 declined).
- Neither the source name nor an "is OTLP" flag is on `RunRow` yet: §21.11 gap 5.
- Sketch: `#/p/support-bot/runs`. Sheets: `shots/reach/runs-*`.

### 21.5 Trace page of an OTLP run (S4)

- **Header stats:**
  - "Agent" becomes "Source" (the `service.name`, truncating);
  - "Hops" becomes "Spans" (the span count);
  - "Duration" is the root span's duration.
- **Callout under the header** (info, `role=note`): "Sent with OpenTelemetry" / "From {service}, an app without the Steward SDK: no live view, budget stop or approvals for this run." While the span detail is a drawer (below 1440 px) the callout reflows to the drawer's left and stays wholly visible (drill check `underDrawer`).
- **Span tree:**
  - generic spans (kind `span`) use the grey span icon and bar (`dataviz-cat-6`); model and tool spans keep their icons;
  - a model span's label is its model, a tool span's label is its tool name, and anything else shows its span name;
  - an unpriced model span's cost cell is "—" with the `title` above.
- **Span detail of an OTLP span:**
  - "Kind": "span (OpenTelemetry)", "run (root span)", or the released words;
  - "Name", "Span id", "Duration";
  - for model spans also "Model" ("{model} ({provider})"), "Input tokens" ("{n} uncached · {n} cache read"), "Output tokens" and "Cost";
  - then "Attributes" (the stored allow-listed keys and values, mono);
  - then a muted line "{n} attributes dropped (not on the allow-list)" and/or "{n} attribute dropped: nested too deep (over 32 levels)".
- **Unpriced model span:** warning callout "Cost unknown: no price for {model}" / "Calls are priced when they arrive. A price added now applies to new spans only." plus, for admins, the link "Add a price for {model}" → `/admin/prices` with the add dialog open and the model filled in.
- **Exception span:** danger callout `{error.type}` / "exception.type only: the exception message and stack trace are not stored (they can hold secrets)."
- **5,000-span cap** (`truncated = true`): warning callout "This trace has {n} spans; the first 5,000 are shown." / "Spans are listed in start order; later spans, their tokens and cost are not in the tree. The run's cost in the runs list counts all of them." ({n} is not served, only `truncated`: §21.11 gap 6; without it the title reads "This trace has more than 5,000 spans; the first 5,000 are shown.")
- **Sketch:**
  - root: `#/p/support-bot/runs/4bf92f3577b34da6`
  - unpriced call: `…?span=b6c7d8e9f0a1c23d`
  - exception span: `…?span=c1d2e3f4a5b60718`
  - nested too deep: `state=r-deep`
  - cap: `state=r-trace-cap`
- The per-span dropped counts are §21.11 gap 7.

### 21.6 Model prices (S5) and the "Unpriced models" list (X3)

Route `/admin/prices`.

**Page, top to bottom:**
1. **Header:** "Model prices" with the sub-line "What OpenTelemetry model calls cost, per 1M tokens". Admin actions: "Import LiteLLM file" (secondary) and "Add price" (primary).
2. **Muted note:** "Prices are per 1M tokens, for every project on this Console. Changes apply to new spans only; stored costs keep the price they were given."
3. **Member note** (members only).
4. **Table:**
   - columns: Model (mono, truncating), Input, Output, Cache read, Cache write (money, "—" when null), "Updated by" (`updatedByLabel`, name part, full label in `title`), "When" (`updatedAt`, relative);
   - admin row actions: "Edit", "Delete" (danger text).
   - Keyset pages of 100 (`?after=`), by model name; the pager line reads "{n} models · by name".
5. **"Unpriced models (30 days)"** (X3, h2): columns Model, Calls, Tokens, "Last seen", and for admins "Add price" (opens the add dialog with the model filled in). Note under it: "OpenTelemetry model calls with no price, from every project. Their cost stays unknown." Empty: the section shows "Every OpenTelemetry model call in the last 30 days had a price." Not served yet: §21.11 gap 1.

**Page states** (sketch `#/admin/prices`):

| State | What | Sketch |
|---|---|---|
| populated | as above | (no state) |
| empty | empty state "No prices yet" / "OTLP calls show cost unknown until a price exists. Steward apps send their own cost and are not affected." with both admin buttons, then the muted note | `state=empty` |
| loading | skeleton rows (6 × 7) | `state=loading` |
| error | the released problem block (503 DB_BUSY, Retry, request id) | `state=error` |
| X3 on | the list under the table | `x9=unpriced` |

**Add / edit price dialog**: wide; sticky footer; the whole dialog scrolls; alerts sit between the header and the footer. Body:
- Field "Model": mono; disabled when editing. Hint: "Exact model name the app sends (gen_ai.response.model), or provider/model."
- Two-column grid (one column below 760 px), each input with the suffix "USD / 1M": "Input", "Output", "Cache read (optional)" (hint "Empty: cache reads are priced as input."), "Cache write (optional)" (hint "Empty: cache writes are priced as input.").
- Muted line: "Applies to spans received after you save. Stored costs are not changed."
- Footer: "Cancel", then "Add price" or "Save price".
- Request: `PUT /api/model-prices/:model` `{ inputPerMTok, outputPerMTok, cacheReadPerMTok?, cacheWritePerMTok? }`.
- On 400: danger alert "Check the highlighted fields." / "Prices are numbers from 0 to 1,000,000 USD per 1M tokens (400 INVALID_REQUEST).", with per-field messages "Must be 0 or more." and "Not a finite number.".
- Toast "Price saved. New spans use it."
- Sketch: `state=r-price-add`, `r-price-edit`, `r-price-err`.

**Delete price**:
- Dialog "Delete price?" / "New calls to {model} from OpenTelemetry apps will show cost unknown. Stored costs are not changed. The audit log keeps the old price." with "Cancel" and "Delete price" (danger).
- Request: `DELETE /api/model-prices/:model`; a 404 reads as already gone.
- Toast "Price deleted".
- Sketch: `state=r-price-del`.

**Import LiteLLM file**: title "Import prices"; sticky footer; the preview scrolls inside the dialog. Body:
- "LiteLLM’s model_prices_and_context_window.json, up to 32 MB. You see what changes before anything is written."
- Then the field "Price file":
  - before a choice: a file input;
  - after: a row with the file name (mono, truncating), its size (for example "6.6 MB") and the ghost button "Choose another file".

Footer: "Cancel" and "Check file" (disabled until a file is chosen and while an error stands) → `POST /api/model-prices/import?dryRun=1`.

States:

| State | What | Sketch |
|---|---|---|
| pick a file | the file input; "Check file" disabled | `state=r-imp-pick` |
| preview | `{ added, changed, unchanged, skipped }` | `state=r-imp-preview` |
| not a LiteLLM file | 400 `IMPORT_INVALID` | `state=r-imp-notlitellm` |
| over 32 MB | 413 | `state=r-imp-toobig` |
| network error | the request did not reach the Console | `state=r-imp-network` |
| 0 usable prices | the preview has `added = changed = 0` and `skipped > 0` | `state=r-imp-zero` |
| too many models | 400 `IMPORT_TOO_MANY` | `state=r-imp-toomany` |
| busy / failed | 503 `IMPORT_BUSY` / `IMPORT_FAILED` | not drawn: §21.11 gap 8 |

**Preview:** "Preview" (h3), then four count tiles: Added, Changed, Unchanged, Skipped (2 × 2 below 760 px). Below them:
- a "Changed model" table (Input / Output, "$3.00 → $2.50" on the changed field; the per-model changes are §21.11 gap 9);
- the note "Only the added and changed models are written. Models not in the file keep their price. Skipped: {skipped} names or prices the Console refuses.";
- the primary button "Apply {added + changed} prices" → `POST /api/model-prices/import`, then the toast "Imported prices: {added} added, {changed} changed, {skipped} skipped".

**Error alerts** (each is a danger alert, title / body):

| State | Title | Body |
|---|---|---|
| not a LiteLLM file | "This is not a LiteLLM price file." | "Expected a JSON object of models with input_cost_per_token fields (400 IMPORT_INVALID). Download model_prices_and_context_window.json from the LiteLLM repository." |
| over 32 MB | "The file is over 32 MB." | "The limit is 32 MB (413 BODY_TOO_LARGE). Remove models you do not use and try again." The web checks the size before uploading. |
| network error | "The upload did not reach the Console." | "Check the connection and try again. Nothing was changed." |
| 0 usable prices | "The file has 0 usable prices ({skipped} skipped)." | "Every model was skipped: names over 200 characters, prices that are not numbers ≥ 0, or reserved names. Nothing was changed." |
| too many models | "Too many models (max 30,000)." | "The file lists {n} models (400 IMPORT_TOO_MANY). Remove models you do not use and try again." ({n} is not served: §21.11 gap 10; without it "The file lists more than 30,000 models (400 IMPORT_TOO_MANY).") |
| busy | "Another price import is running." | "Try again in a few seconds. Nothing was changed." |
| failed | "The file could not be read in time." | "Try again. Nothing was changed." |

Sheets: `shots/reach/prices-*`.

### 21.7 System — OpenTelemetry ingest, project deletes, key rows (S6)

**"OpenTelemetry ingest"** (h2), after "Eval data purge". Answer: `otlp` (absent on servers before 9.2: the section is not rendered).

1. **KPI row**, five cards:
   - "OTLP spans today": `installToday`, sub "of {caps.spansPerDayTotal} install-wide".
   - "Per-project limit": `caps.spansPerDay`, sub "floor {spansPerDayFloor} each · UTC day".
   - "Rejected today": Σ `rejected + rejectedProjectCap + rejectedInstallCap`, sub "all reasons".
   - "Waiting for a root": Σ `waitingForRoot`, sub "spans, all projects".
   - "Cost fallbacks": Σ `costFallbacks`, sub "Steward cost refused, table price used".
2. **Decode line** (muted, small): "Decoding: {workers} workers, {limitMb} MB each · {queued} waiting · {queueFull} refused, queue full (503) · {outOfMemory} ran out of memory (413) · {Σ sanitized} sanitized today", from `decode` and the projects' `sanitized`. `queueFull` and `outOfMemory` count since this instance started; when either is above 0 its part takes the warning text colour. Not drawn in the sketch: §21.11 gap 11.
3. **Per-project table** (`projects`, top 100 by spans today):
   - Columns: Project (name, truncating ≤ 260 px, id in `title`), "Spans today", Rejected (`rejected + rejectedProjectCap + rejectedInstallCap`), "Daily limit", "Waiting for a root".
   - "Daily limit" cell: warning pill "own limit" when `rejectedProjectCap > 0`; else the pill "install limit: {rejectedInstallCap}" when that is above 0; else "—".
   - The sketch's "Cost waiting" column is §21.11 gap 12.
4. **Root sweep line:** "Root sweep · last run {rel(lastRun)}"; "· last error {code} {rel}" when `lastError`. When `waiting = 'jobs_off'`: a warning pill "waiting", then "background jobs are off (STEWARD_CONSOLE_JOBS=off)". The sketch's "re-pointed 12 spans, 41 still waiting" is §21.11 gap 13.

**"Project deletes in progress"** (h2), after the OpenTelemetry section. Answer: `projectPurge` (absent before 9.2: not rendered).

None queued: "None." Otherwise a table with:
- Project: the id (mono). The name is gone with the project; the sketch's name is §21.11 gap 14.
- State, one pill per `state`:
  - `deleting` → info "deleting";
  - `waiting_for_database_cleanup` → neutral "waiting for database cleanup", `title` "Every row is deleted; the id stays reserved until the database vacuum has run.";
  - `needs_manual_vacuum` → warning "needs a manual VACUUM", `title` "The Console’s role may not vacuum: an operator runs VACUUM on spans, usage and content as their owner."
- Queued: `queuedAt`, relative.
- "Last error": `lastError.code` (mono, danger text) + relative time, or "—".

Note under the table: "Large projects are deleted in the background, 20,000 rows per batch. The project is already gone from every list; its keys were revoked." When any row needs a manual VACUUM, a warning callout sits above the table: "A project delete needs a manual VACUUM." / "Run VACUUM on spans, usage and content as their owner; the project id stays reserved until then." When `waiting = 'jobs_off'`, a warning pill "waiting" + "background jobs are off (STEWARD_CONSOLE_JOBS=off)" sits under the heading. The sketch draws "deleting" and a retrying row with a last error (`state=r-purge`, `state=r-purge-err`); the two vacuum states are not drawn: their copy is set here, and the sketch's "about 2,140,000 rows left" and "retrying" are §21.11 gap 15.

**"Ingest health per key"** (released table), now one row per key of every scope (`keys`, discriminated by `scope`):
- an `ingest` / `evals` row is unchanged;
- a `serve` row shows Label + id + the tag **serve**, "Last used" = `lastCheckedAt`, and "—" in Dropped, Rejected, Clock skew, SDK and the extra cells (its health fields are `null`, never 0). No "Last checked (serve)" column (X5 declined).
- A project whose only keys are serve keys lists them; the table never reads "No active keys." for it. That text appears only when `keys` is empty.

States: loading / error as released; `state=r-sys-jobsoff` (root sweep waiting); `state=r-purge`, `state=r-purge-err`. Sketch `#/admin/system`. Sheets: `shots/reach/system-*` (full page, so the lower sections are in view).

### 21.8 Audit rows (S7)

| Action | Summary text |
|---|---|
| `model_price_set { model, from, to }` | "Set the price of {model}: in {from} → {to}, out {from} → {to}" (only the changed fields; first set: "Set the price of {model}: in {to}, out {to}") |
| `model_price_deleted { model, from }` | "Deleted the price of {model} (was in {in}, out {out})" |
| `model_prices_imported { added, changed, skipped }` | "Imported prices: {added} added, {changed} changed, {skipped} skipped" |
| `key_created` with `scope: 'serve'` | "{label} ({projectId}) · scope serve" |

The action words: "Set a model price", "Deleted a model price", "Imported model prices". Money through the formatter. Sketch `#/admin/audit` (gpt-4o row: in $2.50 → $3.00, matching the prices table).

### 21.9 Errors (S8)

OTLP exception spans group like other errors. Each group shows:
- Name: the span name;
- Code: `error.type` (mono);
- Meaning: "error.type sent by an OpenTelemetry app";
- the released count and time columns.

The sample link opens the trace with that span selected. Sketch `#/p/support-bot/errors` (TimeoutError group).

### 21.10 Budget card (S9, OQ6 c)

Answer: `budget { state, spentUsd (stoppable), softUsd, hardUsd, allSpentUsd }`. The card replaces the released single meter when `allSpentUsd` is present and differs from `spentUsd`; otherwise the released card stands.

Top to bottom:
1. "Spent this month" (muted) and `usd(allSpentUsd)` (large, mono). On the right, a pill: "Over the hard limit" (danger) when `state = hard`, "Over the soft limit" (warning) when `soft`, none otherwise.
2. **Meter "All spend":** header "All spend" · "**{allSpentUsd}** of soft limit {softUsd}". The fill is `dataviz-cat-2` (≥ 3:1 on the track in both themes); a 2 px `text-primary` marker at the soft limit stands 5 px above and below the track. `role=meter`, `aria-valuetext` "{all} of the soft limit {soft}". The scale is max(all, hard) × 1.12.
3. **Meter "Stoppable spend (Steward apps)":** "**{spentUsd}** of hard limit {hardUsd}". The fill is `accent-solid`; a 4 px marker at the hard limit. Same scale.
4. **Note** (muted): "OpenTelemetry apps spent {all − stoppable}: counted for alerts, but the Console cannot stop them."

States:
- mixed spend: `state=r-bud-mixed`.
- Steward hit the hard limit (the pill turns danger): `state=r-bud-hard`.
- OpenTelemetry only, `spentUsd = 0`:
  - row 3 reads "Stoppable spend (Steward apps)" · "no Steward app", with no meter;
  - the note becomes "**Hard limit: no effect** — no Steward app in this project to stop. OpenTelemetry apps spent {all}: counted for alerts."
  - Sketch: `state=r-bud-otlp`.

A missing soft or hard limit drops that meter's marker and its "of … limit" text. At 375 px the header line wraps under the label; no two labels collide (drill). Sketch `#/p/support-bot/budgets`.

### 21.11 Sketch vs API gaps (the sketch draws it; no answer carries it yet)

1. **X3 "Unpriced models (30 days)"**: no read serves the list (model, calls, tokens, last seen, from all projects). 9.4 needs one, e.g. `GET /api/model-prices/unpriced` (member), from `usage` where `priced = false` and source OTLP over 30 days, top 100 by calls.
2. **Rejection reasons on S1**: `rejectedToday.invalid` is one number; the sketch splits it into "12 invalid ids · 6 project mismatch". Build: "{invalid} invalid".
3. **Install-wide total on S1's install-limit callout**: the project answer's `caps` lacks `spansPerDayTotal` (System has it). Add it to the project answer, or drop the number from the callout.
4. **Source name on S1's hard-limit callout and S4**: no project-level `service.name` list. S4 reads it from the root span's `attrs['service.name']` (stored when on the allow-list); S1 uses the generic wording.
5. **Runs list OTLP marker and source**: `RunRow` has no source / `service.name` / OTLP flag. 9.4 needs e.g. `source: 'steward' | 'otlp'` and `serviceName: string | null` on `RunRow`; until then the tag cannot be drawn.
6. **Span count past the trace cap**: `TraceResponse` has `truncated` only; the sketch's "7,412 spans" needs a total. Build without the number.
7. **Dropped-attribute counts per span** ("4 attributes dropped", "nested too deep"): not on `SpanRow`; only project/day counts exist (`attrsTooDeepToday`, System `attrsTooDeep`). Build without the line, or add the counts to span attrs.
8. **Import busy / failed** (503 `IMPORT_BUSY`, `IMPORT_FAILED`): served, not drawn; copy set in §21.6.
9. **Import preview per-model changes**: the dry run answers counts only; the sketch's "Changed model" table (before → after) needs a `changes: [{ model, from, to }]` list (capped). Build the counts only until it exists.
10. **Model count in IMPORT_TOO_MANY**: the problem has no count; the build uses the fallback text.
11. **System decode line** (`decode.queueFull`, `outOfMemory`, `sanitized`): served, not drawn; layout set in §21.7.
12. **System "Cost waiting" per project**: the System per-project row has no cost (the project answer has `waitingForRoot.costUsd`). Drop the column or add the cost.
13. **Root sweep "re-pointed N spans, M still waiting"**: `rootSweep` has `lastRun`, `lastError` and `waiting` only.
14. **Project name in the purge row**: `projectPurge` carries `projectId` only (the name is deleted with the project).
15. **Purge "rows left" and "retrying"**: not served; the API's states are `deleting`, `waiting_for_database_cleanup` and `needs_manual_vacuum` (+ `lastError`). The sketch's "about 2,140,000 rows left" and "retrying" pill are not built.

## 22. Serve callers (steward serve S0) — addendum

Added in stage S0 of `plans/20261225T235403Z-steward-serve-plan.md` (§11 rows 1–11; authorize additions §6.5; routes
§10). **Owner pick (2026-12-26): a mix** — A's project keys page (spend column, limits summary under the label, full
hard-limit sentence, "Edit limits" in the row) + B's run header ("Caller: …" under the title) + extra **E3 "By caller"
on Usage: yes**; E1 sparkline and E2 "Copy runs link" **no**: not built. B's side panel is dropped (sketch code behind
`?v10=b` as the record). Sketch source: `src/serve.js`, `src/serve.css`; sheets
`research/20261226-steward-serve-premises/build-s0/pick/` (index `README-sheets.md`).

Field names below are the plan's (S4 builds them; none is served by Console 0.8.1). Where the sketch draws something
the plan's answers don't carry, §22.7 says so; the build does not invent a field for it.

**Sketch links.** `variant-a.html?v10=a[&state=<state>][&role=member][&theme=dark]#<route>`, opened from
`sketches/console/`. Dialog states: `sv-edit`, `sv-edit-empty`, `sv-edit-err`, `sv-edit-race`, `sv-edit-busy`.

**Conventions for serve callers.**
- "Caller" is the user-facing word for the serve key a run was started with; the value is the key's **label**, the id
  only in `title` ("serve key {label} ({id})"). A run without one reads "—" in tables and "none (the app ran it
  itself)" on the run page.
- Spend goes through `C.usd` (two decimals at $1 and above, four below). The row's limits summary uses the plan's
  string with whole dollars dropping the cents ("$20 / month"); the dialog takes plain numbers with a "USD" suffix.
- Month = the UTC calendar month, the project budget's period (`periodStart`/`periodEnd`); "until {period end}" prints
  the first day of the next month ("1 Jan 2027").
- **Members read everything and change nothing**: "Edit limits" (and the existing "Revoke"/"Create key") are not
  rendered for them; the dialog is admin-only.
- Labels truncate with an ellipsis and the full text in `title`: Caller cell ≤ 150 px (110 px below 640 px), the
  limits summary lines ≤ 170 px (150 px below 640 px), "By caller" label ≤ 220 px.
- Widths and themes: 1280 and 375 px, light and dark (sheets); 1600 and 760 follow the released tables.

**Build note (owner ruling, S5: STACK, D33 extended).** So both tables fit their 1280 wrap, the build stacks instead of
adding columns: the caller is a small second line under the agent in the Agent cell (no line without one, as runs
without an error code), and the month spend is the Status cell's last line, "Spend this month: $16.42" (no line for
ingest and evals keys); no Caller or Spend column. The hard-limit sentence wraps before its date. After review (M1) the
caller line takes the Agent cell's whole width and truncates in the middle, keeping the end ("serve (pro…ction-eu)").

### 22.1 Routes

| Route | Screen | Answer |
|---|---|---|
| `/p/:projectId/runs` (`?serveKey=`) | runs list: Caller column + caller filter (§22.2) | runs answer: `RunRow.serveKey: { id, label } \| null`; filter `serveKey=` (member read) |
| `/p/:projectId/runs/:runId` | run header caller line (§22.3) | run answer `serveKey` |
| `/admin/projects/:id` | keys table: spend + limits; Edit limits dialog (§22.4) | key answer + `GET /api/projects/:id/usage?by=serve_key`; `PATCH /api/projects/:id/keys/:keyId` (admin) |
| `/p/:projectId/usage` | "By caller" table (§22.5) | `GET /api/projects/:id/usage?by=serve_key` with the page's range |

The sketch's route query is `?caller=<keyId>`; the build uses the server's name, `?serveKey=<keyId>`, in both the page
URL and the read.

### 22.2 Runs list — Caller column and filter (rows 1–2)

- **Column** "Caller", after "Version" (after "Agent" when the Version column is off), before "Duration": the key's
  label, or a muted "—" (title "no serve key: the app ran it itself"). OTLP runs always read "—".
- **Filter**: a select after the Agent (and Version) select: "Any caller" + every serve key of the project in the keys
  table's order, a revoked one suffixed " · revoked" (its runs stay findable). Choosing one sets `serveKey=` and resets the
  cursor; it filters running and finished rows alike. "Clear all" also clears it.
- **States**: as the runs list (loading, empty, error); filtered to a key with no runs → the list's existing
  "No runs match these filters" empty state.
- Member and admin: same.

### 22.3 Run page — caller line (row 3)

A line under the run title, above the ids: "Caller: **{label}**" (title "serve key {id}"), or "Caller: none (the app
ran it itself)" in muted text. The stats row is unchanged (stays one row at 1280). Not shown in the loading, error and
empty states. Member and admin: same.

### 22.4 Project keys — spend, limits, Edit limits (rows 4–11)

Key answer additions (S4): `budgetSoftUsd`, `budgetHardUsd`, `runsPerMinute`, `concurrentRuns` (each `null` = no
limit) and `budgetState: 'none' | 'ok' | 'soft' | 'hard'` (the project budget's state function with the key's
limits). Spend: `GET /api/projects/:id/usage?by=serve_key` (member) → the key's month spend (`keyBudget.spentUsd`'s
budgeted spend, §6.5).

Table, left to right (only the changes):
1. **Label** cell of a serve key: the label, then the limits summary in secondary small text, money on its own line
   and rate on the next: "$20 / month" / "60 runs/min · 4 at once". Only a soft limit: "$15 / month (alert only)".
   None set: "No limits". Ingest and evals keys: unchanged.
2. **Status**: `budgetState = 'soft'` → warning pill "Over soft limit"; `'hard'` → danger pill "Hard limit reached"
   with "runs refused until {period end}" under it; `'ok'`/`'none'` → the released "Active" pill; revoked →
   the released "Revoked {date}" pill (no budget pill).
3. **Spend this month** (new, after Status, right-aligned, header wraps to two lines): `C.usd(spent)` for serve keys,
   revoked included; "—" (title "only serve keys have their own spend") for ingest and evals keys.
4. **Ingest health**: truncates at 110 px with the full text in `title` (room for the new column at 1280).
5. **Actions** (admin): serve keys get "Edit limits" above "Revoke"; a revoked serve key shows "Edit limits" disabled
   (title "A revoked key's limits can't be changed") and no Revoke.

Under the table: "Spend this month (UTC) counts the runs each serve key started. A key at its hard limit gets new runs
refused until the month ends." Build note (owner ruling after the CI captures): shown only when the table has at least
one serve key row.

**Edit limits dialog** (admin, serve keys only; the wide dialog grammar, footer sticky when the body scrolls):
- Title "Edit limits: {label}". Intro: "Applies to runs started with **{label}** `{id}`. The project's own budget still
  applies. Leave a field empty for no limit."
- Fieldset "Monthly spend (UTC)": "Soft limit" (USD; hint "One alert when this key's spend passes it."), "Hard limit"
  (USD; hint "New runs with this key are refused above it until the month ends.").
- Fieldset "Rate": "Runs per minute" (runs / min; hint "More new runs get 429 RATE_LIMITED."), "Runs at once" (runs;
  hint "More concurrent runs get 429 SERVE_BUSY.": what steward serve answers for a concurrency cap; corrected in S5, review L2).
- Two columns at ≥ 640 px, one below. Note: "steward serve picks up a change within 60 s. Every change is in the audit
  log." (60 s = the authorize cache, plan §2; audit: §22.7 gap 2.)
- Footer: "Cancel" (ghost) · "Save limits" (primary) → `PATCH /api/projects/:id/keys/:keyId { budgetSoftUsd,
  budgetHardUsd, runsPerMinute, concurrentRuns }` → closes, toast "Limits saved. steward serve picks them up within
  60 s.", the row refreshes.

States:
- **Empty** (no limits yet): all four fields empty.
- **Saving**: fields read-only, "Saving…" disabled with `aria-busy`.
- **Validation** (`400 VALIDATION` with field names): danger callout "Check the highlighted fields." / "Nothing was
  saved." + code; per field: soft above hard → on Soft "The soft limit must not be above the hard limit."; below 1
  or negative → "Must be 1 or more." (rate fields; money fields "Must be 0 or more."); a fraction in a rate field →
  "Must be a whole number." Invalid inputs get `aria-invalid` and the message as `aria-describedby`. ("Must be 0 or
  more." is copy for an undrawn case.)
- **Race** (`409 KEY_REVOKED`): warning callout "This key was revoked while the dialog was open." / "Nothing was
  saved: a revoked key's limits can't be changed. Its spend stays counted for this month." + code; fields disabled;
  footer "Close" only; closing refreshes the table (the row turns revoked).
- Other errors: the released dialog error callout (network, 5xx).

Long values: a label truncates in the title (`title` holds it); the summary lines truncate at 170 px.

### 22.5 Usage — "By caller" (E3)

A section "By caller" after "By agent", in the same table grammar: columns "Caller", "Runs", "Cost" (right-aligned).
One row per serve key with spend or runs in the page's range (revoked ones keep their row with a muted "revoked"
after the label), then a muted "No caller" row for runs without one. The rows add up to the page's Cost KPI. Cost
through `C.usd`; unpriced follows the "By agent" rule. Empty range → the section is not rendered. Member and admin:
same.

### 22.6 Not built

E1 sparkline, E2 "Copy runs link", B's per-key side panel, A's "Caller" run stat (all drawn only as the round's record).

### 22.7 Sketch vs plan gaps (the sketch draws it; the plan's answers don't carry it yet)

1. **"By caller" read**: §10 names `GET /api/projects/:id/usage?by=serve_key` for the keys table's month spend. E3
   needs it to take the Usage page's range (`from`/`to`) and to answer runs and cost per key plus a `serveKey: null`
   row; S4 sets the shape, or E3 drops the "Runs" column / "No caller" row.
2. **Audit row for a limits change**: the dialog says "Every change is in the audit log", but the plan names no audit
   action for `PATCH …/keys/:keyId` limits. S4 adds one (e.g. `key.limits_updated` with before → after), or the
   sentence is dropped.
3. **Period end on the hard pill**: `budgetState` is on the key answer but `periodEnd` is on `keyBudget` (authorize)
   and the project budget answer; the keys page reads it from `GET /api/projects/:id/budget` (`periodEnd`) unless the
   key answer carries it.
4. **Money-field minimum**: §11 row 7 lists "negative"; a soft/hard limit of 0 is allowed by the sketch's rule "0 or
   more". S4's validation decides whether 0 (refuse all runs) is accepted.
