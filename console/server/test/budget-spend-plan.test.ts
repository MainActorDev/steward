/** The month-to-date spend read stays an index-only scan (stage 9.3 finding, a 9.2 regression): `SPEND_SQL` feeds
 *  every `/v1/events` ack's budget, `GET /v1/budget` and `POST /v1/serve/authorize`. Phase 5 built
 *  `usage_received_cost (project_id, received_at) INCLUDE (cost_usd, priced)` so it reads no heap; 9.2's budget split
 *  (OQ6 c) added `sum(cost_usd) FILTER (WHERE budgeted)`, and the index no longer covered the query: on the 9.3 bench
 *  (93,000 rows this month in one project) the plan fell to a bitmap heap scan on `usage_session`, 21 ms against the
 *  index-only scan's 8 ms. 0010 now includes `budgeted` in that index. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client } from 'pg';
import { SPEND_SQL } from '../src/budget/spend.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

interface PlanNode { 'Node Type': string; 'Index Name'?: string; 'Relation Name'?: string; 'Heap Fetches'?: number; Plans?: PlanNode[] }
const flat = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(flat)];

describeDb('SPEND_SQL reads usage through the covering index (no heap)', () => {
  let db: TestDb;
  let c: Client;
  beforeAll(async () => {
    db = await createTestDb();
    c = new Client({ connectionString: db.url });
    await c.connect();
    await c.query(`INSERT INTO projects (id, name, budget_soft_usd, budget_hard_usd) VALUES ('big', 'Big', 100, 200), ('other', 'Other', NULL, NULL)`);
    // a month of one busy project (10 % OTLP spend) and older rows, plus another project
    await c.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, session_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted)
      SELECT CASE WHEN g % 5 = 0 THEN 'other' ELSE 'big' END, 'u' || g, 't', 'r' || (g % 500), 's' || (g % 50), 'm', 1, 0, 0, 1,
             CASE WHEN g % 20 <> 0 THEN 0.01 END, g % 20 <> 0, now(),
             CASE WHEN g % 3 = 0 THEN now() - interval '62 days' ELSE least(now(), (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + (g % 1000) * interval '1 minute') END,
             g % 10 <> 0
        FROM generate_series(1, 60000) g`);
    await c.query('VACUUM ANALYZE usage');
  }, 120_000);
  afterAll(async () => { await c.end(); await db.drop(); });

  it('an Index Only Scan on usage_received_cost with 0 heap fetches, and the sums are right', async () => {
    const r = await c.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${SPEND_SQL}`, ['big', null]);
    const nodes = flat((r.rows[0]['QUERY PLAN'] as { Plan: PlanNode }[])[0]!.Plan);
    const onUsage = nodes.filter((n) => n['Relation Name'] === 'usage' || n['Index Name']?.startsWith('usage'));
    expect(onUsage.map((n) => `${n['Node Type']} ${n['Index Name'] ?? ''}`), JSON.stringify(nodes.map((n) => n['Node Type']))).toEqual(['Index Only Scan usage_received_cost']);
    expect(onUsage[0]!['Heap Fetches']).toBe(0);
    const s = (await c.query(SPEND_SQL, ['big', null])).rows[0];
    const want = (await c.query(`SELECT sum(cost_usd)::text AS spent, (sum(cost_usd) FILTER (WHERE budgeted))::text AS budgeted FROM usage
      WHERE project_id = 'big' AND received_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`)).rows[0];
    expect([s.spent, s.budgeted]).toEqual([want.spent, want.budgeted]);
  });
});
