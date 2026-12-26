/** Per-serve-key month-to-date spend (steward serve plan §6.5, §12d; stage S4). Hand sums of a key's budgeted and
 *  all rows this month match `spentUsd` / `allSpentUsd`; other keys, unattributed rows, other projects and last
 *  month's rows never count; every serve key of the project gets a row (revoked included, ingest and evals keys
 *  never); the state follows the key's own limits (a 0 hard limit is `hard` at no spend, and `refusedUntil` is the
 *  period end); both reads are index-only scans on `usage_serve_key` (`budgeted` in its INCLUDE, r3 M3). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client } from 'pg';
import { keyBudgetBlock, KEY_SPEND_SQL, KEYS_SPEND_SQL, readKeySpend, readKeysSpend } from '../src/budget/key-spend.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

interface PlanNode { 'Node Type': string; 'Index Name'?: string; 'Relation Name'?: string; 'Heap Fetches'?: number; Plans?: PlanNode[] }
const flat = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(flat)];

const A = 'a000000000000001'; // serve, limits 15 / 20
const B = 'a000000000000002'; // serve, revoked, no limits
const Z = 'a000000000000003'; // serve, hard limit 0
const I = 'a000000000000004'; // ingest
const O = 'a000000000000005'; // another project's serve key
const AT = new Date('2027-03-15T12:00:00Z'); // the pinned "now": March 2027

describeDb('per-serve-key spend', () => {
  let db: TestDb;
  let c: Client;
  beforeAll(async () => {
    db = await createTestDb();
    c = new Client({ connectionString: db.url });
    await c.connect();
    await c.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B')`);
    await c.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, revoked_at, budget_soft_usd, budget_hard_usd) VALUES
      ($1, 'pa', '\\x01', 'web', 'serve', 'Ana', NULL, 15, 20), ($2, 'pa', '\\x02', 'old', 'serve', 'Ana', now(), NULL, NULL),
      ($3, 'pa', '\\x03', 'paused', 'serve', 'Ana', NULL, NULL, 0), ($4, 'pa', '\\x04', 'app', 'ingest', 'Ana', NULL, NULL, NULL),
      ($5, 'pb', '\\x05', 'web', 'serve', 'Ana', NULL, NULL, NULL)`, [A, B, Z, I, O]);
    const row = (p: string, id: string, key: string | null, cost: string | null, budgeted: boolean, received: string) =>
      c.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted, serve_key_id)
        VALUES ($1, $2, 't', 'r', 'm', 1, 0, 0, 1, $3::numeric, $3::numeric IS NOT NULL, $5::timestamptz, $5::timestamptz, $4, $6)`, [p, id, cost, budgeted, received, key]);
    // key A this month: 3 budgeted (1.25 + 2.5 + 0.000001), 1 not budgeted (4), 1 unpriced; last month 100; B 0.5
    await row('pa', 'u01', A, '1.25', true, '2027-03-01T00:00:00Z'); // the period's first instant counts
    await row('pa', 'u02', A, '2.5', true, '2027-03-15T11:00:00Z');
    await row('pa', 'u03', A, '0.000001', true, '2027-03-10T00:00:00Z');
    await row('pa', 'u04', A, '4', false, '2027-03-11T00:00:00Z');
    await row('pa', 'u05', A, null, true, '2027-03-12T00:00:00Z');
    await row('pa', 'u06', A, '100', true, '2027-02-28T23:59:59.999999Z'); // last month
    await row('pa', 'u07', B, '0.5', true, '2027-03-02T00:00:00Z');
    await row('pa', 'u08', null, '7', true, '2027-03-02T00:00:00Z'); // no caller
    await row('pa', 'u09', I, '9', true, '2027-03-02T00:00:00Z'); // an ingest key id (the writer never stores one; still never counts)
    await row('pb', 'u10', O, '11', true, '2027-03-02T00:00:00Z'); // another project
  }, 60_000);
  afterAll(async () => { await c.end(); await db.drop(); });

  it('one key: spentUsd = its budgeted rows, allSpentUsd = all its rows, this UTC month only; soft state from all spend', async () => {
    const s = (await readKeySpend(c, 'pa', A, AT))!;
    expect({ budgeted: s.budgetedText, spent: s.spentText, calls: s.calls, unpriced: s.unpricedCalls, period: s.period }).toEqual({ budgeted: '3.750001', spent: '7.750001', calls: 5, unpriced: 1, period: '2027-03-01' });
    expect(keyBudgetBlock(s)).toEqual({ state: 'ok', spentUsd: 3.750001, allSpentUsd: 7.750001, softUsd: 15, hardUsd: 20, periodStart: '2027-03-01T00:00:00.000Z', periodEnd: '2027-04-01T00:00:00.000Z' });
    expect(keyBudgetBlock({ ...s, softText: '7' }).state).toBe('soft'); // all spend 7.75 ≥ 7
    expect(keyBudgetBlock({ ...s, softText: '7', hardText: '3.750001' })).toMatchObject({ state: 'hard', refusedUntil: '2027-04-01T00:00:00.000Z' });
    expect(keyBudgetBlock({ ...s, hardText: '3.750002' }).state).toBe('ok'); // only budgeted spend meets the hard limit
  });

  it('a 0 hard limit is hard at no spend, refused until the month ends; an ingest key or another project\'s key reads null', async () => {
    expect(keyBudgetBlock((await readKeySpend(c, 'pa', Z, AT))!)).toEqual({ state: 'hard', spentUsd: 0, allSpentUsd: 0, softUsd: null, hardUsd: 0, periodStart: '2027-03-01T00:00:00.000Z', periodEnd: '2027-04-01T00:00:00.000Z', refusedUntil: '2027-04-01T00:00:00.000Z' });
    expect(await readKeySpend(c, 'pa', I, AT)).toBeNull();
    expect(await readKeySpend(c, 'pa', O, AT)).toBeNull();
  });

  it('every serve key of the project, one row each (revoked included; ingest keys and other projects never)', async () => {
    const m = await readKeysSpend(c, 'pa', AT);
    expect([...m.keys()]).toEqual([A, B, Z]);
    expect([...m.values()].map((s) => [s.budgetedText, s.spentText])).toEqual([['3.750001', '7.750001'], ['0.5', '0.5'], ['0', '0']]);
    expect(keyBudgetBlock(m.get(B)!).state).toBe('none');
  });

  it('both reads are index-only scans on usage_serve_key with 0 heap fetches', async () => {
    // enough rows that the planner prefers the index (one project, three keys, a month)
    await c.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted, serve_key_id)
      SELECT 'pa', 'g' || g, 't', 'r', 'm', 1, 0, 0, 1, 0.01, true, now(), '2027-03-01T00:00:00Z'::timestamptz + (g % 1000) * interval '1 minute', g % 10 <> 0,
             CASE WHEN g % 4 = 0 THEN NULL WHEN g % 4 = 1 THEN $1 ELSE 'f' || lpad((g % 97)::text, 15, '0') END
        FROM generate_series(1, 40000) g`, [A]);
    await c.query('VACUUM ANALYZE usage');
    for (const [sql, params] of [[KEY_SPEND_SQL, ['pa', AT, A]], [KEYS_SPEND_SQL, ['pa', AT, null]]] as const) {
      const r = await c.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, [...params]);
      const nodes = flat((r.rows[0]['QUERY PLAN'] as { Plan: PlanNode }[])[0]!.Plan);
      const onUsage = nodes.filter((n) => n['Relation Name'] === 'usage' || n['Index Name']?.startsWith('usage'));
      expect(onUsage.map((n) => `${n['Node Type']} ${n['Index Name'] ?? ''}`), JSON.stringify(nodes.map((n) => n['Node Type']))).toEqual(['Index Only Scan usage_serve_key']);
      expect(onUsage[0]!['Heap Fetches']).toBe(0);
    }
  }, 60_000);
});
