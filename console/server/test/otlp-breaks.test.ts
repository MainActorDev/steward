/** Tests added in the 9.2 break round (chunk E) for breaks the first round left green:
 *  - base64 span ids (proto3 JSON's `bytes` mapping) are refused: OTLP/JSON ids are hex only;
 *  - the daily per-project cap answers `200` + `partialSuccess` with the cap message, never `429`;
 *  - the content tombstone is checked with the RESOLVED run id: a late child's prompt for a run whose content was
 *    deleted is dropped, not stored under the run again. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { DEFAULT_OTLP } from '../src/config.ts';
import { call, makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const T = 'ab'.repeat(16);
const ROOT = '00000000000000a1';
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
const body = (spans: { trace?: string; id: string; parent?: string; attrs?: Record<string, string> }[]): string => JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: spans.map((s) => ({
  traceId: s.trace ?? T, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: 'op', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
  attributes: Object.entries(s.attrs ?? {}).map(([key, v]) => ({ key, value: { stringValue: v } })),
})) }] }] });

describeDb('OTLP: tests from the 9.2 break round', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false, otlp: { ...DEFAULT_OTLP, spansPerDay: 3 } }, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => { await truncateAll(t.pool); await t.pool.query('TRUNCATE otlp_daily'); key = (await seedKey(t.pool, 'pa')).key; });
  const send = (b: string) => t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: b });
  const n = async (sql: string): Promise<number> => Number((await t.pool.query(sql)).rows[0].n);

  it('base64 ids (the proto3 JSON bytes mapping) are refused as invalid ids; hex in any case is accepted', async () => {
    const b64 = (hex: string): string => Buffer.from(hex, 'hex').toString('base64');
    const r = await send(body([{ trace: b64(T), id: b64('00000000000000b1') }, { trace: T.toUpperCase(), id: '00000000000000C1' }]));
    expect([r.statusCode, JSON.parse(r.body).partialSuccess]).toEqual([200, { rejectedSpans: '1', errorMessage: '1 spans rejected: invalid ids (1)' }]);
    expect((await t.pool.query(`SELECT span_id, trace_id FROM spans`)).rows).toEqual([{ span_id: '00000000000000c1', trace_id: T }]);
  });

  it('the daily per-project cap: 200 + partialSuccess naming the cap, never 429', async () => {
    const r = await send(body([1, 2, 3, 4, 5].map((i) => ({ id: `00000000000000d${i}` }))));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body).partialSuccess).toMatchObject({ rejectedSpans: '2' });
    expect(JSON.parse(r.body).partialSuccess.errorMessage).toMatch(/daily span limit reached for this project \(3\)/);
    expect(await n(`SELECT count(*) AS n FROM spans`)).toBe(3);
  });

  it('a late child\'s prompt for a run whose content was deleted is dropped (tombstone checked with the resolved run id)', async () => {
    await t.pool.query(`UPDATE projects SET content_enabled = true WHERE id = 'pa'`);
    expect((await send(body([{ id: ROOT }, { id: '00000000000000e1', parent: ROOT, attrs: { 'gen_ai.input.messages': 'first' } }]))).statusCode).toBe(200);
    expect(await n(`SELECT count(*) AS n FROM content`)).toBe(1);
    expect((await call(t.app, 'DELETE', `/api/projects/pa/runs/${ROOT}/content`, { body: { confirm: ROOT } })).statusCode).toBe(200);
    expect((await send(body([{ id: '00000000000000e2', parent: ROOT, attrs: { 'gen_ai.input.messages': 'late' } }]))).statusCode).toBe(200);
    expect(await n(`SELECT count(*) AS n FROM content`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM spans WHERE span_id = '00000000000000e2'`)).toBe(1);
  });

  it('a non-empty status message never reaches the stored span', async () => {
    const b = JSON.parse(body([{ id: ROOT }]));
    b.resourceSpans[0].scopeSpans[0].spans[0].status = { code: 2, message: 'card 4242 declined' };
    expect((await send(JSON.stringify(b))).statusCode).toBe(200);
    expect((await t.pool.query(`SELECT status, error_code, attrs::text AS a FROM spans`)).rows).toEqual([{ status: 'error', error_code: 'OTLP_ERROR', a: expect.not.stringContaining('4242') }]);
  });
});
