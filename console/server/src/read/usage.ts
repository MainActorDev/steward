/** Usage (phase-3 plan §9.5): N whole UTC days ending today (today included) by the app's time `ts` (what every screen
 *  shows), one scan grouped by day × model × provider × agent over `usage_ts` (migration 0004), folded in TypeScript;
 *  one more scan for the N days before. Money is null when nothing in a group is priced (never 0, P7). */

import type { Pool, PoolClient } from 'pg';
import type { UsageByCallerResponse, UsageResponse, UsageSums } from './schemas.ts';
import { money, num } from './sql.ts';
import { addMoney } from './subtree.ts';

type Db = Pool | PoolClient;

export const USAGE_RANGES = { '7d': 7, '30d': 30, '90d': 90 } as const;
export type UsageRange = keyof typeof USAGE_RANGES;
const DAY = 86_400_000;

const zero = (): UsageSums => ({ calls: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, tokens: 0, costUsd: null, unpricedCalls: 0, unpricedTokens: 0 });
const add = (a: UsageSums, b: UsageSums): UsageSums => ({
  calls: a.calls + b.calls, inputTokens: a.inputTokens + b.inputTokens, cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens, outputTokens: a.outputTokens + b.outputTokens, tokens: a.tokens + b.tokens,
  costUsd: addMoney(a.costUsd, b.costUsd), unpricedCalls: a.unpricedCalls + b.unpricedCalls, unpricedTokens: a.unpricedTokens + b.unpricedTokens,
});

/** the page's range: N whole UTC days ending today (today included) */
function rangeOf(range: UsageRange, now: Date): { n: number; from: Date; to: Date } {
  const n = USAGE_RANGES[range];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return { n, from: new Date(today - (n - 1) * DAY), to: new Date(today + DAY) };
}

/** steward serve S4 ("By caller", §22.5, owner decision 1): the page's range by app time; spend from `usage` grouped by
 *  `serve_key_id` (the same rows as `readUsage`, so the rows' cost adds up to its total), runs from top-level and
 *  nested run spans started in the range grouped the same way. One row per serve key with either (revoked flagged),
 *  by cost then runs, then the no-caller row (`serveKey: null`) when it has either. */
export async function readUsageByCaller(db: Db, projectId: string, range: UsageRange, now: Date): Promise<UsageByCallerResponse> {
  const { from, to } = rangeOf(range, now);
  const r = await db.query<{ key_id: string | null; label: string | null; revoked: boolean | null; runs: string; calls: string; tokens: string | null; cost_usd: string | null; unpriced_calls: string }>(
    `WITH u AS (
       SELECT serve_key_id AS key_id, count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens,
              sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls
         FROM usage WHERE project_id = $1 AND ts >= $2 AND ts < $3 GROUP BY 1),
     r AS (
       SELECT serve_key_id AS key_id, count(*) AS runs
         FROM spans WHERE project_id = $1 AND kind = 'run' AND started_at >= $2 AND started_at < $3 GROUP BY 1)
     SELECT coalesce(u.key_id, r.key_id) AS key_id, k.label, k.revoked_at IS NOT NULL AS revoked,
            coalesce(r.runs, 0) AS runs, coalesce(u.calls, 0) AS calls, u.tokens, u.cost_usd, coalesce(u.unpriced_calls, 0) AS unpriced_calls
       FROM u FULL JOIN r ON coalesce(u.key_id, '') = coalesce(r.key_id, '')
       LEFT JOIN project_keys k ON k.id = coalesce(u.key_id, r.key_id) AND k.project_id = $1`, [projectId, from, to]);
  const rows = r.rows.map((x) => ({
    serveKey: x.key_id === null ? null : { id: x.key_id, label: x.label ?? x.key_id, revoked: x.revoked === true },
    runs: num(x.runs), calls: num(x.calls), tokens: num(x.tokens), costUsd: money(x.cost_usd), unpricedCalls: num(x.unpriced_calls),
  }));
  const keyed = rows.filter((x) => x.serveKey !== null)
    .sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0) || b.runs - a.runs || (a.serveKey!.id < b.serveKey!.id ? -1 : 1));
  return { range, from: from.toISOString(), to: to.toISOString(), byServeKey: [...keyed, ...rows.filter((x) => x.serveKey === null)] };
}

export async function readUsage(db: Db, projectId: string, range: UsageRange, now: Date): Promise<UsageResponse> {
  const { n, from, to } = rangeOf(range, now);
  const prevFrom = new Date(from.getTime() - n * DAY);
  const r = await db.query<{ day: string; model: string; provider: string | null; agent_id: string | null; calls: string; input_tokens: string; cache_read_tokens: string;
    cache_write_tokens: string; output_tokens: string; cost_usd: string | null; unpriced_calls: string; unpriced_tokens: string | null }>(
    `SELECT to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, model, provider, agent_id,
            count(*) AS calls, sum(input_tokens) AS input_tokens, sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens,
            sum(output_tokens) AS output_tokens, sum(cost_usd) AS cost_usd, count(*) FILTER (WHERE NOT priced) AS unpriced_calls,
            sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) FILTER (WHERE NOT priced) AS unpriced_tokens
       FROM usage WHERE project_id = $1 AND ts >= $2 AND ts < $3 GROUP BY 1, 2, 3, 4`, [projectId, from, to]);
  const prev = await db.query<{ calls: string; tokens: string | null; cost_usd: string | null; unpriced_calls: string }>(
    `SELECT count(*) AS calls, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost_usd,
            count(*) FILTER (WHERE NOT priced) AS unpriced_calls FROM usage WHERE project_id = $1 AND ts >= $2 AND ts < $3`, [projectId, prevFrom, from]);

  let totals = zero();
  const days = new Map<string, Map<string, UsageSums>>();
  for (let i = 0; i < n; i++) days.set(new Date(from.getTime() + i * DAY).toISOString().slice(0, 10), new Map());
  const byModel = new Map<string, UsageSums & { model: string; provider: string | null }>();
  const byAgent = new Map<string, UsageSums & { agentId: string | null }>();
  for (const x of r.rows) {
    const input = num(x.input_tokens); const cr = num(x.cache_read_tokens); const cw = num(x.cache_write_tokens); const out = num(x.output_tokens);
    const s: UsageSums = { calls: num(x.calls), inputTokens: input, cacheReadTokens: cr, cacheWriteTokens: cw, outputTokens: out, tokens: input + cr + cw + out,
      costUsd: money(x.cost_usd), unpricedCalls: num(x.unpriced_calls), unpricedTokens: num(x.unpriced_tokens) };
    totals = add(totals, s);
    const d = days.get(x.day);
    if (d) d.set(x.model, add(d.get(x.model) ?? zero(), s));
    const mk = JSON.stringify([x.model, x.provider]);
    const m = byModel.get(mk);
    byModel.set(mk, { ...add(m ?? zero(), s), model: x.model, provider: x.provider });
    const ak = x.agent_id ?? '';
    const a = byAgent.get(ak);
    byAgent.set(ak, { ...add(a ?? zero(), s), agentId: x.agent_id });
  }
  const byCost = <T extends UsageSums>(a: T, b: T): number => (b.costUsd ?? 0) - (a.costUsd ?? 0) || b.tokens - a.tokens;
  const p = prev.rows[0]!;
  return {
    range, from: from.toISOString(), to: to.toISOString(), totals,
    previous: { calls: num(p.calls), tokens: num(p.tokens), costUsd: money(p.cost_usd), unpricedCalls: num(p.unpriced_calls) },
    days: [...days].map(([day, models]) => ({
      day,
      byModel: [...models].map(([model, s]) => ({ model, calls: s.calls, tokens: s.tokens, costUsd: s.costUsd, unpricedCalls: s.unpricedCalls })).sort((a, b) => (a.model < b.model ? -1 : 1)),
    })),
    byModel: [...byModel.values()].sort(byCost),
    byAgent: [...byAgent.values()].sort(byCost),
  };
}
