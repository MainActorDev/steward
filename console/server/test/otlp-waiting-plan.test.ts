/** Stage 9.4 (§21.11 gap 12): System's per-project "Cost waiting" sums the usage rows still under an `otlp:` placeholder.
 *  `usage` is kept forever (a 10× project-year is millions of rows), so the read must go through the partial index
 *  `usage_otlp_waiting` (0010), which holds only the waiting rows: an Index Only Scan, never a scan of `usage`. The
 *  project read's waiting cost (S1) uses the same index. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client } from 'pg';
import { WAITING_COST_SQL } from '../src/otlp/stats.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

interface PlanNode { 'Node Type': string; 'Index Name'?: string; 'Relation Name'?: string; Plans?: PlanNode[] }
const flat = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(flat)];

describeDb('the waiting-cost reads use usage_otlp_waiting', () => {
  let db: TestDb;
  let c: Client;
  beforeAll(async () => {
    db = await createTestDb();
    c = new Client({ connectionString: db.url });
    await c.connect();
    await c.query(`INSERT INTO projects (id, name) VALUES ('a', 'A'), ('b', 'B')`);
    // 100,000 usage rows, 60 of them waiting for a root
    await c.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT CASE WHEN g % 2 = 0 THEN 'a' ELSE 'b' END, 'u' || g, 't' || (g % 100), CASE WHEN g <= 30000 AND g % 1000 IN (0, 1) THEN 'otlp:t' || (g % 100) ELSE 'r' || (g % 500) END,
             'm', 1, 0, 0, 1, 0.01, true, now()
        FROM generate_series(1, 100000) g`);
    await c.query('VACUUM ANALYZE usage');
  }, 120_000);
  afterAll(async () => { await c.end(); await db.drop(); });

  it('System per project: an index-only scan of usage_otlp_waiting; the sums match a plain sum', async () => {
    const r = await c.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${WAITING_COST_SQL}`);
    const nodes = flat((r.rows[0]['QUERY PLAN'] as { Plan: PlanNode }[])[0]!.Plan);
    const onUsage = nodes.filter((n) => n['Relation Name'] === 'usage' || n['Index Name']?.startsWith('usage'));
    expect(onUsage.map((n) => `${n['Node Type']} ${n['Index Name'] ?? ''}`), JSON.stringify(nodes.map((n) => n['Node Type']))).toEqual(['Index Only Scan usage_otlp_waiting']);
    const got = (await c.query(`${WAITING_COST_SQL} ORDER BY 1`)).rows.map((x) => [x.project_id, Number(x.usd)]);
    const want = (await c.query(`SELECT project_id, sum(cost_usd) AS usd FROM usage WHERE left(run_id, 5) = 'otlp:' GROUP BY 1 ORDER BY 1`)).rows.map((x) => [x.project_id, Number(x.usd)]);
    expect(want.length).toBeGreaterThan(0);
    expect(got).toEqual(want);
  });

  it('one project (S1): the same index, no scan of usage', async () => {
    const r = await c.query(`EXPLAIN (FORMAT JSON) SELECT sum(cost_usd) FROM usage WHERE project_id = $1 AND run_id LIKE 'otlp:%'`, ['a']);
    const nodes = flat((r.rows[0]['QUERY PLAN'] as { Plan: PlanNode }[])[0]!.Plan);
    expect(nodes.filter((n) => n['Relation Name'] === 'usage' || n['Index Name']?.startsWith('usage')).map((n) => n['Index Name'])).toEqual(['usage_otlp_waiting']);
  });
});
