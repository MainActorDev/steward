/** The System page (phase-3 plan §9.5, P11, P20, P23, P24): banners, this instance's ingest metrics and pool, the open
 *  live streams, storage, the jobs with their next run from the scheduler's own rule (`nextDue`), key health and the
 *  unknown events of the last 30 days. The ingest metrics carry `sanitized` (0.1.1, plan phase 4 D17): events stored
 *  with U+FFFD in place of a NUL or an unpaired surrogate in free text, in the window and since start. */

import { readdirSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { Config } from '../config.ts';
import type { IngestMetrics } from '../ingest/metrics.ts';
import { senderStatus, type WebhookSender } from '../jobs/webhooks.ts';
import type { EvalPurger } from '../jobs/eval-purge.ts';
import type { DecodePoolStats } from '../otlp/decode-pool.ts';
import type { RootSweeper } from '../otlp/sweep.ts';
import { systemOtlp } from '../otlp/stats.ts';
import { DEFAULT_OTLP } from '../config.ts';
import type { BudgetQueryMetrics } from '../budget/routes.ts';
import { jobState, type JobName } from '../jobs/runs.ts';
import { nextDue, SCHEDULE_TEXT } from '../jobs/schedule.ts';
import type { LivePublisher } from '../live/publisher.ts';
import type { ApprovalWaiters } from '../approvals/waiters.ts';
import { contentRefusedSql, keyHealth, type KeyHealthRow } from './key-health.ts';
import type { SystemKey, SystemResponse } from './schemas.ts';
import { iso, num } from './sql.ts';

export const DISK_WARN_PCT = 80;
const H = 3_600_000;
const JOB_ORDER: readonly JobName[] = ['backup', 'restore_check', 'retention'];

export type StatFs = (dir: string) => { bavail: number | bigint; bsize: number | bigint; blocks: number | bigint };

export interface SystemDeps {
  pool: Pool; config: Pick<Config, 'backupDir' | 'diskBudgetGb' | 'secrets'> & Partial<Pick<Config, 'jobs' | 'otlp'>>; live: LivePublisher; metrics: IngestMetrics; now: Date;
  /** stage 5.2: the webhook sender on this instance (null = none) and the ack budget query counters */
  sender?: WebhookSender | null;
  /** stage 8.2: the eval purge loop on this instance (its last failure; null = none here) */
  evalPurger?: EvalPurger | null;
  /** stage 9.2: the OTLP root sweep on this instance (its last run and failure; null = none here) */
  rootSweeper?: RootSweeper | null;
  decode?: DecodePoolStats | null;
  budgetMetrics?: BudgetQueryMetrics;
  /** stage 6.2: the approval waiter registry (the long-polls row; required since 6.3) */
  waiters: ApprovalWaiters;
  /** test seam: the filesystem numbers of the backup directory (default `statfsSync`) */
  statfs?: StatFs;
}

/** dump bytes in the backup directory (the budget counts them with the database) */
function dumpBytes(dir: string): number {
  try { return readdirSync(dir).filter((f) => f.endsWith('.dump')).reduce((s, f) => s + statSync(join(dir, f)).size, 0); } catch { return 0; }
}

export function storageOf(dbBytes: number, c: Pick<Config, 'backupDir' | 'diskBudgetGb'>, statfs: StatFs = statfsSync): SystemResponse['storage'] {
  let backupFreeBytes: number | null = null;
  let fsTotal: number | null = null;
  if (c.backupDir !== null) {
    try { const s = statfs(c.backupDir); backupFreeBytes = Number(s.bavail) * Number(s.bsize); fsTotal = Number(s.blocks) * Number(s.bsize); } catch { /* not there yet */ }
  }
  const round = (x: number): number => Math.round(x * 10) / 10;
  if (c.diskBudgetGb !== null) {
    const budget = c.diskBudgetGb * 1e9;
    const used = dbBytes + (c.backupDir !== null ? dumpBytes(c.backupDir) : 0);
    return { dbBytes, backupFreeBytes, budgetBytes: budget, usedPct: round((used / budget) * 100), budgetSource: 'setting' };
  }
  if (backupFreeBytes !== null && fsTotal !== null && fsTotal > 0) {
    return { dbBytes, backupFreeBytes, budgetBytes: fsTotal, usedPct: round((1 - backupFreeBytes / fsTotal) * 100), budgetSource: 'filesystem' };
  }
  return { dbBytes, backupFreeBytes, budgetBytes: null, usedPct: null, budgetSource: null };
}

export async function readSystem(d: SystemDeps): Promise<SystemResponse> {
  const { pool, now } = d;
  const backupsOn = d.config.backupDir !== null;
  const dbBytes = num((await pool.query<{ b: string }>('SELECT pg_database_size(current_database()) AS b')).rows[0]!.b);
  const storage = storageOf(dbBytes, d.config, d.statfs);

  const lastRuns = await pool.query<{ job: JobName; started_at: Date | null; ended_at: Date | null; result: string | null; duration_ms: number | null; details: Record<string, unknown> | null; last_ok_at: Date | null; last_two: string[] | null }>(
    `SELECT j.job, l.started_at, l.ended_at, l.result, l.duration_ms, l.details, o.started_at AS last_ok_at,
            (SELECT array_agg(result ORDER BY started_at DESC) FROM (SELECT result, started_at FROM job_runs x WHERE x.job = j.job ORDER BY started_at DESC LIMIT 2) t) AS last_two
       FROM (VALUES ('backup'), ('restore_check'), ('retention')) j(job)
       LEFT JOIN LATERAL (SELECT * FROM job_runs r WHERE r.job = j.job ORDER BY started_at DESC LIMIT 1) l ON true
       LEFT JOIN LATERAL (SELECT started_at FROM job_runs r WHERE r.job = j.job AND r.result = 'ok' ORDER BY started_at DESC LIMIT 1) o ON true`);
  const byJob = new Map(lastRuns.rows.map((r) => [r.job, r]));
  const jobs: SystemResponse['jobs'] = [];
  for (const job of JOB_ORDER) {
    const r = byJob.get(job);
    const state = await jobState(pool, job);
    const enabled = job === 'retention' || backupsOn;
    const at = nextDue(job, state, now, backupsOn);
    jobs.push({
      job, schedule: SCHEDULE_TEXT[job], enabled,
      last: r?.started_at ? { startedAt: r.started_at.toISOString(), endedAt: iso(r.ended_at), result: r.result!, durationMs: r.duration_ms, details: r.details ?? {} } : null,
      lastOkAt: iso(r?.last_ok_at ?? null), nextAt: at ? at.toISOString() : null,
    });
  }

  const banners: SystemResponse['banners'] = [];
  const backup = byJob.get('backup');
  if (!backupsOn) banners.push({ level: 'warning', code: 'BACKUPS_OFF', detail: { setting: 'STEWARD_CONSOLE_BACKUP_DIR' } });
  else {
    const nextAt = jobs.find((j) => j.job === 'backup')!.nextAt;
    if (backup?.result === 'failed') banners.push({ level: 'danger', code: 'BACKUP_FAILED', detail: { at: iso(backup.started_at), error: backup.details?.['error'] ?? null, nextAt } });
    const lastOk = backup?.last_ok_at ?? null;
    if ((lastOk === null && backup?.started_at) || (lastOk !== null && now.getTime() - lastOk.getTime() > 24 * H)) {
      banners.push({ level: 'warning', code: 'BACKUP_STALE', detail: { lastOkAt: iso(lastOk), nextAt } });
    }
    const rc = byJob.get('restore_check');
    if (rc?.result === 'failed') banners.push({ level: 'danger', code: 'RESTORE_CHECK_FAILED', detail: { at: iso(rc.started_at), error: rc.details?.['error'] ?? null } });
  }
  const ret = byJob.get('retention');
  if (ret?.last_two && ret.last_two.length === 2 && ret.last_two.every((x) => x === 'failed')) {
    banners.push({ level: 'warning', code: 'RETENTION_MISSED', detail: { at: iso(ret.started_at), error: ret.details?.['error'] ?? null } });
  }
  if (storage.usedPct !== null && storage.usedPct >= DISK_WARN_PCT) {
    banners.push({ level: 'warning', code: 'DISK_HIGH', detail: { usedPct: storage.usedPct, budgetSource: storage.budgetSource } });
  }

  // K23 (OD1): who is limited by redaction, from the refused project's own rejections and the blame counters; the
  // banner names a project only for its OWN failures and budget refusals, or BUSY refusals it caused, after its last
  // rules save (so fixing the rule clears it)
  const since = new Date(now.getTime() - 24 * H);
  const red = await pool.query<{ id: string; failed_at: Date | null; rule: string | null; failed: number; busy: number; budget: number; caused: number; own_after: number; caused_after: number }>(
    `WITH r AS (SELECT project_id, count(*) FILTER (WHERE code = 'REDACTION_FAILED')::int AS failed, count(*) FILTER (WHERE code = 'REDACTION_BUSY')::int AS busy,
                       count(*) FILTER (WHERE code = 'REDACTION_BUDGET')::int AS budget
                  FROM ingest_rejections WHERE last_seen_at >= $1 AND code IN ('REDACTION_FAILED', 'REDACTION_BUSY', 'REDACTION_BUDGET') GROUP BY project_id),
          b AS (SELECT project_id, sum(busy_caused)::int AS caused FROM redaction_blame WHERE minute >= date_trunc('minute', $1::timestamptz) GROUP BY project_id)
     SELECT p.id, p.redaction_failed_at AS failed_at, p.redaction_failed_rule AS rule, coalesce(r.failed, 0) AS failed, coalesce(r.busy, 0) AS busy,
            coalesce(r.budget, 0) AS budget, coalesce(b.caused, 0) AS caused,
            (SELECT count(*)::int FROM ingest_rejections x WHERE x.project_id = p.id AND x.code IN ('REDACTION_FAILED', 'REDACTION_BUDGET')
               AND x.last_seen_at >= greatest($1, coalesce(p.redaction_rules_saved_at, $1))) AS own_after,
            (SELECT coalesce(sum(busy_caused), 0)::int FROM redaction_blame y WHERE y.project_id = p.id
               AND y.minute >= date_trunc('minute', greatest($1, coalesce(p.redaction_rules_saved_at, $1)))) AS caused_after
       FROM projects p LEFT JOIN r ON r.project_id = p.id LEFT JOIN b ON b.project_id = p.id
      WHERE p.deleting_at IS NULL -- phase-9 D19 (site 3)
        AND (p.redaction_failed_at IS NOT NULL OR coalesce(r.failed, 0) > 0 OR coalesce(r.budget, 0) > 0 OR coalesce(b.caused, 0) > 0)
      ORDER BY p.id`, [since]);
  const limited = red.rows.filter((x) => x.own_after > 0 || x.caused_after > 0).map((x) => x.id);
  if (limited.length > 0) banners.push({ level: 'warning', code: 'REDACTION_LIMITED', detail: { projects: limited } });
  banners.push(...await webhookBanners(pool));
  const poolBusy = num((await pool.query<{ n: string | null }>(`SELECT sum(busy) AS n FROM redaction_pool_busy WHERE minute >= date_trunc('minute', $1::timestamptz)`, [since])).rows[0]!.n);

  const keys = await pool.query(`SELECT id, project_id, label, scope, last_used_at, exporter_stats, rejected_total, skew_ms, skew_seen_at, last_budget_check_at, ${contentRefusedSql('$1')}
    FROM project_keys k WHERE revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = k.project_id) -- phase-9 D19 (site 4)
    ORDER BY project_id, created_at, id`, [now]);
  const unknown = await pool.query<{ project_id: string; type: string | null; v: number | null; count: string; last_at: Date }>(
    `SELECT project_id, type, v, count(*) AS count, max(received_at) AS last_at FROM unknown_events
      WHERE received_at >= $1 GROUP BY 1, 2, 3 ORDER BY 4 DESC, 1, 2 LIMIT 100`, [new Date(now.getTime() - 30 * 24 * H)]);

  const p = pool as Pool & { options: { max?: number } };
  return {
    checkedAt: now.toISOString(),
    banners,
    ingest: d.metrics.summary(),
    pool: { used: pool.totalCount - pool.idleCount, idle: pool.idleCount, waiting: pool.waitingCount, max: p.options.max ?? 10 },
    live: { open: d.live.open, max: d.live.maxStreams },
    longPolls: d.waiters.counts(),
    storage,
    jobs,
    keys: keys.rows.map((k) => systemKey(k, now)),
    unknownEvents: unknown.rows.map((u) => ({ projectId: u.project_id, type: u.type, v: u.v, count: num(u.count), lastAt: u.last_at.toISOString() })),
    redaction: red.rows.map((x) => ({ projectId: x.id, failedAt: iso(x.failed_at), rule: x.rule, refused24h: { failed: x.failed, busy: x.busy, budget: x.budget }, busyCaused24h: x.caused })),
    redactionPool: { busy24h: poolBusy },
    webhooks: await webhooksRow(d),
    budgetQuery: d.budgetMetrics ? d.budgetMetrics.summary() : { p99Ms: null, samples: 0, errors: 0 },
    evalPurge: await evalPurgeRow(d),
    projectPurge: await projectPurgeRow(d),
    otlp: await systemOtlp(pool, { config: d.config.otlp ?? DEFAULT_OTLP, now, jobs: d.config.jobs !== false, sweeper: d.rootSweeper ?? null, decode: d.decode ?? null }),
  };
}

/** stage 9.3 (owner's ruling on the System keys list): the released row + `scope` for ingest and evals keys; a serve
 *  key's ingest-health fields are null and its "last checked" is `last_used_at` (stamped by the authorize route) */
function systemKey(k: Record<string, unknown> & KeyHealthRow, now: Date): SystemKey {
  const base = { projectId: k['project_id'] as string, keyId: k['id'] as string, label: k['label'] as string, lastUsedAt: iso(k['last_used_at'] as Date | null) };
  if (k['scope'] === 'serve') {
    return { ...base, scope: 'serve', dropped: null, rejected: null, skewMs: null, skewSeenAt: null, skewFlagged: null, sdkVersion: null,
      contentRefused24h: null, lastBudgetCheckAt: null, lastCheckedAt: iso(k['last_used_at'] as Date | null) };
  }
  return { ...base, ...keyHealth(k, now), scope: k['scope'] as 'ingest' | 'evals' };
}

/** stage 9.2 (phase-9 D19, S6): projects being deleted in the background — shown here as "being deleted" and nowhere
 *  else; `lastError` is the queue row's last failed batch (code only). 9.4 (§21.11 gaps 14, 15): the project's name
 *  (its row stays until the purge ends), about how many rows are left, and whether the next run retries a failure */
async function projectPurgeRow(d: SystemDeps): Promise<SystemResponse['projectPurge']> {
  const r = await d.pool.query<{ project_id: string; name: string; queued_at: Date; last_error: string | null; last_error_at: Date | null; waiting: boolean; left: string }>(
    `SELECT q.project_id, p.name, q.queued_at, q.last_error, q.last_error_at, q.vacuum_wait_since IS NOT NULL AS waiting,
            greatest(0, q.queued_rows - q.purged_rows) AS left
       FROM project_purge q JOIN projects p ON p.id = q.project_id ORDER BY q.queued_at, q.project_id LIMIT 100`);
  return {
    projects: r.rows.map((x) => ({ projectId: x.project_id, name: x.name, queuedAt: x.queued_at.toISOString(), rowsLeft: num(x.left), retrying: x.last_error !== null && x.last_error !== 'EPURGE_VACUUM_DENIED', state: !x.waiting ? 'deleting' as const : x.last_error === 'EPURGE_VACUUM_DENIED' ? 'needs_manual_vacuum' as const : 'waiting_for_database_cleanup' as const, lastError: x.last_error !== null && x.last_error_at !== null ? { at: x.last_error_at.toISOString(), code: x.last_error } : null })),
    waiting: r.rows.length > 0 && d.config.jobs === false ? 'jobs_off' : null,
  };
}

/** stage 8.2 (D10, S12; owner addition 6): runs whose case rows still wait for the background purge, about how many case
 *  rows (`sum(cases)`, never `count(*)` over case rows), since when (the oldest queued delete) and whether it can run
 *  (`jobs_off`: this instance runs no background jobs, so nothing purges here) */
async function evalPurgeRow(d: SystemDeps): Promise<SystemResponse['evalPurge']> {
  const r = (await d.pool.query<{ runs: number; cases: string; started: Date | null }>(
    'SELECT count(*)::int AS runs, coalesce(sum(cases), 0)::bigint AS cases, min(queued_at) AS started FROM eval_purge_runs')).rows[0]!;
  return { runs: r.runs, approxCases: num(r.cases), startedAt: iso(r.started), waiting: r.runs > 0 && d.config.jobs === false ? 'jobs_off' : null, lastError: d.evalPurger?.lastError() ?? null };
}

/** §8b "Secret key", "Webhook sender" and "Webhook deliveries (24 h)": `set`/`missing` only, never the key id */
async function webhooksRow(d: SystemDeps): Promise<SystemResponse['webhooks']> {
  const st = await senderStatus(d.pool, d.sender ?? null, d.config.secrets);
  const keys = d.config.secrets;
  const known = keys ? [keys.currentId, ...keys.previousIds] : [];
  const r = (await d.pool.query(
    `SELECT (SELECT count(*)::int FROM project_webhooks WHERE NOT (key_id = ANY($1::text[]))) AS unknown_webhooks,
            count(*) FILTER (WHERE status = 'delivered')::int AS delivered,
            count(*) FILTER (WHERE status IN ('failed', 'refused'))::int AS failed,
            coalesce(array_agg(DISTINCT project_id ORDER BY project_id) FILTER (WHERE status IN ('failed', 'refused')), '{}') AS failed_projects
       FROM webhook_deliveries WHERE coalesce(finished_at, created_at) >= now() - interval '24 hours'`, [known])).rows[0] as
    { unknown_webhooks: number; delivered: number; failed: number; failed_projects: string[] };
  return {
    secretKey: keys ? 'set' : 'missing', sender: st.state, inFlight: st.inFlight, cap: st.cap, pending: st.pending, pendingUnknownKey: st.pendingUnknownKey,
    unknownKeyWebhooks: keys ? r.unknown_webhooks : 0,
    deliveries24h: { delivered: r.delivered, failed: r.failed, failedProjects: r.failed_projects },
  };
}

/** §8b system banner: an enabled webhook whose last 3 finished deliveries all failed, or one disabled by its 410 */
export async function webhookBanners(pool: Pool): Promise<SystemResponse['banners']> {
  const failing = (await pool.query<{ project_id: string }>(
    `SELECT w.project_id FROM project_webhooks w
      WHERE w.enabled AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = w.project_id) AND (SELECT count(*) = 3 AND bool_and(x.status = 'failed') FROM (
        SELECT status FROM webhook_deliveries d WHERE d.project_id = w.project_id AND d.status IN ('delivered', 'failed', 'refused')
         ORDER BY d.created_at DESC, d.id DESC LIMIT 3) x)
      ORDER BY 1`)).rows.map((x) => x.project_id);
  const gone = (await pool.query<{ project_id: string }>(`SELECT project_id FROM project_webhooks w WHERE NOT enabled AND disabled_reason = 'gone' AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = w.project_id) ORDER BY 1`)).rows.map((x) => x.project_id);
  return [
    ...(failing.length ? [{ level: 'danger' as const, code: 'WEBHOOK_FAILING' as const, detail: { projects: failing } }] : []),
    ...(gone.length ? [{ level: 'danger' as const, code: 'WEBHOOK_DISABLED' as const, detail: { projects: gone } }] : []),
  ];
}
