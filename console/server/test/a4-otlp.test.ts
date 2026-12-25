/** A4, the `/otlp` half (phase-9 plan §3 item 2, D10; design A4): a key for project A sends OTLP spans that claim
 *  project B — by `steward.project.id` in the resource (rejected `PROJECT_MISMATCH`, counted, hashed only), by
 *  `service.name` (not a project claim: stored in A) — and spans reusing span ids that exist in B. B's rows stay
 *  byte-for-byte unchanged; the reused ids land in A. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
const B_ROWS = `SELECT md5(string_agg(concat_ws(',', span_id, trace_id, run_id, kind, status, name, attrs::text, started_at, ended_at, received_at), '|' ORDER BY span_id COLLATE "C")) AS s,
  (SELECT md5(string_agg(concat_ws(',', span_id, run_id, model, input_tokens, output_tokens, cost_usd, priced, received_at), '|' ORDER BY span_id COLLATE "C")) FROM usage WHERE project_id = 'pb') AS u,
  (SELECT count(*) FROM spans WHERE project_id = 'pb') AS n
  FROM spans WHERE project_id = 'pb'`;

function body(resource: Record<string, string>, ids: string[], trace = 'ab'.repeat(16)): string {
  return JSON.stringify({ resourceSpans: [{
    resource: { attributes: Object.entries(resource).map(([key, v]) => ({ key, value: { stringValue: v } })) },
    scopeSpans: [{ scope: { name: 'app' }, spans: ids.map((spanId, i) => ({
      traceId: trace, spanId, ...(i > 0 ? { parentSpanId: ids[0] } : {}), name: `op ${i}`, startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
      attributes: [{ key: 'gen_ai.operation.name', value: { stringValue: 'chat' } }, { key: 'gen_ai.response.model', value: { stringValue: 'm' } }, { key: 'gen_ai.usage.input_tokens', value: { intValue: 7 } }],
    })) }],
  }] });
}

describeDb('A4: cross-project writes through /otlp/v1/traces', () => {
  let db: TestDb;
  let t: TestApp;
  let pa: string;
  let pb: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() });
    pa = (await seedKey(t.pool, 'pa')).key;
    pb = (await seedKey(t.pool, 'pb')).key;
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  const post = (key: string, b: string) => t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: b });

  it('B unchanged; a resource naming B is refused PROJECT_MISMATCH; service.name and reused span ids land in A', async () => {
    const B_IDS = ['00000000000000b1', '00000000000000b2', '00000000000000b3'];
    expect((await post(pb, body({ 'service.name': 'b-app' }, B_IDS))).statusCode).toBe(200);
    const before = (await t.pool.query(B_ROWS)).rows[0];
    expect(Number(before.n)).toBe(3);

    // (1) the resource claims B by steward.project.id → every span of that resource refused, counted, hashed only
    const r1 = await post(pa, body({ 'steward.project.id': 'pb', 'service.name': 'b-app' }, ['00000000000000c1', '00000000000000c2']));
    expect(r1.statusCode).toBe(200);
    expect(JSON.parse(r1.body)).toMatchObject({ partialSuccess: { rejectedSpans: '2' } });
    expect(JSON.parse(r1.body).partialSuccess.errorMessage).not.toMatch(/c1|c2|b-app/);
    // one row per distinct span (hash of the canonical span, never its content), under A's key and project
    expect((await t.pool.query(`SELECT project_id, code, count(*)::int AS n, bool_and(length(item_sha256) = 32) AS hashed FROM ingest_rejections GROUP BY 1, 2`)).rows)
      .toEqual([{ project_id: 'pa', code: 'PROJECT_MISMATCH', n: 2, hashed: true }]);

    // (2) service.name naming B and B's own span ids (same trace id too) with A's key → stored in A, B untouched
    expect((await post(pa, body({ 'service.name': 'pb' }, B_IDS))).statusCode).toBe(200);
    // (3) the key's own project named in the resource is fine
    expect((await post(pa, body({ 'steward.project.id': 'pa' }, ['00000000000000d1'], 'cd'.repeat(16)))).statusCode).toBe(200);

    expect((await t.pool.query(B_ROWS)).rows[0]).toEqual(before);
    expect((await t.pool.query(`SELECT project_id, count(*)::int AS n FROM spans GROUP BY 1 ORDER BY 1`)).rows).toEqual([{ project_id: 'pa', n: 4 }, { project_id: 'pb', n: 3 }]);
    expect((await t.pool.query(`SELECT project_id, count(*)::int AS n FROM usage GROUP BY 1 ORDER BY 1`)).rows).toEqual([{ project_id: 'pa', n: 4 }, { project_id: 'pb', n: 3 }]);
    expect(Number((await t.pool.query(`SELECT rejected_mismatch AS n FROM otlp_daily WHERE project_id = 'pa'`)).rows[0].n)).toBe(2); // 9.4: counted apart from invalid spans
    expect(Number((await t.pool.query(`SELECT rejected_invalid AS n FROM otlp_daily WHERE project_id = 'pa'`)).rows[0].n)).toBe(0);
  });
});
