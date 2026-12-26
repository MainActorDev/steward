/** The SDK-facing budget answer (phase-5 plan §6.3, D3, D15): the ack's `budget` block after the batch committed, and
 *  `GET /v1/budget` (project key, ingest scope) answering `{ budget: {...} }` in the same shape. The ack's query runs
 *  AFTER the ingest transaction commits, so the spend includes the batch just stored. A failed query never fails the
 *  ack (D15): the events are stored, so the answer is 200 without `budget`, counted in `budget_query_errors` and logged
 *  by error code only (a database error's detail can quote stored values). `GET /v1/budget` has no events to protect:
 *  a failed query there answers 503 `DB_UNAVAILABLE`, which the guard counts as a check error (fail open, C11). */

import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { HttpProblem } from '../http/problem.ts';
import { budgetBlock, readSpend, type BudgetBlock } from './spend.ts';
import { evaluateAlerts, evaluateKeyAlerts } from './alerts.ts';

export type ReadSpend = typeof readSpend;

/** in-memory counters for the System page (§8b "Budget query"): latency samples over 5 minutes and errors since start */
export class BudgetQueryMetrics {
  private readonly samples: { at: number; ms: number }[] = [];
  private readonly now: () => number;
  errors = 0;
  constructor(now: () => number = Date.now) { this.now = now; }
  record(ms: number, ok: boolean): void {
    if (!ok) { this.errors += 1; return; }
    const t = this.now();
    this.samples.push({ at: t, ms });
    while (this.samples.length > 0 && (this.samples[0]!.at < t - 5 * 60_000 || this.samples.length > 50_000)) this.samples.shift();
  }
  summary(): { p99Ms: number | null; samples: number; errors: number } {
    const from = this.now() - 5 * 60_000;
    const ms = this.samples.filter((s) => s.at >= from).map((s) => s.ms).sort((a, b) => a - b);
    const p99 = ms.length ? ms[Math.min(ms.length - 1, Math.ceil(0.99 * ms.length) - 1)]! : null;
    return { p99Ms: p99 === null ? null : Math.round(p99 * 10) / 10, samples: ms.length, errors: this.errors };
  }
}

export interface BudgetDeps {
  pool: Pool;
  metrics: BudgetQueryMetrics;
  /** test seam (D15: a forced failure) */
  readSpend?: ReadSpend;
  /** stage 5.2 §8: wakes the webhook sender after a new delivery row (no-op when it does not run here) */
  wake?: () => void;
}

/** the ack's block, or null when the query failed or the project is gone (D15) */
export async function ackBudget(deps: BudgetDeps, projectId: string, log: FastifyBaseLogger, serveKeys: readonly string[] = []): Promise<BudgetBlock | null> {
  const t0 = performance.now();
  try {
    const s = await (deps.readSpend ?? readSpend)(deps.pool, projectId);
    deps.metrics.record(performance.now() - t0, s !== null);
    if (!s) return null;
    // §8: the same spend row decides the alerts (one query, one clock); an alert failure never fails the ack
    try {
      const created = await evaluateAlerts(deps.pool, projectId, s);
      if (created.some((a) => a.deliveryId !== null)) deps.wake?.();
    } catch (err) {
      log.warn({ code: (err as { code?: unknown }).code ?? null }, 'budget alert evaluation failed');
    }
    // steward serve S4: the serve keys this batch spent through, against their own limits; never fails the ack either
    try {
      const created = await evaluateKeyAlerts(deps.pool, projectId, serveKeys);
      if (created.some((a) => a.deliveryId !== null)) deps.wake?.();
    } catch (err) {
      log.warn({ code: (err as { code?: unknown }).code ?? null }, 'serve key alert evaluation failed');
    }
    return budgetBlock(s);
  } catch (err) {
    deps.metrics.record(performance.now() - t0, false);
    log.warn({ code: (err as { code?: unknown }).code ?? null }, 'budget query failed; ack sent without budget');
    return null;
  }
}

/** the `GET /v1/budget` block of a project, or `503 DB_UNAVAILABLE` (counted, logged by code and the caller key id
 *  only). Stage 9.3: `POST /v1/serve/authorize` answers its `budget` from this same function (phase-9 §6.4). */
export async function readBudgetBlock(deps: BudgetDeps, projectId: string, log: FastifyBaseLogger, keyId: string): Promise<BudgetBlock> {
  let s;
  try {
    s = await (deps.readSpend ?? readSpend)(deps.pool, projectId);
  } catch (err) {
    deps.metrics.record(0, false);
    log.warn({ code: (err as { code?: unknown }).code ?? null, keyId }, 'budget query failed');
    throw new HttpProblem(503, 'DB_UNAVAILABLE', 'the budget could not be read; retry', { 'retry-after': '1' });
  }
  if (!s) throw new HttpProblem(503, 'DB_UNAVAILABLE', 'the budget could not be read; retry', { 'retry-after': '1' });
  return budgetBlock(s);
}

export function budgetV1Route(v1: FastifyInstance, deps: BudgetDeps): void {
  v1.get('/budget', async (req): Promise<{ budget: BudgetBlock }> => {
    const key = req.ingestKey!;
    const budget = await readBudgetBlock(deps, key.projectId, req.log, key.id);
    // §8b key health (R13): which keys run the budget guard; at most one write per key per minute, never fails the check
    await deps.pool.query(`UPDATE project_keys SET last_budget_check_at = now() WHERE id = $1 AND (last_budget_check_at IS NULL OR last_budget_check_at < now() - interval '1 minute')`, [key.id])
      .catch((err: unknown) => req.log.warn({ code: (err as { code?: unknown }).code ?? null, keyId: key.id }, 'last budget check not recorded'));
    return { budget };
  });
}
