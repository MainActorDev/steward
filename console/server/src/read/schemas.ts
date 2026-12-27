/** Response schemas of the read API (phase-3 plan §9.5). Imports only `zod`: no Node or server module, so the web
 *  package can type-check this file under its own tsconfig. Exposed as the server package's `./read-schemas` subpath;
 *  the web app imports the inferred types with `import type` only (L6). The tests parse every route's answer with these. */

import { z } from 'zod';

/** the SDK's typed span error codes, for the Console web's error-code meanings (type only; the SDK file has no imports) */
export type { ServeBusyCode, ServeRateCode, TypedSpanCode } from '@mainactordev/steward/telemetry/codes';

const isoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const money = z.number().nonnegative().nullable();
const count = z.number().int().nonnegative();

export const RunStatus = z.string().min(1);

export const RunRow = z.object({
  runId: z.string(), traceId: z.string(), parentSpanId: z.string().nullable(), name: z.string(),
  parentRunId: z.string().nullable(),
  status: RunStatus, errorCode: z.string().nullable(), agentId: z.string().nullable(), agentVersion: z.string().nullable(), sessionId: z.string().nullable(),
  startedAt: isoTime, endedAt: isoTime.nullable(), receivedAt: isoTime,
  durationMs: z.number().nonnegative().nullable(), hops: z.number().int().nullable(),
  /** 9.4 (phase-9 §21.11 gaps 4, 5): `otlp` = the root span came through `/otlp` (`attrs.source`); `serviceName` = its
   *  resource's `service.name` (OTLP runs only; null when the app sent none) */
  source: z.enum(['steward', 'otlp']), serviceName: z.string().nullable(),
  modelCalls: count, toolCalls: count, tokens: count, costUsd: money, unpricedCalls: count,
  /** 9.4 (S3 "cost unknown: no price for {model}"): the first model name (byte order) among the unpriced calls, or null */
  unpricedModel: z.string().nullable(),
  current: z.object({ kind: z.enum(['model', 'tool', 'run', 'workflow']), name: z.string(), label: z.string().nullable(), startedAt: isoTime }).nullable(),
  /** steward serve S4 (§11 rows 1, 3): the serve key that started the run (validated at ingest), or null */
  serveKey: z.object({ id: z.string(), label: z.string() }).strict().nullable(),
}).strict();

/** stage 8.2 (D24, W17) + owner ruling G5 (8.3): the eval runs of the answer's time range (the runs page's range, the
 *  errors' 24 h window), capped at 1,000, in both states: `included: false` → "312 eval runs hidden" (the default
 *  filter left them out), `included: true` → "including 312 eval runs" (`includeEval=1`); `capped` → "1,000+" */
export const EvalRunsCount = z.object({ count, capped: z.boolean(), included: z.boolean() }).strict();
export const RunsResponse = z.object({
  runs: z.array(RunRow), running: z.array(RunRow).nullable(), runningTotal: count.nullable(),
  next: z.string().nullable(), prev: z.string().nullable(),
  evalRuns: EvalRunsCount,
}).strict();

/** `agents`: the agent ids seen in runs (the runs filter); `versioned` (stage 7.2, phase-7 plan §6.4): the Console's
 *  versioned agents with their aliases, last change first */
export const AgentsResponse = z.object({
  agents: z.array(z.string()),
  versioned: z.array(z.object({
    agentId: z.string(), latestVersion: z.number().int().positive().nullable(), createdAt: isoTime, lastChangeAt: isoTime, lastChangeBy: z.string().nullable(),
    latestCreatedAt: isoTime.nullable(), latestCreatedBy: z.string().nullable(),
    aliases: z.array(z.object({ alias: z.string(), version: z.number().int().positive(), movedAt: isoTime, movedBy: z.string() }).strict()),
  }).strict()),
}).strict();

export const SpanUsage = z.object({
  provider: z.string().nullable(), modelId: z.string().nullable(), model: z.string(), inputTokens: count, cacheReadTokens: count,
  cacheWriteTokens: count, outputTokens: count, costUsd: money, priced: z.boolean(),
}).strict();

export const SpanRow = z.object({
  spanId: z.string(), parentSpanId: z.string().nullable(), runId: z.string(), kind: z.string(), name: z.string(),
  status: z.string(), errorCode: z.string().nullable(), startedAt: isoTime, endedAt: isoTime.nullable(), receivedAt: isoTime,
  agentId: z.string().nullable(), agentVersion: z.string().nullable(), sessionId: z.string().nullable(),
  attrs: z.record(z.string(), z.unknown()), usage: SpanUsage.nullable(),
  /** stage 6.2 (§6.4, V12): a gated tool span's approval — id, state (`expired` once past its expiry), outcome, and
   *  (6.3, the run page's notes) who decided and the expiry; never args or the reason (content-class rows kept per D20) */
  approval: z.object({
    id: z.string(), state: z.enum(['pending', 'approved', 'denied', 'edited', 'expired', 'cancelled']), outcome: z.enum(['too_late']).nullable(),
    decidedBy: z.string().nullable(), expiresAt: isoTime, decidedAppGone: z.boolean(),
  }).strict().optional(),
  /** 9.4 (§21.11 gap 7): what the OTLP mapper left out of this span's attributes (`attrs.otlp`, written by the 9.2
   *  mapper; `nestedTooDeep` since 9.4): attributes not on the allow-list (or past the per-span cap), values cut to
   *  the length limit, attributes nested deeper than 32 levels. Sent only for an OTLP span that lost something. */
  otlp: z.object({ droppedAttributes: count, truncatedValues: count, nestedTooDeep: count }).strict().optional(),
}).strict();

/** `spanTotal` (9.4, §21.11 gap 6): the spans of the run's subtree, also past the `truncated` 5,000-span page */
export const TraceResponse = z.object({ run: RunRow, spans: z.array(SpanRow), truncated: z.boolean(), spanTotal: count }).strict();

export const SessionRow = z.object({
  sessionId: z.string(), runs: count, firstStartedAt: isoTime, lastStartedAt: isoTime, agents: z.array(z.string()),
  errors: count, tokens: count, costUsd: money, unpricedCalls: count,
}).strict();

export const SessionsResponse = z.object({
  sessions: z.array(SessionRow), runsWithoutSession: count.nullable(), next: z.string().nullable(), prev: z.string().nullable(),
}).strict();

export const SessionResponse = z.object({ session: SessionRow, runs: z.array(RunRow), truncated: z.boolean() }).strict();

export const ErrorGroup = z.object({
  kind: z.string(), name: z.string(), errorCode: z.string().nullable(), count: count, runs: count,
  firstSeen: isoTime, lastSeen: isoTime, sampleRunId: z.string(), sampleSpanId: z.string().nullable(), derived: z.boolean(),
  /** 9.4 (contract §21.9): 'otlp' when the group's spans came through `/otlp` (its code is the app's `error.type`) */
  source: z.enum(['steward', 'otlp']),
}).strict();

export const ErrorsResponse = z.object({ from: isoTime, to: isoTime, groups: z.array(ErrorGroup), truncated: z.boolean(), evalRuns: EvalRunsCount }).strict();

export const UsageSums = z.object({
  calls: count, inputTokens: count, cacheReadTokens: count, cacheWriteTokens: count, outputTokens: count,
  tokens: count, costUsd: money, unpricedCalls: count, unpricedTokens: count,
}).strict();

const UsageModelDay = z.object({ model: z.string(), calls: count, tokens: count, costUsd: money, unpricedCalls: count }).strict();

export const UsageResponse = z.object({
  range: z.enum(['7d', '30d', '90d']), from: isoTime, to: isoTime,
  totals: UsageSums,
  previous: z.object({ calls: count, tokens: count, costUsd: money, unpricedCalls: count }).strict(),
  days: z.array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), byModel: z.array(UsageModelDay) }).strict()),
  byModel: z.array(UsageSums.extend({ model: z.string(), provider: z.string().nullable() })),
  byAgent: z.array(UsageSums.extend({ agentId: z.string().nullable() })),
}).strict();

/** steward serve S4 (§22.5, owner decision 1): `GET /api/projects/:id/usage?by=serve_key` — "By caller" over the
 *  page's range; the rows add up to the page's totals (the last row, `serveKey: null`, is everything without a caller) */
export const UsageByCallerResponse = z.object({
  range: z.enum(['7d', '30d', '90d']), from: isoTime, to: isoTime,
  byServeKey: z.array(z.object({
    serveKey: z.object({ id: z.string(), label: z.string(), revoked: z.boolean() }).strict().nullable(),
    runs: count, calls: count, tokens: count, costUsd: money, unpricedCalls: count,
  }).strict()),
}).strict();
export type UsageByCallerResponse = z.infer<typeof UsageByCallerResponse>;

export const KeyHealth = z.object({
  dropped: count, rejected: count, skewMs: z.number().int().nullable(), skewSeenAt: isoTime.nullable(), skewFlagged: z.boolean(), sdkVersion: z.string().nullable(),
  /** stage 4.2 (K23): this key's content items refused in the last 24 h, by code */
  contentRefused24h: z.record(z.string(), count),
  /** stage 5.2 (§8b, R13 extra): the key's last budget check (`GET /v1/budget`); null = never (no guard) */
  lastBudgetCheckAt: isoTime.nullable(),
}).strict();

/** System keys list rows (stage 9.3, owner's ruling): `ingest` and `evals` keys keep the released row (P23 health) plus
 *  `scope`; a `serve` key ingests nothing, so its ingest-health fields are `null` (never a made-up 0) and it carries its
 *  own `lastCheckedAt` (`last_used_at`, stamped by `POST /v1/serve/authorize` at most once a minute) */
const SystemKeyBase = { projectId: z.string(), keyId: z.string(), label: z.string(), lastUsedAt: isoTime.nullable() };
export const SystemKeyIngest = KeyHealth.extend({ ...SystemKeyBase, scope: z.enum(['ingest', 'evals']) });
export const SystemKeyServe = z.object({
  ...SystemKeyBase, scope: z.literal('serve'),
  dropped: z.null(), rejected: z.null(), skewMs: z.null(), skewSeenAt: z.null(), skewFlagged: z.null(), sdkVersion: z.null(),
  contentRefused24h: z.null(), lastBudgetCheckAt: z.null(),
  lastCheckedAt: isoTime.nullable(),
}).strict();
export const SystemKey = z.discriminatedUnion('scope', [SystemKeyIngest, SystemKeyServe]);

/** stage 9.2 + 9.4 (phase-9 S1): `GET /api/projects/:id/otlp` (9.4 moved it off the project answer); counts
 *  only, today = the UTC day. 9.4 adds the rejection split (§21.11 gap 2) and the install-wide cap and total (gap 3). */
export const ProjectOtlp = z.object({
  enabled: z.boolean(),
  endpoint: z.string().nullable(),
  spansToday: count,
  rejectedToday: z.object({ invalid: count, mismatch: count, projectCap: count, installCap: count }).strict(),
  contentDroppedToday: count, attrsTooDeepToday: count, sanitizedToday: count,
  waitingForRoot: z.object({ spans: count, costUsd: z.number().nonnegative() }).strict(),
  stewardScopeSeen: z.boolean(),
  caps: z.object({ spansPerDay: count, spansPerDayTotal: count, spansPerDayFloor: count }).strict(),
  installToday: count,
  /** 9.4 (gap 4): `service.name`s of the project's OTLP runs in the last 30 days, most recent first, at most 3 */
  serviceNames: z.array(z.string()).max(3),
}).strict();
export type ProjectOtlp = z.infer<typeof ProjectOtlp>;

export const SystemResponse = z.object({
  checkedAt: isoTime,
  banners: z.array(z.object({
    level: z.enum(['danger', 'warning']),
    // 5.3 (§8b): WEBHOOK_FAILING (an enabled webhook's last 3 deliveries failed), WEBHOOK_DISABLED (its receiver's 410);
    // detail `{ projects: string[] }`
    code: z.enum(['BACKUP_FAILED', 'BACKUP_STALE', 'RESTORE_CHECK_FAILED', 'RETENTION_MISSED', 'DISK_HIGH', 'BACKUPS_OFF', 'REDACTION_LIMITED', 'WEBHOOK_FAILING', 'WEBHOOK_DISABLED']),
    detail: z.record(z.string(), z.unknown()),
  }).strict()),
  ingest: z.object({
    windowSeconds: count, capped: z.boolean(), eventsPerMin: z.number().nonnegative(), requests: count,
    errorRate: z.number().min(0).max(1).nullable(), p95AckMs: z.number().nonnegative().nullable(), sanitized: count, since: isoTime,
    total: z.object({ requests: count, errors: count, events: count, sanitized: count }).strict(),
  }).strict(),
  pool: z.object({ used: count, idle: count, waiting: count, max: count }).strict(),
  live: z.object({ open: count, max: count }).strict(),
  /** stage 6.2 (§6.4, r4): parked approval long-polls against the instance and per-project caps (required since 6.3) */
  longPolls: z.object({
    open: count, cap: count, perProjectCap: count, byProject: z.array(z.object({ projectId: z.string(), open: count }).strict()),
  }).strict(),
  storage: z.object({
    dbBytes: count, backupFreeBytes: count.nullable(), budgetBytes: count.nullable(), usedPct: z.number().min(0).nullable(),
    budgetSource: z.enum(['filesystem', 'setting']).nullable(),
  }).strict(),
  jobs: z.array(z.object({
    job: z.enum(['backup', 'restore_check', 'retention']), schedule: z.string(), enabled: z.boolean(),
    last: z.object({ startedAt: isoTime, endedAt: isoTime.nullable(), result: z.string(), durationMs: z.number().int().nullable(), details: z.record(z.string(), z.unknown()) }).strict().nullable(),
    lastOkAt: isoTime.nullable(), nextAt: isoTime.nullable(),
  }).strict()),
  keys: z.array(SystemKey),
  /** stage 8.2 (D10, S12): the eval purge queue; `startedAt` = the oldest queued delete; `waiting: 'jobs_off'` when this
   *  instance runs no background jobs */
  evalPurge: z.object({ runs: count, approxCases: count, startedAt: isoTime.nullable(), waiting: z.enum(['jobs_off']).nullable(),
    /** the purge loop's last failed batch on this instance (code only, never message text); cleared by the next batch */
    lastError: z.object({ at: isoTime, code: z.string().regex(/^([0-9A-Z]{5}|E[A-Z0-9_]{2,40}|ERROR)$/) }).strict().nullable() }).strict(),
  /** stage 9.2 (phase-9 S6, S9): the OTLP row — caps, today's install total, per-project counts (top 100 by spans
   *  today; projects with spans today or waiting for a root), the root sweep */
  otlp: z.object({
    enabled: z.boolean(),
    caps: z.object({ spansPerDay: count, spansPerDayTotal: count, spansPerDayFloor: count }).strict(),
    installToday: count,
    projects: z.array(z.object({
      projectId: z.string(), name: z.string(), spans: count,
      /** 9.4 (§21.11 gap 2): spans refused one by one — invalid ids, times or text / the resource named another project */
      rejectedInvalid: count, rejectedMismatch: count, rejectedProjectCap: count, rejectedInstallCap: count,
      costFallbacks: count, attrsTooDeep: count, contentDropped: count, sanitized: count, waitingForRoot: count,
      /** 9.4 (gap 12): the cost of the usage rows still waiting for their root ("Cost waiting") */
      waitingCostUsd: z.number().nonnegative(),
    }).strict()),
    rootSweep: z.object({
      lastRun: isoTime.nullable(),
      lastError: z.object({ at: isoTime, code: z.string().regex(/^([0-9A-Z]{5}|E[A-Z0-9_]{2,40}|ERROR)$/) }).strict().nullable(),
      waiting: z.enum(['jobs_off']).nullable(),
      /** 9.4 (gap 13): the last committed pass on this instance — spans re-pointed, spans still waiting after it */
      lastPass: z.object({ repointed: count, stillWaiting: count }).strict().nullable(),
    }).strict(),
    decode: z.object({ workers: count, limitMb: count, queued: count, queueFull: count, outOfMemory: count }).strict(),
  }).strict().optional(),
  /** stage 9.2 (phase-9 D19, S6): projects being deleted in the background (oldest 100) */
  projectPurge: z.object({
    projects: z.array(z.object({ projectId: z.string(),
      /** 9.4 (gap 14): the hidden project's name (its row stays until the purge ends) */
      name: z.string(),
      queuedAt: isoTime,
      /** 9.4 (gap 15): about how many spans + usage + content rows are left: max(0, rows when queued − rows purged) */
      rowsLeft: count,
      /** 9.4 (gap 15): the last batch failed (`lastError` set) and the next job run retries it; never for
       *  `needs_manual_vacuum` (`EPURGE_VACUUM_DENIED` waits for an operator, not a retry) */
      retrying: z.boolean(),
      /** 9.2: `waiting_for_database_cleanup` = swept clean, the id stays reserved until a vacuum ran (big purges);
       *  `needs_manual_vacuum` = the Console's own VACUUM could not vacuum (its role may not): an operator must run
       *  `VACUUM` on spans, usage and content as their owner */
      state: z.enum(['deleting', 'waiting_for_database_cleanup', 'needs_manual_vacuum']),
      lastError: z.object({ at: isoTime, code: z.string().regex(/^([0-9A-Z]{5}|E[A-Z0-9_]{2,40}|ERROR)$/) }).strict().nullable() }).strict()),
    waiting: z.enum(['jobs_off']).nullable(),
  }).strict().optional(),
  /** stage 5.2 (§8b): the secret key as set/missing only (never its id), the webhook sender, the ack budget query */
  webhooks: z.object({
    secretKey: z.enum(['set', 'missing']), sender: z.enum(['running', 'off', 'no_key']), inFlight: count, cap: count,
    pending: count, pendingUnknownKey: count,
    /** 5.3: webhooks sealed under a key id this instance does not hold (rotation incomplete) */
    unknownKeyWebhooks: count,
    /** 5.3: deliveries finished in the last 24 h across projects (failed includes refused by 410), and the projects
     *  with a failure */
    deliveries24h: z.object({ delivered: count, failed: count, failedProjects: z.array(z.string()) }).strict(),
  }).strict(),
  budgetQuery: z.object({ p99Ms: z.number().nullable(), samples: count, errors: count }).strict(),
  unknownEvents: z.array(z.object({ projectId: z.string(), type: z.string().nullable(), v: z.number().int().nullable(), count: count, lastAt: isoTime }).strict()),
  /** stage 4.2 (K23, OD1): projects whose own rules failed or ran over budget, or that caused REDACTION_BUSY refusals
   *  (a project refused only because of others is never listed); `redactionPool.busy24h` counts refusals nobody caused */
  redaction: z.array(z.object({
    projectId: z.string(), failedAt: isoTime.nullable(), rule: z.string().nullable(),
    refused24h: z.object({ failed: count, busy: count, budget: count }).strict(), busyCaused24h: count,
  }).strict()),
  redactionPool: z.object({ busy24h: count }).strict(),
}).strict();

export const RedactionRule = z.object({ name: z.string(), pattern: z.string(), flags: z.enum(['', 'i']) }).strict();

const ProjectBase = z.object({
  id: z.string(), name: z.string(), retentionSpansDays: z.number().int(), retentionUsageDays: z.number().int().nullable(),
  createdAt: isoTime, updatedAt: isoTime,
  // stage 4.2 (K15, D20; additive)
  contentEnabled: z.boolean(), retentionContentDays: z.number().int(), redactionRules: z.array(RedactionRule),
  redactionFailedAt: isoTime.nullable(), redactionFailedRule: z.string().nullable(),
});
export const ProjectsResponse = z.object({ projects: z.array(ProjectBase.extend({ lastEventAt: isoTime.nullable(), activeKeys: count }).strict()) }).strict();

export const KeysResponse = z.object({
  keys: z.array(z.object({
    id: z.string(), projectId: z.string(), label: z.string(), scope: z.string(), createdBy: z.string(),
    createdAt: isoTime, lastUsedAt: isoTime.nullable(), revokedAt: isoTime.nullable(), health: KeyHealth,
    /** steward serve S4 (screen contract §22.4): a serve key's limits (null = none; always null for ingest/evals keys),
     *  its budget state with its own limits (null for ingest/evals keys) and, at its hard limit, the start of the next
     *  budget month (UTC) when runs are allowed again */
    budgetSoftUsd: z.number().nonnegative().nullable(), budgetHardUsd: z.number().nonnegative().nullable(),
    runsPerMinute: z.number().int().positive().nullable(), concurrentRuns: z.number().int().positive().nullable(),
    budgetState: z.enum(['none', 'ok', 'soft', 'hard']).nullable(), refusedUntil: isoTime.nullable(),
    /** the key's month-to-date spend (UTC month; `keyBudget`'s numbers: `spentUsd` what its hard limit counts,
     *  `allSpentUsd` all of it); null for ingest and evals keys (§22.7 gap 1: no second read for the keys page) */
    spentUsd: z.number().nonnegative().nullable(), allSpentUsd: z.number().nonnegative().nullable(),
  }).strict()),
}).strict();

export const DeletePreviewResponse = z.object({
  rows: z.record(z.string(), count), keys: z.array(z.object({ id: z.string(), label: z.string() }).strict()),
  /** stage 8.2 (phase-8 D10): eval case rows as `sum(cases)` over the project's runs; shown as "about N case rows" */
  approxEvalCases: count,
}).strict();

// ------------------------------------------------------------------------------------------ stage 4.2: run content

export const ContentItemRow = z.object({
  kind: z.string(), seq: count, role: z.string().nullable(), text: z.string(),
  toolCalls: z.array(z.object({ id: z.string(), name: z.string(), arguments: z.string() }).strict()).nullable(),
  toolCallId: z.string().nullable(), error: z.boolean(), bytes: count, storedBytes: count, truncated: z.boolean(),
  redactions: z.object({ sdk: count, console: count }).strict(), ts: isoTime, receivedAt: isoTime,
}).strict();

/** K16 states: `shown` (also while content is off now: `contentEnabled` false), `off`, `deleted`, `purged`, `expired`, `none` */
export const ContentResponse = z.object({
  state: z.enum(['shown', 'off', 'deleted', 'purged', 'expired', 'none']),
  contentEnabled: z.boolean(), retentionContentDays: z.number().int(),
  prefix: z.object({ count: count, spanId: z.string(), runId: z.string() }).strict().nullable(),
  deleted: z.object({ at: isoTime, by: z.string(), scope: z.string() }).strict().nullable(),
  items: z.array(ContentItemRow), next: z.string().nullable(),
}).strict();

/** K18: what a content delete removes (or removed) */
export const ContentDeleteCounts = z.object({ items: count, bytes: count, runs: count }).strict();
/** 4.3: the run and session previews also carry the values redacted in them and the delete that already ran (the run
 *  peek's "Redacted" and "Deleted by …" lines); the project preview is the plain counts */
export const ContentPreview = ContentDeleteCounts.extend({
  redactions: count, deleted: z.object({ at: isoTime, by: z.string(), scope: z.string() }).strict().nullable(),
  /** D19: STEWARD_CONSOLE_BACKUP_KEEP, the days a backup can keep deleted content (the dialogs' backups line) */
  backupKeepDays: count,
}).strict();
/** the project purge's preview (Q1): the counts and the backups line's days */
export const ProjectContentPreview = ContentDeleteCounts.extend({ backupKeepDays: count }).strict();
/** 4.3 (the pick draws "Test a rule"): the sample after the built-ins and the given rules; nothing is stored */
export const RuleTestResponse = z.object({ text: z.string(), redactions: count }).strict();

export type ContentItemRow = z.infer<typeof ContentItemRow>;
export type ContentResponse = z.infer<typeof ContentResponse>;
export type ContentDeleteCounts = z.infer<typeof ContentDeleteCounts>;
export type ContentPreview = z.infer<typeof ContentPreview>;
export type ProjectContentPreview = z.infer<typeof ProjectContentPreview>;
export type RuleTestResponse = z.infer<typeof RuleTestResponse>;
export type RunRow = z.infer<typeof RunRow>;
export type RunsResponse = z.infer<typeof RunsResponse>;
export type AgentsResponse = z.infer<typeof AgentsResponse>;
export type SpanRow = z.infer<typeof SpanRow>;
export type TraceResponse = z.infer<typeof TraceResponse>;
export type SessionRow = z.infer<typeof SessionRow>;
export type SessionsResponse = z.infer<typeof SessionsResponse>;
export type SessionResponse = z.infer<typeof SessionResponse>;
export type ErrorGroup = z.infer<typeof ErrorGroup>;
export type ErrorsResponse = z.infer<typeof ErrorsResponse>;
export type UsageSums = z.infer<typeof UsageSums>;
export type UsageResponse = z.infer<typeof UsageResponse>;
export type KeyHealth = z.infer<typeof KeyHealth>;
export type SystemResponse = z.infer<typeof SystemResponse>;
export type SystemKey = z.infer<typeof SystemKey>;
export type ProjectsResponse = z.infer<typeof ProjectsResponse>;
export type KeysResponse = z.infer<typeof KeysResponse>;
export type DeletePreviewResponse = z.infer<typeof DeletePreviewResponse>;
/** the live view's `runs` event payload (§9.6): run ids per project, or null = refetch that project's lists */
export interface LiveRunsEvent { projects: Record<string, string[] | null> }

// ------------------------------------------------------------------------------------------ stage 5.2/5.3: budgets and webhooks
// (`src/webhooks/routes.ts`; contract §18.2–18.7). Delivery status is the server's closed list.
export const DeliveryStatus = z.enum(['pending', 'sending', 'delivered', 'failed', 'refused']);
const usdAmount = z.number().nonnegative();
export const BudgetResponse = z.object({
  budget: z.object({
    state: z.enum(['none', 'ok', 'soft', 'hard']), spentUsd: usdAmount, softUsd: usdAmount.nullable(), hardUsd: usdAmount.nullable(),
    periodStart: isoTime, periodEnd: isoTime,
    /** stage 9.2 (OQ6 c): all spend; `spentUsd` is the budgeted (stoppable) part */
    allSpentUsd: usdAmount.optional(),
  }).strict(),
  calls: count, unpricedCalls: count,
  alerts: z.array(z.object({
    threshold: z.enum(['soft', 'hard']), limitUsd: usdAmount, spentUsd: usdAmount, crossedAt: isoTime,
    /** 5.3: the alert's newest webhook message (never a `budget.test` one); null = none queued (no webhook then) */
    delivery: z.object({ status: DeliveryStatus, attempt: count, httpStatus: z.number().int().nullable(), errorClass: z.string().nullable() }).strict().nullable(),
  }).strict()),
}).strict();

export const WebhookResponse = z.object({
  webhook: z.object({
    host: z.string(), enabled: z.boolean(), disabledReason: z.string().nullable(), keyKnown: z.boolean(), createdAt: isoTime, updatedAt: isoTime,
    lastDelivery: z.object({
      status: DeliveryStatus, attempt: count, httpStatus: z.number().int().nullable(), errorClass: z.string().nullable(), createdAt: isoTime, finishedAt: isoTime.nullable(),
    }).strict().nullable(),
    /** stage 6.2 (OQ2 = c): the events this webhook receives (required since 6.3) */
    events: z.array(z.enum(['budget', 'approval'])).min(1),
  }).strict().nullable(),
  /** 5.3: whether STEWARD_CONSOLE_SECRET_KEY is set (webhooks on); never the key or its id */
  secretKey: z.enum(['set', 'missing']),
}).strict();

export const DeliveriesResponse = z.object({
  deliveries: z.array(z.object({
    id: z.string(), type: z.string().nullable(), threshold: z.enum(['soft', 'hard']).nullable(), period: z.string().nullable(),
    /** steward serve S4: the serve key of a key spend alert's message (null for the project's own messages) */
    serveKeyId: z.string().nullable(),
    attempt: count, status: DeliveryStatus, httpStatus: z.number().int().nullable(), errorClass: z.string().nullable(), host: z.string().nullable(),
    nextAttemptAt: isoTime.nullable(), createdAt: isoTime, finishedAt: isoTime.nullable(),
  }).strict()),
  next: z.string().nullable(),
}).strict();
export type BudgetResponse = z.infer<typeof BudgetResponse>;
export type WebhookResponse = z.infer<typeof WebhookResponse>;
export type DeliveriesResponse = z.infer<typeof DeliveriesResponse>;

// stage 6.2/6.3 (§6.4): the approvals inbox and history (`src/approvals/routes-api.ts` toApi). `args` is the stored,
// redacted TEXT, never parsed (p4: a credential marker can leave it invalid JSON); `now` is the server's clock.
export const ApprovalState = z.enum(['pending', 'approved', 'denied', 'edited', 'expired', 'cancelled']);
export const ApprovalRow = z.object({
  id: z.string(), tool: z.string(), args: z.string(), argsRedactions: count, argsTruncated: z.boolean(), editable: z.boolean(),
  runId: z.string(), spanId: z.string(), traceId: z.string(), sessionId: z.string().nullable(),
  state: ApprovalState, outcome: z.enum(['too_late']).nullable(), appGone: z.boolean(),
  createdAt: isoTime, expiresAt: isoTime, decidedAt: isoTime.nullable(), lastPolledAt: isoTime.nullable(),
  decidedBy: z.string().nullable(), reason: z.string().nullable(), editedArgs: z.unknown(),
  /** 6.3: the app was not waiting when the person decided (recorded, nothing ran) */
  decidedAppGone: z.boolean(),
}).strict();
/** `GET /api/projects/:id/approvals?state=pending|decided`: pending = one list of at most 500 rows with the full count in
 *  `total` and `next` null; decided = keyset pages (`next`), `total` null */
export const ApprovalsResponse = z.object({
  now: isoTime, total: count.nullable(), next: z.string().nullable(), approvals: z.array(ApprovalRow),
}).strict();
export type ApprovalState = z.infer<typeof ApprovalState>;
export type ApprovalRow = z.infer<typeof ApprovalRow>;
export type ApprovalsResponse = z.infer<typeof ApprovalsResponse>;

// ------------------------------------------------------------------------------------------ stage 7.2: agent versions
// (`src/agents/routes-api.ts`, `routes-v1.ts`; plan §6.3–§6.4, §13 "Needed by the owner-picked sketch A1"). The web's
// agent types come from these (as phase 6's approval schemas), and the server tests parse every answer with them.
const positive = z.number().int().positive();
export const AgentParamValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const AgentConfig = z.object({
  systemPrompt: z.string(), model: z.string(), tools: z.array(z.string()), params: z.record(z.string(), AgentParamValue),
}).strict();
export const AgentAliasRow = z.object({ alias: z.string(), version: positive, movedAt: isoTime, movedBy: z.string() }).strict();
/** stage 8.2 (owner-approved E8): per suite, the newest eval run of this version on the suite gate's baseline ref
 *  (`refs/heads/main` when the suite has no baseline rule), ANY verdict; PR-ref runs are never shown */
export const AgentLastEval = z.object({
  suite: z.string(), ref: z.string(), runId: z.string(), verdict: z.enum(['pass', 'fail', 'none']), passRate: z.number(), receivedAt: isoTime,
}).strict();
export const AgentVersionRow = z.object({
  version: positive, note: z.string().nullable(), bytes: count, configSha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: isoTime, createdBy: z.string(), aliases: z.array(z.string()),
  /** E1: the newest run of this version inside the project's span retention; null = none in `spanRetentionDays` */
  lastRunAt: isoTime.nullable(),
  /** E8: one row per suite that has such a run, suites in name order */
  lastEvals: z.array(AgentLastEval),
}).strict();
/** `GET /api/projects/:id/agents/:agentId?before=&limit=` */
export const AgentResponse = z.object({
  agentId: z.string(), latestVersion: positive.nullable(), createdAt: isoTime,
  latestCreatedAt: isoTime.nullable(), latestCreatedBy: z.string().nullable(), spanRetentionDays: count,
  aliases: z.array(AgentAliasRow), versions: z.array(AgentVersionRow),
  /** every version of the agent (the "50 of 312" line), not the page length */
  total: count,
  /** the `before` of the next page (a version number), or null */
  next: z.string().nullable(),
}).strict();
/** `GET /api/projects/:id/agents/:agentId/versions/:version` (stands alone for a deep link) */
export const AgentVersionResponse = z.object({
  agentId: z.string(), version: positive, config: AgentConfig, configSha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: count,
  note: z.string().nullable(), createdAt: isoTime, createdBy: z.string(), aliases: z.array(z.string()),
  /** aliases that pointed at this version at an earlier move and no longer do ("Move prod back to v6") */
  aliasesHeldBefore: z.array(z.string()),
  lastRunAt: isoTime.nullable(), spanRetentionDays: count, latestVersion: positive.nullable(),
  /** E8, as on the version rows */
  lastEvals: z.array(AgentLastEval),
}).strict();
export const AliasMove = z.object({
  id: z.string(), from: positive.nullable(), to: positive, by: z.string(), at: isoTime,
  /** a move back to an earlier version (`to < from`) that the alias held at an earlier move; forward moves are false */
  movedBack: z.boolean(),
}).strict();
/** `GET /api/projects/:id/agents/:agentId/aliases/:alias/moves?cursor=&limit=` */
export const AliasMovesResponse = z.object({
  /** every move of this alias (the "N moves" line), not the page length */
  total: count, moves: z.array(AliasMove), next: z.string().nullable(),
}).strict();
/** `POST /api/projects/:id/agents/:agentId/versions` → 201 */
export const CreateVersionResponse = z.object({ version: positive }).strict();
/** `PUT /api/projects/:id/agents/:agentId/aliases/:alias` → 200 (`moved: false` = it already pointed there) */
export const MoveAliasResponse = z.object({ alias: z.string(), version: positive, moved: z.boolean(), from: positive.nullable() }).strict();
/** `GET /v1/agents/:agentId/aliases/:alias` → 200 (what the SDK loader reads) */
export const AgentAliasV1Response = z.object({ agentId: z.string(), alias: z.string(), version: positive, config: AgentConfig, createdAt: isoTime }).strict();

/** the problem body every error answer has (RFC 9457 + `code`, `requestId`) and the agent routes' extension members */
const problemBase = { type: z.string(), title: z.string(), status: z.number().int(), code: z.string(), detail: z.string().optional(), requestId: z.string().optional() };
export const AliasMovedProblem = z.object({ ...problemBase, code: z.literal('ALIAS_MOVED'), current: positive.nullable(), by: z.string().nullable(), at: isoTime.nullable() }).strict();
export const AgentLimitProblem = z.object({
  ...problemBase, code: z.literal('AGENT_LIMIT'),
  cap: z.enum(['agentsPerProject', 'versionsPerAgent', 'aliasesPerAgent', 'configBytesPerProject']), limit: positive,
}).strict();
export const VersionUnchangedProblem = z.object({ ...problemBase, code: z.literal('AGENT_VERSION_UNCHANGED'), version: positive }).strict();
export const VersionNotFoundProblem = z.object({ ...problemBase, code: z.literal('VERSION_NOT_FOUND'), latestVersion: positive.nullable() }).strict();
/** a byte-limit refusal (prompt, params or the whole config): numbers only, never content */
export const VersionTooLargeProblem = z.object({ ...problemBase, code: z.literal('AGENT_VERSION_INVALID'), path: z.string(), bytes: count, limit: positive }).strict();

export type AgentParamValue = z.infer<typeof AgentParamValue>;
export type AgentConfig = z.infer<typeof AgentConfig>;
export type AgentAliasRow = z.infer<typeof AgentAliasRow>;
export type AgentVersionRow = z.infer<typeof AgentVersionRow>;
export type AgentResponse = z.infer<typeof AgentResponse>;
export type AgentVersionResponse = z.infer<typeof AgentVersionResponse>;
export type AliasMove = z.infer<typeof AliasMove>;
export type AliasMovesResponse = z.infer<typeof AliasMovesResponse>;
export type CreateVersionResponse = z.infer<typeof CreateVersionResponse>;
export type MoveAliasResponse = z.infer<typeof MoveAliasResponse>;
export type AgentAliasV1Response = z.infer<typeof AgentAliasV1Response>;
export type AliasMovedProblem = z.infer<typeof AliasMovedProblem>;
export type AgentLimitProblem = z.infer<typeof AgentLimitProblem>;
export type VersionUnchangedProblem = z.infer<typeof VersionUnchangedProblem>;
export type VersionNotFoundProblem = z.infer<typeof VersionNotFoundProblem>;
export type VersionTooLargeProblem = z.infer<typeof VersionTooLargeProblem>;

// ------------------------------------------------------------------------------------------ stage 8.3: eval answers
// (`src/evals/routes-api.ts`, `gates.ts`; phase-8 plan §6.4, D5, D11, D12, D25, D28, D29; screen contract §20.13). The
// web's eval types come from these (no hand-written copies), and the server read and gate tests parse every answer.
const verdict = z.enum(['pass', 'fail', 'none']);
/** a share 0..1 (pass rates, score means, D5 thresholds) */
const unitShare = z.number().min(0).max(1);
/** md5 of the canonical gate (D25); a suite with no gate has md5('null') */
const gateEtag = z.string().regex(/^[0-9a-f]{32}$/);
/** a stored gate in D5's wire names, defaults filled by the gate `PUT` */
export const EvalGate = z.object({
  minPassRate: unitShare.optional(),
  minScores: z.record(z.string(), unitShare).optional(),
  baseline: z.object({ alias: z.string(), ref: z.string(), maxPassRateDrop: unitShare, noNewFailures: z.boolean() }).strict().optional(),
  onMissingBaseline: z.enum(['pass', 'fail']),
}).strict();
const gateHead = { gate: EvalGate.nullable(), gateEtag, gateUpdatedAt: isoTime.nullable(), gateUpdatedBy: z.string().nullable() };
/** the baseline run a verdict compared with (null when none was compared) */
export const EvalBaseline = z.object({ runId: z.string(), alias: z.string(), version: z.string(), ref: z.string(), passRate: unitShare }).strict();
/** `GET /api/projects/:id/evals`: suites, last run first */
export const EvalSuitesResponse = z.object({
  suites: z.array(z.object({
    suite: z.string(), ...gateHead, lastRunAt: isoTime.nullable(), runs30d: count, total: count,
    last: z.object({ id: z.string(), verdict, passRate: unitShare, receivedAt: isoTime }).strict().nullable(),
  }).strict()),
}).strict();
export const EvalTrendPoint = z.object({
  runId: z.string(), receivedAt: isoTime, passRate: unitShare, verdict, agentVersion: z.string().nullable(), gitRef: z.string().nullable(),
}).strict();
export const EvalTrendBucket = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), runs: count, meanPassRate: unitShare, minPassRate: unitShare, maxPassRate: unitShare,
  pass: count, fail: count, none: count,
}).strict();
/** `GET …/evals/:suite?range=&agent=&version=`: gate head, counts, the trend (D29: `runs` ≤ 500 points, else `daily`
 *  buckets) and the version comparison (D11) */
export const EvalSuiteResponse = z.object({
  suite: z.string(), ...gateHead, lastRunAt: isoTime.nullable(), runs30d: count, total: count,
  trend: z.object({
    range: z.union([z.literal(30), z.literal(90), z.literal(365)]), runs: count, mode: z.enum(['runs', 'daily']),
    points: z.array(EvalTrendPoint), buckets: z.array(EvalTrendBucket),
  }).strict(),
  versions: z.array(z.object({
    agentId: z.string().nullable(), agentVersion: z.string().nullable(), runs: count, meanPassRate: unitShare, lastRunAt: isoTime,
    scoreMeans: z.record(z.string(), z.number()),
  }).strict()),
}).strict();
export const EvalRunRow = z.object({
  id: z.string(), receivedAt: isoTime, gitSha: z.string().nullable(), gitRef: z.string().nullable(), agentId: z.string().nullable(),
  agentVersion: z.string().nullable(), agentAlias: z.string().nullable(), verdict, passRate: unitShare, cases: count, passed: count,
  baselineRunId: z.string().nullable(),
  /** owner-approved sketch addition G1 (8.3): the baseline run's time, for the runs table's Baseline column */
  baselineReceivedAt: isoTime.nullable(),
}).strict();
/** `GET …/evals/:suite/runs?cursor=&range=30|90|365&agent=&version=&limit=`: 25 per page by default (1–100), newest
 *  first; `total` counts the filtered runs (owner-approved sketch addition G4: the trend's text table pages here) */
export const EvalRunsResponse = z.object({ runs: z.array(EvalRunRow), total: count, next: z.string().nullable() }).strict();
/** `GET …/evals/:suite/runs/:runId`: the run with its stored verdict detail */
export const EvalRunResponse = z.object({
  run: EvalRunRow.extend({
    startedAt: isoTime.nullable(), endedAt: isoTime.nullable(), traceProject: z.string().nullable(), scoreMeans: z.record(z.string(), z.number()),
    reasons: z.array(z.string()), gate: EvalGate.nullable(), gateSetAt: isoTime.nullable(),
    /** owner-approved sketch addition G2 (8.3): the baseline block carries the baseline run's time */
    baseline: EvalBaseline.extend({ receivedAt: isoTime.nullable() }).strict().nullable(),
    /** owner-approved sketch addition G3 (8.3): the version the gate's alias pointed at when the run was posted (null
     *  without a baseline rule or when it could not resolve) */
    aliasVersion: z.string().nullable(),
    failing: count, newlyFailing: count,
  }).strict(),
  detailRetentionDays: z.number().int().positive(),
}).strict();
export const EvalCaseRow = z.object({
  id: z.string(), pass: z.boolean(), scores: z.record(z.string(), z.number()), metric: z.string().nullable(), detail: z.string().nullable(),
  detailDeleted: z.boolean(), traceId: z.string().nullable(), runId: z.string().nullable(), runStored: z.boolean(), newlyFailing: z.boolean(),
}).strict();
/** `GET …/runs/:runId/cases?cursor=&failing=1`: 50 per page, failing first, then by case id */
export const EvalCasesResponse = z.object({
  total: count, failing: count, detailRetentionDays: z.number().int().positive(), traceProject: z.string().nullable(),
  cases: z.array(EvalCaseRow), next: z.string().nullable(),
}).strict();
/** `GET …/evals/:suite/cases?id=`: one case's last 30 runs, newest first */
export const EvalCaseHistoryResponse = z.object({
  caseId: z.string(),
  runs: z.array(z.object({
    runId: z.string(), receivedAt: isoTime, agentId: z.string().nullable(), agentVersion: z.string().nullable(), gitSha: z.string().nullable(),
    gitRef: z.string().nullable(), verdict, pass: z.boolean(),
  }).strict()),
}).strict();
/** `PUT …/evals/:suite/gate` → 200 / 201 (the new ETag also in the `ETag` header) */
export const EvalGateSaved = z.object({ suite: z.string(), ...gateHead }).strict();
/** `412 GATE_CHANGED` (gate `PUT`, suite `DELETE`): the current gate, its ETag, who and when (null fields: no suite) */
export const GateChangedProblem = z.object({
  ...problemBase, code: z.literal('GATE_CHANGED'),
  current: z.object({ gate: EvalGate.nullable(), gateEtag: gateEtag.nullable(), gateUpdatedAt: isoTime.nullable(), gateUpdatedBy: z.string().nullable() }).strict(),
}).strict();
/** `400 GATE_INVALID`: `path` names D5 fields only (`gate.minPassRate`, `gate.baseline.ref`, …) */
export const GateInvalidProblem = z.object({ ...problemBase, code: z.literal('GATE_INVALID'), path: z.string() }).strict();
/** `POST …/evals/:suite/gate/test` (E2): the gate as normalised, the last run judged by it, the 30 before it */
export const EvalGateTestResponse = z.object({
  gate: EvalGate,
  lastRun: z.object({
    runId: z.string(), receivedAt: isoTime, storedVerdict: verdict, verdict, reasons: z.array(z.string()), baseline: EvalBaseline.nullable(),
  }).strict().nullable(),
  previous: z.object({ runs: count, wouldPass: count, wouldFail: count }).strict(),
}).strict();
/** `GET …/evals/:suite/delete-preview` (admin) */
export const EvalSuiteDeletePreview = z.object({ suite: z.string(), runs: count, approxCases: count, gateEtag }).strict();
/** `DELETE …/evals/:suite` (admin, `If-Match`) */
export const EvalSuiteDeleted = z.object({ deleted: z.string(), runs: count, approxCases: count }).strict();
export type EvalGate = z.infer<typeof EvalGate>;
export type EvalBaseline = z.infer<typeof EvalBaseline>;
export type EvalSuitesResponse = z.infer<typeof EvalSuitesResponse>;
export type EvalTrendPoint = z.infer<typeof EvalTrendPoint>;
export type EvalTrendBucket = z.infer<typeof EvalTrendBucket>;
export type EvalSuiteResponse = z.infer<typeof EvalSuiteResponse>;
export type EvalRunRow = z.infer<typeof EvalRunRow>;
export type EvalRunsResponse = z.infer<typeof EvalRunsResponse>;
export type EvalRunResponse = z.infer<typeof EvalRunResponse>;
export type EvalCaseRow = z.infer<typeof EvalCaseRow>;
export type EvalCasesResponse = z.infer<typeof EvalCasesResponse>;
export type EvalCaseHistoryResponse = z.infer<typeof EvalCaseHistoryResponse>;
export type EvalGateSaved = z.infer<typeof EvalGateSaved>;
export type GateChangedProblem = z.infer<typeof GateChangedProblem>;
export type GateInvalidProblem = z.infer<typeof GateInvalidProblem>;
export type EvalGateTestResponse = z.infer<typeof EvalGateTestResponse>;
export type EvalSuiteDeletePreview = z.infer<typeof EvalSuiteDeletePreview>;
export type EvalSuiteDeleted = z.infer<typeof EvalSuiteDeleted>;
