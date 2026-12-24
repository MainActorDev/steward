/** OTLP daily counters and admission (phase-9 plan §5.1 D11 with the r4 R1 floor; stage 9.2). One `otlp_daily` row
 *  per project per UTC day. The writer calls `admitBatch` inside the batch transaction, AFTER it took the project's
 *  `otlp:` advisory lock (D17), so two batches of one project never admit against the same stale count. The
 *  install-wide total reads the other projects' rows without a global lock, so it can overshoot by the batches in
 *  flight (r4-b: 176–688 spans), as the plan states.
 *
 *  accepted = min(batch, perProjectLeft, max(installLeft, floorLeft)); a cap of 0 is off. Refusals are attributed to
 *  the project's own cap first (what the project could never have had today), the rest to the install cap. */

import type { PoolClient } from 'pg';
import type { OtlpConfig } from '../config.ts';

export interface Admission {
  accepted: number;
  rejectedProjectCap: number;
  rejectedInstallCap: number;
}

type Caps = Pick<OtlpConfig, 'spansPerDay' | 'spansPerDayTotal' | 'spansPerDayFloor'>;

/** the pure admission rule (no DB): `projectUsed` and `installUsed` are today's admitted spans so far */
export function admit(batch: number, projectUsed: number, installUsed: number, caps: Caps): Admission {
  const perProjectLeft = caps.spansPerDay === 0 ? Infinity : Math.max(0, caps.spansPerDay - projectUsed);
  const installLeft = caps.spansPerDayTotal === 0 ? Infinity : Math.max(0, caps.spansPerDayTotal - installUsed);
  const floorLeft = Math.max(0, caps.spansPerDayFloor - projectUsed);
  const byProject = Math.min(batch, perProjectLeft);
  const accepted = Math.min(byProject, Math.max(installLeft, floorLeft));
  return { accepted, rejectedProjectCap: batch - byProject, rejectedInstallCap: byProject - accepted };
}

export interface DailyCounts {
  spans?: number;
  /** spans refused one by one: invalid ids, times or text, or past 10,000 in one request */
  rejectedInvalid?: number;
  /** spans refused one by one: the resource names another project (PROJECT_MISMATCH) */
  rejectedMismatch?: number;
  rejectedProjectCap?: number;
  rejectedInstallCap?: number;
  contentDropped?: number;
  costFallbacks?: number;
  attrsTooDeep?: number;
  stewardScope?: number;
  /** free-text strings stored with U+FFFD (the D17 poison rule) */
  sanitized?: number;
}

/** today's (UTC) admitted spans of this project and of the whole install; `c` holds the project's `otlp:` lock */
export async function usedToday(c: PoolClient, projectId: string): Promise<{ project: number; install: number }> {
  const r = await c.query<{ project: string; install: string }>(
    `SELECT coalesce(sum(spans) FILTER (WHERE project_id = $1), 0)::text AS project, coalesce(sum(spans), 0)::text AS install
       FROM otlp_daily WHERE day = (now() AT TIME ZONE 'UTC')::date`,
    [projectId],
  );
  return { project: Number(r.rows[0]!.project), install: Number(r.rows[0]!.install) };
}

/** admission for one batch of `batch` spans, under the project's `otlp:` lock (the caller took it) */
export async function admitBatch(c: PoolClient, projectId: string, batch: number, caps: Caps): Promise<Admission> {
  const used = await usedToday(c, projectId);
  return admit(batch, used.project, used.install, caps);
}

/** add this batch's counts to today's row (one upsert; zero counts are written as 0) */
export async function addDaily(c: PoolClient, projectId: string, n: DailyCounts): Promise<void> {
  await c.query(
    `INSERT INTO otlp_daily AS d (project_id, day, spans, rejected_invalid, rejected_mismatch, rejected_project_cap, rejected_install_cap, content_dropped, cost_fallbacks, attrs_too_deep, steward_scope, sanitized)
     VALUES ($1, (now() AT TIME ZONE 'UTC')::date, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (project_id, day) DO UPDATE SET
       spans = d.spans + excluded.spans, rejected_invalid = d.rejected_invalid + excluded.rejected_invalid,
       rejected_mismatch = d.rejected_mismatch + excluded.rejected_mismatch,
       rejected_project_cap = d.rejected_project_cap + excluded.rejected_project_cap,
       rejected_install_cap = d.rejected_install_cap + excluded.rejected_install_cap,
       content_dropped = d.content_dropped + excluded.content_dropped, cost_fallbacks = d.cost_fallbacks + excluded.cost_fallbacks,
       attrs_too_deep = d.attrs_too_deep + excluded.attrs_too_deep, steward_scope = d.steward_scope + excluded.steward_scope,
       sanitized = d.sanitized + excluded.sanitized`,
    [projectId, n.spans ?? 0, n.rejectedInvalid ?? 0, n.rejectedMismatch ?? 0, n.rejectedProjectCap ?? 0, n.rejectedInstallCap ?? 0, n.contentDropped ?? 0, n.costFallbacks ?? 0, n.attrsTooDeep ?? 0, n.stewardScope ?? 0, n.sanitized ?? 0],
  );
}
