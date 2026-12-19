/** The System page (phase-3 plan §9.5, P11, P20, P23, P24): banners, this instance's ingest metrics and pool, the open
 *  live streams, storage, the jobs with their next run from the scheduler's own rule (`nextDue`), key health and the
 *  unknown events of the last 30 days. The ingest metrics carry `sanitized` (0.1.1, plan phase 4 D17): events stored
 *  with U+FFFD in place of a NUL or an unpaired surrogate in free text, in the window and since start. */

import { readdirSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { Config } from '../config.ts';
import type { IngestMetrics } from '../ingest/metrics.ts';
import { jobState, type JobName } from '../jobs/runs.ts';
import { nextDue, SCHEDULE_TEXT } from '../jobs/schedule.ts';
import type { LivePublisher } from '../live/publisher.ts';
import { keyHealth } from './key-health.ts';
import type { SystemResponse } from './schemas.ts';
import { iso, num } from './sql.ts';

export const DISK_WARN_PCT = 80;
const H = 3_600_000;
const JOB_ORDER: readonly JobName[] = ['backup', 'restore_check', 'retention'];

export type StatFs = (dir: string) => { bavail: number | bigint; bsize: number | bigint; blocks: number | bigint };

export interface SystemDeps {
  pool: Pool; config: Pick<Config, 'backupDir' | 'diskBudgetGb'>; live: LivePublisher; metrics: IngestMetrics; now: Date;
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

  const keys = await pool.query(`SELECT id, project_id, label, last_used_at, exporter_stats, rejected_total, skew_ms, skew_seen_at
    FROM project_keys WHERE revoked_at IS NULL ORDER BY project_id, created_at, id`);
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
    storage,
    jobs,
    keys: keys.rows.map((k) => ({ projectId: k.project_id, keyId: k.id, label: k.label, lastUsedAt: iso(k.last_used_at), ...keyHealth(k, now) })),
    unknownEvents: unknown.rows.map((u) => ({ projectId: u.project_id, type: u.type, v: u.v, count: num(u.count), lastAt: u.last_at.toISOString() })),
  };
}
