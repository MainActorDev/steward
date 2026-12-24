/** Doubled ingest (phase-9 plan D3, D7, §3 item 5; p10; stage 9.2): a Steward app sending the same runs through
 *  `/v1/events` (`consoleExporter` shape) AND Steward's own OTLP exporter (`toOtlpSpan` + `otlpBody`) into one
 *  project, through the real routes, in both arrival orders. Each span and usage row is stored once, the cost is the
 *  same in either order (Steward's own cost kept, its unpriced calls stay unpriced even though the Console's price
 *  table knows the model — the table deliberately disagrees with Steward's price, p10's 0.0020 vs 0.0012), runs and
 *  their numbers match the native-only store, and a later OTLP copy never overwrites the native span. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { otlpBody, toOtlpSpan } from '@mainactordev/steward';
import { setPrice } from '../src/prices/store.ts';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey, type Ev } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('doubled ingest: /v1/events + /otlp from one Steward app', () => {
  let db: TestDb;
  let t: TestApp;
  let events: Ev[];
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() });
    events = await genEvents(5, 3); // run 5 is unpriced in Steward
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  let key: string;
  beforeEach(async () => {
    await truncateAll(t.pool);
    await t.pool.query('TRUNCATE model_prices, otlp_daily');
    key = (await seedKey(t.pool, 'pa')).key;
    // the Console's table disagrees with Steward's own price for the same model (p10)
    await setPrice(t.pool, 'mock-model', { inputPerMTok: 5, outputPerMTok: 25 }, { userId: null, label: 'Ana' });
  });

  const native = async (): Promise<void> => {
    for (let i = 0; i < events.length; i += 200) expect((await postEvents(t.app, key, events.slice(i, i + 200))).statusCode).toBe(200);
  };
  const otlp = async (): Promise<void> => {
    const spans = events.map((e) => toOtlpSpan(e)).filter((s) => s !== null).map((span) => ({ projectId: 'pa', span }));
    const r = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: JSON.stringify(otlpBody(spans as never, '0.15.0')) });
    expect([r.statusCode, r.body]).toEqual([200, '{}']);
  };
  const snapshot = async () => ({
    spans: (await t.pool.query(`SELECT span_id, run_id, kind, status, session_id FROM spans ORDER BY span_id`)).rows,
    usage: (await t.pool.query(`SELECT span_id, run_id, input_tokens::int, cache_read_tokens::int, output_tokens::int, cost_usd::text, priced FROM usage ORDER BY span_id`)).rows,
    total: (await t.pool.query(`SELECT coalesce(sum(cost_usd), 0)::text AS usd, count(*) FILTER (WHERE NOT priced)::int AS unpriced FROM usage`)).rows[0],
  });

  it('native only, native then OTLP, OTLP then native: one row each, the same cost and runs in every order', async () => {
    await native();
    const only = await snapshot();
    expect(only.total.unpriced).toBeGreaterThan(0);
    const nativeAttrs = (await t.pool.query(`SELECT span_id, attrs FROM spans ORDER BY span_id`)).rows;

    await otlp();
    const a = await snapshot();
    expect(a).toEqual(only);
    // insert-only: the native span kept its attributes (no OTLP mark)
    expect((await t.pool.query(`SELECT span_id, attrs FROM spans ORDER BY span_id`)).rows).toEqual(nativeAttrs);

    await truncateAll(t.pool); // TRUNCATE … users CASCADE empties model_prices too (updated_by → users)
    key = (await seedKey(t.pool, 'pa')).key;
    await setPrice(t.pool, 'mock-model', { inputPerMTok: 5, outputPerMTok: 25 }, { userId: null, label: 'Ana' });
    await otlp();
    await native();
    const b = await snapshot();
    expect(b.usage).toEqual(only.usage);
    expect(b.total).toEqual(only.total);
    expect(b.spans).toEqual(only.spans);
  }, 60_000);
});
