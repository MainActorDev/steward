/** The budget split (phase-9 plan OQ6 (c), §3 item 15; r4-c; stage 9.2), through the real routes: soft alerts count
 *  all of a project's spend, the hard stop only budgeted (Steward) spend; OTLP ingest itself evaluates the alerts.
 *  - mixed: soft $50 / hard $100, Steward $40 + OTLP $70 → `GET /v1/budget` `state = soft`, `spentUsd = 40` (the
 *    released field = budgeted spend), `allSpentUsd = 110`; the soft alert was written by the OTLP ingest; no hard
 *    alert; Steward spend reaching $100 → `hard`;
 *  - OTLP-only: OTLP spend $150 over both limits → the soft alert fires, the state is never `hard`. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { setPrice } from '../src/prices/store.ts';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
let spanN = 0;

function otlpModelSpan(usd: number): string {
  spanN += 1;
  const id = spanN.toString(16).padStart(16, '0');
  return JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: [{
    traceId: id.padStart(32, '0'), spanId: id, name: 'chat big', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
    attributes: [{ key: 'gen_ai.operation.name', value: { stringValue: 'chat' } }, { key: 'gen_ai.response.model', value: { stringValue: 'big' } },
      { key: 'gen_ai.usage.input_tokens', value: { intValue: String(usd * 1_000_000) } }, { key: 'gen_ai.usage.output_tokens', value: { intValue: 0 } }],
  }] }] }] });
}

describeDb('budget split: soft counts all spend, hard counts Steward spend', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => {
    await truncateAll(t.pool);
    await t.pool.query('TRUNCATE budget_alerts CASCADE');
    key = (await seedKey(t.pool, 'pa')).key;
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 50, budget_hard_usd = 100 WHERE id = 'pa'`);
    await setPrice(t.pool, 'big', { inputPerMTok: 1, outputPerMTok: 1 }, { userId: null, label: 'Ana' }); // $1 per 1 M tokens
  });

  const stewardSpend = async (usd: number): Promise<void> => {
    spanN += 1;
    const id = spanN.toString(16).padStart(16, '0');
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      VALUES ('pa', $1, $2, $1, 'mock-model', 1, 0, 0, 1, $3, true, now())`, [id, id.padStart(32, '0'), usd]);
  };
  const otlp = async (usd: number): Promise<void> => {
    const r = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: otlpModelSpan(usd) });
    expect([r.statusCode, r.body]).toEqual([200, '{}']);
  };
  const budget = async () => (JSON.parse((await t.app.inject({ method: 'GET', url: '/v1/budget', headers: { authorization: `Bearer ${key}` } })).body) as { budget: Record<string, unknown> }).budget;
  const alerts = async () => (await t.pool.query(`SELECT threshold, spent_usd::text FROM budget_alerts ORDER BY threshold`)).rows;

  it('mixed project: soft from all spend (the alert written by the OTLP ingest), hard only from Steward spend', async () => {
    await stewardSpend(40);
    await otlp(70);
    expect((await t.pool.query(`SELECT budgeted, cost_usd::text FROM usage WHERE model = 'big'`)).rows).toEqual([{ budgeted: false, cost_usd: '70' }]);
    expect(await alerts()).toEqual([{ threshold: 'soft', spent_usd: '110' }]); // no GET /v1/budget happened yet
    expect(await budget()).toMatchObject({ state: 'soft', spentUsd: 40, allSpentUsd: 110, softUsd: 50, hardUsd: 100 });
    await stewardSpend(60);
    expect(await budget()).toMatchObject({ state: 'hard', spentUsd: 100, allSpentUsd: 170 });
  });

  it('OTLP-only project: over both limits it is soft, never hard', async () => {
    // its own project: OTLP ingest checks the alerts at most once a minute per project
    key = (await seedKey(t.pool, 'pb')).key;
    await t.pool.query(`UPDATE projects SET budget_soft_usd = 50, budget_hard_usd = 100 WHERE id = 'pb'`);
    await otlp(150);
    expect(await alerts()).toEqual([{ threshold: 'soft', spent_usd: '150' }]);
    expect(await budget()).toMatchObject({ state: 'soft', spentUsd: 0, allSpentUsd: 150 });
  });
});
