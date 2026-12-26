/** Per-serve-key month-to-date spend (steward serve plan §6.5, §12d; stage S4): the sibling of `spend.ts` with the same
 *  rules. ONE statement computes the UTC calendar month from PostgreSQL's clock (`now()`, or a pinned instant for
 *  tests) and sums the key's `usage` rows by `received_at` from that month's start, split like the project block:
 *  `spent` = all of the key's spend (what its soft alert counts), `budgeted` = the stoppable part (what its hard limit
 *  counts, OQ6 c). Only `usage.serve_key_id` rows count, which the writer sets only for a serve key of the same
 *  project (D14). The partial index `usage_serve_key (project_id, serve_key_id, received_at) INCLUDE (cost_usd,
 *  budgeted)` answers both reads with an index-only scan (EXPLAIN test). Unpriced calls (cost NULL) count as 0 and
 *  are counted separately, as for the project.
 *
 *  The key's state comes from `stateOf` with the key's own limits; a 0 hard limit is `hard` at any spend (the owner's
 *  S4 decision 4). A key in `hard` carries `refusedUntil` = the period end (decision 3). */

import type { Pool, PoolClient } from 'pg';
import { stateOf, usd, type BudgetState, type Spend } from './spend.ts';

/** a serve key's budget block: the project block's fields plus `refusedUntil` while the key is at its hard limit */
export interface KeyBudgetBlock {
  state: BudgetState;
  spentUsd: number;
  allSpentUsd: number;
  softUsd: number | null;
  hardUsd: number | null;
  periodStart: string;
  periodEnd: string;
  /** the start of the next budget month (UTC) while `state` is `hard`: new runs with the key are refused until then */
  refusedUntil?: string;
}

const MONTH = `WITH b AS (SELECT date_trunc('month', coalesce($2::timestamptz, now()) AT TIME ZONE 'UTC') AS m)`;
const PERIOD_COLS = `to_char(b.m, 'YYYY-MM-DD') AS period, b.m AT TIME ZONE 'UTC' AS period_start, (b.m + interval '1 month') AT TIME ZONE 'UTC' AS period_end`;
const SUMS = `sum(u.cost_usd) AS spent, sum(u.cost_usd) FILTER (WHERE u.budgeted) AS budgeted, count(*) AS calls, count(*) FILTER (WHERE u.cost_usd IS NULL) AS unpriced`;
const OUT_COLS = `k.budget_soft_usd::text AS soft, k.budget_hard_usd::text AS hard, k.runs_per_minute AS rpm, k.concurrent_runs AS conc,
         coalesce(s.spent, 0)::text AS spent, coalesce(s.budgeted, 0)::text AS budgeted,
         coalesce(s.calls, 0)::int AS calls, coalesce(s.unpriced, 0)::int AS unpriced`;

/** `$1` = project id, `$2` = an optional pinned instant (NULL = `now()`), `$3` = the serve key id */
export const KEY_SPEND_SQL = `
  ${MONTH}
  SELECT ${PERIOD_COLS}, k.id AS key_id, ${OUT_COLS}
    FROM b
    JOIN project_keys k ON k.id = $3 AND k.project_id = $1 AND k.scope = 'serve'
    LEFT JOIN LATERAL (
      SELECT ${SUMS}
        FROM usage u
       WHERE u.project_id = $1 AND u.serve_key_id = k.id AND u.received_at >= b.m AT TIME ZONE 'UTC') s ON true`;

/** every serve key of the project (revoked included), one row each: `$1` = project id, `$2` = a pinned instant, `$3` =
 *  only these key ids (NULL = all). One
 *  index range per key (a project has a handful of serve keys): a single GROUP BY over the project's attributed rows
 *  plans as a bitmap heap scan once most rows are this month's (the EXPLAIN test caught it) */
export const KEYS_SPEND_SQL = `
  ${MONTH}
  SELECT ${PERIOD_COLS}, k.id AS key_id, ${OUT_COLS}
    FROM b
    JOIN project_keys k ON k.project_id = $1 AND k.scope = 'serve' AND ($3::text[] IS NULL OR k.id = ANY($3::text[]))
    LEFT JOIN LATERAL (
      SELECT ${SUMS}
        FROM usage u
       WHERE u.project_id = $1 AND u.serve_key_id = k.id AND u.received_at >= b.m AT TIME ZONE 'UTC') s ON true
   ORDER BY k.id`;

interface Row { period: string; period_start: Date; period_end: Date; key_id: string; soft: string | null; hard: string | null; rpm: number | null; conc: number | null; spent: string; budgeted: string; calls: number; unpriced: number }

/** the rate limits set on a serve key; an unset one is absent (serve applies its own default) */
export interface KeyLimits { runsPerMinute?: number; concurrentRuns?: number }

/** a key's month spend (the project `Spend` shape) plus the limits set on it, read in the same statement */
export type KeySpend = Spend & { limits: KeyLimits };

const spendOf = (r: Row): KeySpend => ({
  period: r.period, periodStart: r.period_start, periodEnd: r.period_end,
  spentText: r.spent, budgetedText: r.budgeted, softText: r.soft, hardText: r.hard, calls: r.calls, unpricedCalls: r.unpriced,
  limits: { ...(r.rpm === null ? {} : { runsPerMinute: r.rpm }), ...(r.conc === null ? {} : { concurrentRuns: r.conc }) },
});

/** null when the key is not a serve key of the project (or is gone) */
export async function readKeySpend(db: Pick<Pool | PoolClient, 'query'>, projectId: string, keyId: string, at: Date | null = null): Promise<KeySpend | null> {
  const r = await db.query<Row>(KEY_SPEND_SQL, [projectId, at, keyId]);
  const row = r.rows[0];
  return row ? spendOf(row) : null;
}

/** each serve key of the project → its month's spend (keys without spend read 0) */
export async function readKeysSpend(db: Pick<Pool | PoolClient, 'query'>, projectId: string, at: Date | null = null, only: readonly string[] | null = null): Promise<Map<string, KeySpend>> {
  const r = await db.query<Row>(KEYS_SPEND_SQL, [projectId, at, only]);
  return new Map(r.rows.map((row) => [row.key_id, spendOf(row)]));
}

/** the authorize answer's and the key answer's `keyBudget` (§6.5): the project block's split exactly */
export function keyBudgetBlock(s: Spend): KeyBudgetBlock {
  const state = stateOf(s);
  return {
    state,
    spentUsd: usd(s.budgetedText),
    allSpentUsd: usd(s.spentText),
    softUsd: s.softText === null ? null : usd(s.softText),
    hardUsd: s.hardText === null ? null : usd(s.hardText),
    periodStart: s.periodStart.toISOString(),
    periodEnd: s.periodEnd.toISOString(),
    ...(state === 'hard' ? { refusedUntil: s.periodEnd.toISOString() } : {}),
  };
}
