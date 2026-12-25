/** OTLP numbers for the project read (S1) and System (S6, S9) (phase-9 plan §6.5, S1/S6/S9; stage 9.2). Today means
 *  the current UTC day (the caps reset at 00:00 UTC). Counts only — never span names, attribute values or content.
 *  - project: the endpoint (null when OTLP is off), today's admitted and refused spans by class, prompts dropped
 *    (content switch off), spans and cost still waiting for their root, and whether Steward's own exporter was seen
 *    in the last 7 days (S1: "use consoleExporter instead");
 *  - System: the three caps, today's install total, per project (not being deleted) today's numbers incl. cap hits
 *    and cost fallbacks, spans waiting for a root, and the root sweep's last run and error on this instance. */

import type { Pool } from 'pg';
import type { OtlpConfig } from '../config.ts';
import type { PurgeError } from '../jobs/eval-purge.ts';
import { num } from '../read/sql.ts';
import type { DecodePoolStats } from './decode-pool.ts';
import type { RootSweeper } from './sweep.ts';

export interface ProjectOtlp {
  enabled: boolean;
  endpoint: string | null;
  spansToday: number;
  rejectedToday: { invalid: number; projectCap: number; installCap: number };
  contentDroppedToday: number;
  attrsTooDeepToday: number;
  /** free-text strings stored with U+FFFD today (U+0000 or an unpaired surrogate) */
  sanitizedToday: number;
  waitingForRoot: { spans: number; costUsd: number };
  stewardScopeSeen: boolean;
  caps: { spansPerDay: number; spansPerDayFloor: number };
}

const today = (now: Date): string => now.toISOString().slice(0, 10);

export async function projectOtlp(pool: Pool, projectId: string, o: { config: OtlpConfig; publicUrl: string; now: Date }): Promise<ProjectOtlp> {
  const d = (await pool.query<Record<string, string | null>>(
    `SELECT coalesce(sum(spans) FILTER (WHERE day = $2::date), 0) AS spans,
            coalesce(sum(rejected) FILTER (WHERE day = $2::date), 0) AS rejected,
            coalesce(sum(rejected_project_cap) FILTER (WHERE day = $2::date), 0) AS pcap,
            coalesce(sum(rejected_install_cap) FILTER (WHERE day = $2::date), 0) AS icap,
            coalesce(sum(content_dropped) FILTER (WHERE day = $2::date), 0) AS dropped,
            coalesce(sum(attrs_too_deep) FILTER (WHERE day = $2::date), 0) AS deep,
            coalesce(sum(sanitized) FILTER (WHERE day = $2::date), 0) AS sanitized,
            coalesce(sum(steward_scope), 0) AS steward
       FROM otlp_daily WHERE project_id = $1 AND day > $2::date - 7`, [projectId, today(o.now)])).rows[0]!;
  // the partial index `spans_otlp_waiting` serves both counts
  const w = (await pool.query<{ spans: string; usd: string | null }>(
    `SELECT (SELECT count(*) FROM spans WHERE project_id = $1 AND run_id LIKE 'otlp:%') AS spans,
            (SELECT sum(cost_usd) FROM usage WHERE project_id = $1 AND run_id LIKE 'otlp:%') AS usd`, [projectId])).rows[0]!;
  return {
    enabled: o.config.enabled,
    endpoint: o.config.enabled ? `${o.publicUrl.replace(/\/+$/, '')}/otlp` : null,
    spansToday: num(d['spans']), rejectedToday: { invalid: num(d['rejected']), projectCap: num(d['pcap']), installCap: num(d['icap']) },
    contentDroppedToday: num(d['dropped']), attrsTooDeepToday: num(d['deep']), sanitizedToday: num(d['sanitized']),
    waitingForRoot: { spans: num(w.spans), costUsd: w.usd === null ? 0 : Number(w.usd) },
    stewardScopeSeen: num(d['steward']) > 0,
    caps: { spansPerDay: o.config.spansPerDay, spansPerDayFloor: o.config.spansPerDayFloor },
  };
}

export interface SystemOtlp {
  enabled: boolean;
  caps: { spansPerDay: number; spansPerDayTotal: number; spansPerDayFloor: number };
  installToday: number;
  projects: {
    projectId: string; spans: number; rejected: number; rejectedProjectCap: number; rejectedInstallCap: number;
    costFallbacks: number; attrsTooDeep: number; contentDropped: number; sanitized: number; waitingForRoot: number;
  }[];
  rootSweep: { lastRun: string | null; lastError: PurgeError | null; waiting: 'jobs_off' | null };
  /** the decode pool (decode-pool.ts), this instance since it started: workers, each one's memory limit, batches
   *  waiting now, refusals because the queue was full (503), bodies that ran a worker out of memory (413) */
  decode: { workers: number; limitMb: number; queued: number; queueFull: number; outOfMemory: number };
}

export async function systemOtlp(pool: Pool, o: { config: OtlpConfig; now: Date; jobs: boolean; sweeper: RootSweeper | null; decode?: DecodePoolStats | null }): Promise<SystemOtlp> {
  const rows = (await pool.query<Record<string, string>>(
    `WITH t AS (SELECT * FROM otlp_daily WHERE day = $1::date),
          w AS (SELECT project_id, count(*) AS n FROM spans WHERE run_id LIKE 'otlp:%' GROUP BY project_id)
     SELECT p.id, coalesce(t.spans, 0) AS spans, coalesce(t.rejected, 0) AS rejected, coalesce(t.rejected_project_cap, 0) AS pcap,
            coalesce(t.rejected_install_cap, 0) AS icap, coalesce(t.cost_fallbacks, 0) AS fallbacks, coalesce(t.attrs_too_deep, 0) AS deep,
            coalesce(t.content_dropped, 0) AS dropped, coalesce(t.sanitized, 0) AS sanitized, coalesce(w.n, 0) AS waiting
       FROM projects p LEFT JOIN t ON t.project_id = p.id LEFT JOIN w ON w.project_id = p.id
      WHERE p.deleting_at IS NULL AND (t.project_id IS NOT NULL OR w.project_id IS NOT NULL)
      ORDER BY coalesce(t.spans, 0) DESC, p.id LIMIT 100`, [today(o.now)])).rows;
  const total = num((await pool.query<{ n: string }>(`SELECT coalesce(sum(spans), 0) AS n FROM otlp_daily WHERE day = $1::date`, [today(o.now)])).rows[0]!.n);
  return {
    enabled: o.config.enabled,
    caps: { spansPerDay: o.config.spansPerDay, spansPerDayTotal: o.config.spansPerDayTotal, spansPerDayFloor: o.config.spansPerDayFloor },
    installToday: total,
    projects: rows.map((r) => ({
      projectId: r['id']!, spans: num(r['spans']!), rejected: num(r['rejected']!), rejectedProjectCap: num(r['pcap']!), rejectedInstallCap: num(r['icap']!),
      costFallbacks: num(r['fallbacks']!), attrsTooDeep: num(r['deep']!), contentDropped: num(r['dropped']!), sanitized: num(r['sanitized']!), waitingForRoot: num(r['waiting']!),
    })),
    rootSweep: { lastRun: o.sweeper?.lastRun() ?? null, lastError: o.sweeper?.lastError() ?? null, waiting: o.jobs ? null : 'jobs_off' },
    decode: o.decode ? { workers: o.decode.workers, limitMb: o.decode.limitMb, queued: o.decode.queued, queueFull: o.decode.queueFull, outOfMemory: o.decode.outOfMemory } : { workers: 0, limitMb: 0, queued: 0, queueFull: 0, outOfMemory: 0 },
  };
}
