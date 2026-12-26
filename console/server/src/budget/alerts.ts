/** Alert evaluation (phase-5 plan §8, R15, OQ1): after the ingest transaction commits, the ack's ONE spend query (its
 *  period comes from the same statement and clock) is checked against each set limit; spend ≥ limit inserts
 *  `budget_alerts … ON CONFLICT DO NOTHING RETURNING`, so exactly one alert wins per threshold per period across
 *  concurrent ingests, restarts and limit edits. A returned row with an enabled webhook inserts one `pending` delivery
 *  (one row per message, R5) due now; the caller then wakes the sender. Never waits for a send. */

import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { readKeysSpend } from './key-spend.ts';
import { gte, usd, type Spend } from './spend.ts';

export interface CreatedAlert { threshold: 'soft' | 'hard'; deliveryId: string | null }

export function alertBody(projectId: string, threshold: 'soft' | 'hard', s: Spend, limitText: string, at: Date): Record<string, unknown> {
  return {
    type: 'budget.threshold_crossed', timestamp: at.toISOString(),
    data: { projectId, threshold, period: s.period.slice(0, 7), spentUsd: usd(spentFor(threshold, s)), limitUsd: usd(limitText), unpricedCalls: s.unpricedCalls },
  };
}

/** OQ6 (c): the soft alert counts all spend, the hard one only budgeted (stoppable) spend */
export const spentFor = (threshold: 'soft' | 'hard', s: Pick<Spend, 'spentText' | 'budgetedText'>): string => (threshold === 'hard' ? s.budgetedText : s.spentText);

export async function evaluateAlerts(pool: Pool, projectId: string, s: Spend, now: Date = new Date()): Promise<CreatedAlert[]> {
  const out: CreatedAlert[] = [];
  for (const [threshold, limit] of [['soft', s.softText], ['hard', s.hardText]] as const) {
    if (limit === null || !gte(spentFor(threshold, s), limit)) continue;
    const id = randomUUID();
    const body = alertBody(projectId, threshold, s, limit, now);
    // one statement: the alert row, and the delivery only when the alert row is new and the webhook is enabled
    const r = await pool.query(
      `WITH a AS (
         INSERT INTO budget_alerts (project_id, period, threshold, limit_usd, spent_usd) VALUES ($1, $2::date, $3, $4::numeric, $5::numeric)
         ON CONFLICT DO NOTHING RETURNING project_id, period, threshold),
       d AS (
         INSERT INTO webhook_deliveries (id, project_id, alert_period, threshold, status, next_attempt_at, body, url_host)
         SELECT $6, a.project_id, a.period, a.threshold, 'pending', now(), $7::jsonb, w.url_host
           FROM a JOIN project_webhooks w ON w.project_id = a.project_id AND w.enabled AND 'budget' = ANY(w.events)
         RETURNING id)
       SELECT (SELECT count(*)::int FROM a) AS alerts, (SELECT id FROM d) AS delivery`,
      [projectId, s.period, threshold, limit, spentFor(threshold, s), id, JSON.stringify(body)]);
    const row = r.rows[0] as { alerts: number; delivery: string | null };
    if (row.alerts > 0) out.push({ threshold, deliveryId: row.delivery });
  }
  return out;
}

export interface CreatedKeyAlert extends CreatedAlert { keyId: string }

/** a serve key's alert body: the project's message with `serveKeyId` (steward serve S4) */
export function keyAlertBody(projectId: string, keyId: string, threshold: 'soft' | 'hard', s: Spend, limitText: string, at: Date): Record<string, unknown> {
  const b = alertBody(projectId, threshold, s, limitText, at);
  const { projectId: p, ...rest } = b['data'] as Record<string, unknown>;
  return { ...b, data: { projectId: p, serveKeyId: keyId, ...rest } };
}

/** steward serve S4 (owner, 2026-12-26): the serve keys a batch attributed spend to, each against its own limits with
 *  its month spend (one statement for all of them, the project's split); one `serve_key_alerts` row per key per
 *  threshold per month wins (`ON CONFLICT DO NOTHING`), with one delivery (`serve_key_id` set) when the project's budget
 *  webhook is enabled. Keys without a limit cost no alert statement. */
export async function evaluateKeyAlerts(pool: Pool, projectId: string, keyIds: readonly string[], now: Date = new Date()): Promise<CreatedKeyAlert[]> {
  if (keyIds.length === 0) return [];
  const spend = await readKeysSpend(pool, projectId, null, keyIds);
  const out: CreatedKeyAlert[] = [];
  for (const [keyId, s] of spend) {
    for (const [threshold, limit] of [['soft', s.softText], ['hard', s.hardText]] as const) {
      if (limit === null || !gte(spentFor(threshold, s), limit)) continue;
      const id = randomUUID();
      const r = await pool.query(
        `WITH a AS (
           INSERT INTO serve_key_alerts (project_id, key_id, period, threshold, limit_usd, spent_usd) VALUES ($1, $2, $3::date, $4, $5::numeric, $6::numeric)
           ON CONFLICT DO NOTHING RETURNING project_id, key_id, period, threshold),
         d AS (
           INSERT INTO webhook_deliveries (id, project_id, alert_period, threshold, status, next_attempt_at, body, url_host, serve_key_id)
           SELECT $7, a.project_id, a.period, a.threshold, 'pending', now(), $8::jsonb, w.url_host, a.key_id
             FROM a JOIN project_webhooks w ON w.project_id = a.project_id AND w.enabled AND 'budget' = ANY(w.events)
           RETURNING id)
         SELECT (SELECT count(*)::int FROM a) AS alerts, (SELECT id FROM d) AS delivery`,
        [projectId, keyId, s.period, threshold, limit, spentFor(threshold, s), id, JSON.stringify(keyAlertBody(projectId, keyId, threshold, s, limit, now))]);
      const row = r.rows[0] as { alerts: number; delivery: string | null };
      if (row.alerts > 0) out.push({ keyId, threshold, deliveryId: row.delivery });
    }
  }
  return out;
}
