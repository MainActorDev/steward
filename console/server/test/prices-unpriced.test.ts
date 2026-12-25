/** Stage 9.4 (X3 "Unpriced models (30 days)", §21.11 gap 1; gap 9 preview changes):
 *  - `GET /api/model-prices/unpriced` (member) lists OTLP model calls of the last 30 days that got no price and still
 *    have none (by model name or `provider/model`), from every project but one being deleted; Steward usage
 *    (budgeted) and priced calls never show; top 100 by calls with the full `total`; the read is an index-only scan of
 *    the partial index `usage_unpriced_otlp` on a seeded table;
 *  - the import preview lists the changed models (first 200 by name) before → after, the counts stay the totals. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { Client } from 'pg';
import { UNPRICED_SQL } from '../src/prices/store.ts';
import { SESSION_COOKIE } from '../src/accounts/sessions.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

interface PlanNode { 'Node Type': string; 'Index Name'?: string; 'Relation Name'?: string; 'Heap Fetches'?: number; Plans?: PlanNode[] }
const flat = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(flat)];

describeDb('X3 unpriced models and the preview changes', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  let member: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db);
    await truncateAll(t.pool);
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
    admin = await login(t.app, 'admin@example.com');
    member = await login(t.app, 'member@example.com');
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => { await t.pool.query('TRUNCATE usage, model_prices, project_purge'); await t.pool.query(`UPDATE projects SET deleting_at = NULL`); });

  const use = (project: string, span: string, model: string, o: { cost?: number | null; budgeted?: boolean; daysAgo?: number; provider?: string | null; tokens?: number } = {}) =>
    t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, provider, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted)
      VALUES ($1, $2, 't', 'r', $3, $4, $5, 1, 1, 2, $6, $6::numeric IS NOT NULL, now(), now() - make_interval(days => $7), $8)`,
      [project, span, o.provider ?? null, model, o.tokens ?? 10, o.cost ?? null, o.daysAgo ?? 0, o.budgeted ?? false]);

  it('lists unpriced OTLP calls only, by calls; prices, Steward usage, old rows and deleting projects stay out; members read it', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('ua', 'A'), ('ub', 'B'), ('ug', 'Gone') ON CONFLICT DO NOTHING`);
    await use('ua', 's1', 'llama-3.3-70b-instruct');
    await use('ub', 's2', 'llama-3.3-70b-instruct');
    await use('ua', 's3', 'qwen3-32b', { tokens: 100 });
    await use('ua', 's4', 'gpt-4o', { cost: 0.01 }); // priced
    await use('ua', 's5', 'steward-model', { budgeted: true }); // a Steward app's unpriced call: no table price applies
    await use('ua', 's6', 'old-model', { daysAgo: 31 }); // outside 30 days
    await use('ua', 's7', 'mistral-large', { provider: 'mistral' }); // priced since under provider/model
    await t.pool.query(`INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label) VALUES ('mistral/mistral-large', 1, 1, 'x')`);
    await use('ug', 's8', 'gone-model');
    await t.pool.query(`INSERT INTO project_purge (project_id) VALUES ('ug')`);
    const r = await call(t.app, 'GET', '/api/model-prices/unpriced?x=1', { cookie: member });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      total: 2,
      items: [
        { model: 'llama-3.3-70b-instruct', calls: 2, tokens: 28, lastSeen: expect.any(String) },
        { model: 'qwen3-32b', calls: 1, tokens: 104, lastSeen: expect.any(String) },
      ],
    });
    // a price added now takes the model off the list (its stored calls stay unpriced: no backfill)
    expect((await call(t.app, 'PUT', '/api/model-prices/qwen3-32b', { cookie: admin, body: { inputPerMTok: 1, outputPerMTok: 1 } })).statusCode).toBe(200);
    expect((await call(t.app, 'GET', '/api/model-prices/unpriced', { cookie: member })).json().items.map((x: { model: string }) => x.model)).toEqual(['llama-3.3-70b-instruct']);
  });

  it('top 100 by calls, with the full total', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('ua', 'A') ON CONFLICT DO NOTHING`);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted)
      SELECT 'ua', 'x' || g || '-' || k, 't', 'r', 'm' || lpad(g::text, 3, '0'), 1, 0, 0, 1, NULL, false, now(), false FROM generate_series(1, 120) g, generate_series(1, (g % 7) + 1) k`);
    const j = (await call(t.app, 'GET', '/api/model-prices/unpriced', { cookie: member })).json() as { items: { model: string; calls: number }[]; total: number };
    expect([j.items.length, j.total]).toEqual([100, 120]);
    const calls = j.items.map((x) => x.calls);
    expect(calls).toEqual([...calls].sort((a, b) => b - a));
    expect(j.items[0]).toMatchObject({ model: 'm006', calls: 7 }); // ties by name
  });

  it('the read is an index-only scan of usage_unpriced_otlp on a seeded table', async () => {
    const c = new Client({ connectionString: db.url });
    await c.connect();
    try {
      await c.query(`INSERT INTO projects (id, name) VALUES ('big', 'Big') ON CONFLICT DO NOTHING`);
      // 200,000 usage rows over 60 days, 1 % unpriced OTLP
      await c.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted)
        SELECT 'big', 'b' || g, 't', 'r', 'm' || (g % 40), 1, 0, 0, 1, CASE WHEN g % 100 = 0 THEN NULL ELSE 0.01 END, g % 100 <> 0, now(),
               now() - (g % 60) * interval '1 day', g % 100 <> 0 FROM generate_series(1, 200000) g`);
      await c.query('VACUUM ANALYZE usage');
      const r = await c.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${UNPRICED_SQL}`, [new Date()]);
      const nodes = flat((r.rows[0]['QUERY PLAN'] as { Plan: PlanNode }[])[0]!.Plan);
      const onUsage = nodes.filter((n) => n['Relation Name'] === 'usage' || n['Index Name']?.startsWith('usage'));
      expect(onUsage.map((n) => `${n['Node Type']} ${n['Index Name'] ?? ''}`), JSON.stringify(nodes.map((n) => n['Node Type']))).toEqual(['Index Only Scan usage_unpriced_otlp']);
      expect(onUsage[0]!['Heap Fetches']).toBe(0);
    } finally { await c.end(); }
  }, 120_000);

  it('gap 9: the preview lists changed models by name, before → after, at most 200; the counts stay the totals', async () => {
    const vals = Array.from({ length: 205 }, (_, i) => `('c${String(i).padStart(3, '0')}', 1, 2, 'x')`).join(',');
    await t.pool.query(`INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_by_label) VALUES ${vals}, ('same', 1, 1, 'x')`);
    const file: Record<string, unknown> = { same: { input_cost_per_token: 1e-6, output_cost_per_token: 1e-6 }, fresh: { input_cost_per_token: 1e-6, output_cost_per_token: 1e-6 } };
    for (let i = 204; i >= 0; i--) file[`c${String(i).padStart(3, '0')}`] = { input_cost_per_token: 2.5e-6, output_cost_per_token: 2e-6 };
    const r = await t.app.inject({ method: 'POST', url: '/api/model-prices/import?dryRun=1', payload: JSON.stringify(file),
      headers: { host: 'localhost:7430', 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', cookie: `${SESSION_COOKIE}=${admin}` } });
    expect(r.statusCode).toBe(200);
    const p = r.json() as { added: number; changed: number; unchanged: number; changes: { model: string; from: unknown; to: unknown }[] };
    expect([p.added, p.changed, p.unchanged, p.changes.length]).toEqual([1, 205, 1, 200]);
    expect(p.changes[0]).toEqual({ model: 'c000', from: { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: null, cacheWritePerMTok: null }, to: { inputPerMTok: 2.5, outputPerMTok: 2, cacheReadPerMTok: null, cacheWritePerMTok: null } });
    expect(p.changes.at(-1)!.model).toBe('c199');
    expect(Number((await t.pool.query(`SELECT count(*) AS n FROM model_prices WHERE input_per_mtok = 2.5`)).rows[0].n)).toBe(0); // nothing written
  });
});
