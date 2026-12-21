/** Key health (phase-3 plan P23), computed once for `/api/projects/:id/keys` and `/api/system`. `skew_ms` is signed
 *  and sticky (kept until a later flagged batch, `ingest/write.ts`), `exporter_stats.<instance>.dropped` a running
 *  maximum per exporter process. So: skew is flagged when |skew| > 5 min (both signs) AND it was seen in the last 24 h;
 *  `dropped` sums the instances seen in the last 30 days (older ones are dead processes); `sdkVersion` comes from the
 *  newest instance. */

import { SKEW_FLAG_MS } from '../ingest/write.ts';
import type { KeyHealth } from './schemas.ts';

export type { KeyHealth };

export const SKEW_FRESH_MS = 24 * 3_600_000;
export const INSTANCE_FRESH_MS = 30 * 24 * 3_600_000;

export interface KeyHealthRow {
  exporter_stats: unknown; rejected_total: unknown; skew_ms: number | null; skew_seen_at: Date | null;
  /** stage 4.2 (K23): this key's content items refused in the last 24 h, by code (`CONTENT_REFUSED_SQL`) */
  content_refused?: Record<string, number> | null;
  /** stage 5.2 (§8b, R13): the last `GET /v1/budget` by this key (written at most once a minute) */
  last_budget_check_at?: Date | null;
}

/** the content refusal codes counted in key health */
export const CONTENT_CODES = ['CONTENT_OFF', 'CONTENT_UNSUPPORTED', 'CONTENT_DELETED', 'REDACTION_FAILED', 'REDACTION_BUSY', 'REDACTION_BUDGET'] as const;

/** a select-list column for a `project_keys k` row: its content refusals of the 24 h before `now` (a parameter) */
export const contentRefusedSql = (now: string): string =>
  `(SELECT jsonb_object_agg(x.code, x.n) FROM (SELECT r.code, count(*)::int AS n FROM ingest_rejections r
     WHERE r.key_id = k.id AND r.code IN (${CONTENT_CODES.map((c) => `'${c}'`).join(', ')}) AND r.last_seen_at >= ${now}::timestamptz - interval '24 hours'
     GROUP BY r.code) x) AS content_refused`;

export function keyHealth(r: KeyHealthRow, now: Date): KeyHealth {
  const stats = (r.exporter_stats && typeof r.exporter_stats === 'object' ? r.exporter_stats : {}) as Record<string, { dropped?: unknown; at?: unknown; sdkVersion?: unknown }>;
  let dropped = 0;
  let newest: { at: number; sdkVersion: string | null } | null = null;
  for (const inst of Object.values(stats)) {
    const at = typeof inst?.at === 'string' ? Date.parse(inst.at) : NaN;
    if (Number.isNaN(at)) continue;
    if (now.getTime() - at <= INSTANCE_FRESH_MS) dropped += Number(inst.dropped ?? 0) || 0;
    if (!newest || at > newest.at) newest = { at, sdkVersion: typeof inst.sdkVersion === 'string' ? inst.sdkVersion : null };
  }
  const skewMs = r.skew_ms;
  const seen = r.skew_seen_at;
  const skewFlagged = skewMs !== null && Math.abs(skewMs) > SKEW_FLAG_MS && seen !== null && now.getTime() - seen.getTime() <= SKEW_FRESH_MS;
  return {
    dropped, rejected: Number(r.rejected_total ?? 0), skewMs, skewSeenAt: seen ? seen.toISOString() : null, skewFlagged, sdkVersion: newest?.sdkVersion ?? null,
    contentRefused24h: r.content_refused ?? {},
    lastBudgetCheckAt: r.last_budget_check_at ? r.last_budget_check_at.toISOString() : null,
  };
}
