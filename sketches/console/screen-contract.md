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
