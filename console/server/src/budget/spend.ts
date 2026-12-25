/** Month-to-date spend (phase-5 plan D3, D4, D13, D17, R15, §6.3): ONE statement computes the UTC calendar month from
 *  PostgreSQL's clock (`now()`, or a pinned instant for tests) and sums `usage.cost_usd` by `received_at` from that
 *  month's start, so the period and the spend boundary never come from JavaScript and never depend on the session time
 *  zone (p4, p11). Unpriced calls count as 0 (D13) and are counted separately. The covering index
 *  `usage_received_cost` (0006) answers it with an index-only scan.
 *
 *  node-pg returns `numeric` as a string: every USD value goes through `usd()` (6-decimal rounding, §6.3). */

import type { Pool, PoolClient } from 'pg';

export type BudgetState = 'none' | 'ok' | 'soft' | 'hard';

/** the ack's and `GET /v1/budget`'s block (§6.3) */
export interface BudgetBlock {
  state: BudgetState;
  spentUsd: number;
  softUsd: number | null;
  hardUsd: number | null;
  periodStart: string;
  periodEnd: string;
  /** phase 9 (OQ6 c): all of the project's spend (Steward + OpenTelemetry apps); `spentUsd` is the budgeted
   *  (stoppable) part. Optional for older readers; the SDK reads it only when it is a finite number ≥ 0 */
  allSpentUsd?: number;
}

export interface Spend {
  /** `YYYY-MM-01`, the `budget_alerts.period` value */
  period: string;
  periodStart: Date;
  periodEnd: Date;
  /** exact numeric text, as PostgreSQL summed it */
  spentText: string;
  /** phase 9 (OQ6 c): the spend of `usage.budgeted` rows — what the hard stop can stop (Steward apps) */
  budgetedText: string;
  softText: string | null;
  hardText: string | null;
  calls: number;
  unpricedCalls: number;
}

/** `$1` = project id, `$2` = an optional pinned instant (NULL = `now()`) */
export const SPEND_SQL = `
  WITH b AS (SELECT date_trunc('month', coalesce($2::timestamptz, now()) AT TIME ZONE 'UTC') AS m)
  SELECT to_char(b.m, 'YYYY-MM-DD') AS period,
         b.m AT TIME ZONE 'UTC' AS period_start,
         (b.m + interval '1 month') AT TIME ZONE 'UTC' AS period_end,
         p.budget_soft_usd::text AS soft, p.budget_hard_usd::text AS hard,
         coalesce(s.spent, 0)::text AS spent, coalesce(s.budgeted, 0)::text AS budgeted,
         coalesce(s.calls, 0)::int AS calls, coalesce(s.unpriced, 0)::int AS unpriced
    FROM b
    JOIN projects p ON p.id = $1
    LEFT JOIN LATERAL (
      SELECT sum(u.cost_usd) AS spent, sum(u.cost_usd) FILTER (WHERE u.budgeted) AS budgeted, count(*) AS calls, count(*) FILTER (WHERE NOT u.priced) AS unpriced
        FROM usage u
       WHERE u.project_id = p.id AND u.received_at >= b.m AT TIME ZONE 'UTC') s ON true`;

/** The largest USD amount the API sends: 999,999,999.999999, the most a JSON number (an IEEE 754 double) carries exactly
 *  at the API's 6 decimals: 15 significant digits, the double's guaranteed decimal precision (`DBL_DIG`). A larger sum (an app may report any finite cost, so two `Number.MAX_VALUE` costs make a 309-digit
 *  `numeric`) is sent as `USD_MAX`, never as `Infinity`, which JSON writes as `null`: a `null` spend made the SDK's
 *  budget guard drop the block and allow every call. Budget states compare the exact `numeric` text (`gte`), not this. */
export const USD_MAX = 999_999_999.999999;
const MICROS_MAX = 999_999_999_999_999n;

/** a `numeric` text (or JS number) → a JSON number rounded half away from zero to 6 decimals, at most `USD_MAX` */
export function usd(v: string | number): number {
  if (typeof v === 'number' && Math.abs(v) >= 1e21) return v < 0 ? -USD_MAX : USD_MAX; // toFixed() turns exponential
  const s = typeof v === 'number' ? v.toFixed(12) : v.trim();
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) throw new Error('not a decimal number');
  const [, sign, int, frac = ''] = m;
  const f = (frac + '0000000').slice(0, 7);
  let micros = BigInt(int!) * 1_000_000n + BigInt(f.slice(0, 6));
  if (Number(f[6]) >= 5) micros += 1n;
  if (micros > MICROS_MAX) micros = MICROS_MAX;
  const n = Number(micros) / 1_000_000;
  return sign === '-' && micros !== 0n ? -n : n;
}

/** compare two non-negative `numeric` texts exactly (no float error at the limit: `spent >= limit`) */
export function gte(a: string, b: string): boolean {
  const norm = (s: string): [bigint, string] => {
    const [i = '0', f = ''] = s.trim().split('.');
    return [BigInt(i), f.replace(/0+$/, '')];
  };
  const [ai, af] = norm(a);
  const [bi, bf] = norm(b);
  if (ai !== bi) return ai > bi;
  const w = Math.max(af.length, bf.length);
  return BigInt(af.padEnd(w, '0') || '0') >= BigInt(bf.padEnd(w, '0') || '0');
}

/** OQ6 (c), the cloud-budget split: the hard stop counts only budgeted (stoppable) spend, the soft alert counts all
 *  spend. Without `budgetedText` (a caller that has only one number) all spend is budgeted, the released rule. */
export function stateOf(s: Pick<Spend, 'spentText' | 'softText' | 'hardText'> & { budgetedText?: string }): BudgetState {
  if (s.softText === null && s.hardText === null) return 'none';
  if (s.hardText !== null && gte(s.budgetedText ?? s.spentText, s.hardText)) return 'hard';
  if (s.softText !== null && gte(s.spentText, s.softText)) return 'soft';
  return 'ok';
}

/** null when the project does not exist (deleted between the key check and the query) */
export async function readSpend(db: Pool | PoolClient, projectId: string, at: Date | null = null): Promise<Spend | null> {
  const r = await db.query(SPEND_SQL, [projectId, at]);
  const row = r.rows[0] as { period: string; period_start: Date; period_end: Date; soft: string | null; hard: string | null; spent: string; budgeted: string; calls: number; unpriced: number } | undefined;
  if (!row) return null;
  return {
    period: row.period, periodStart: row.period_start, periodEnd: row.period_end,
    spentText: row.spent, budgetedText: row.budgeted, softText: row.soft, hardText: row.hard, calls: row.calls, unpricedCalls: row.unpriced,
  };
}

export function budgetBlock(s: Spend): BudgetBlock {
  return {
    state: stateOf(s),
    spentUsd: usd(s.budgetedText),
    softUsd: s.softText === null ? null : usd(s.softText),
    hardUsd: s.hardText === null ? null : usd(s.hardText),
    periodStart: s.periodStart.toISOString(),
    periodEnd: s.periodEnd.toISOString(),
    allSpentUsd: usd(s.spentText),
  };
}
