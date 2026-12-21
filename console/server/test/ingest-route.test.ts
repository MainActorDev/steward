/** `POST /v1/events`: the batch shape and limits (done-when 5), the 415 rules (E7) and a failed write (503, rolled
 *  back whole, stored once on retry). */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { counts, genEvents, noLimit, postEvents, seedKey, type Ev, ack } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('POST /v1/events: shape, limits and media type', () => {
  let db: TestDb;
  let t: TestApp;
  let ev: Ev[];
  let key: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    ev = await genEvents(4, 3, 'pa');
  });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });
  const fresh = async (): Promise<void> => { key = (await seedKey(t.pool, 'pa')).key; };
  const problem = (r: { statusCode: number; json(): unknown; headers: Record<string, unknown> }) => ({ status: r.statusCode, code: (r.json() as { code: string }).code, type: r.headers['content-type'] });

  it('200 { accepted, rejected } for a good batch; the exporter block is optional', async () => {
    await fresh();
    const r = await postEvents(t.app, key, ev.slice(0, 10));
    expect(r.statusCode).toBe(200);
    expect(ack(r.json())).toEqual({ accepted: 10, rejected: [], contentRejected: [], content: 'off' });
  });

  it.each([
    ['an empty events array', JSON.stringify({ events: [] })],
    ['no events field', JSON.stringify({ exporter: {} })],
    ['events not an array', JSON.stringify({ events: {} })],
    ['a JSON array body', JSON.stringify([1, 2])],
    ['invalid JSON', '{"events": [}'],
    ['an empty body', ''],
  ])('%s → 400 INVALID_BATCH', async (_n, raw) => {
    await fresh();
    const r = await postEvents(t.app, key, [], { raw });
    expect(problem(r)).toEqual({ status: 400, code: 'INVALID_BATCH', type: 'application/problem+json; charset=utf-8' });
  });

  it('1,001 events → 413 BATCH_TOO_LARGE; 1,000 → 200', async () => {
    await fresh();
    const many = Array.from({ length: 1001 }, (_, i) => ev[i % ev.length]!);
    expect(problem(await postEvents(t.app, key, many))).toMatchObject({ status: 413, code: 'BATCH_TOO_LARGE' });
    expect((await postEvents(t.app, key, many.slice(0, 1000))).statusCode).toBe(200);
  });

  it('a body over 1 MiB → 413 BODY_TOO_LARGE', async () => {
    await fresh();
    const r = await postEvents(t.app, key, [], { raw: JSON.stringify({ events: [{ pad: 'x'.repeat(1024 * 1024) }] }) });
    expect(problem(r)).toMatchObject({ status: 413, code: 'BODY_TOO_LARGE' });
  });

  it.each([
    ['Content-Encoding: gzip', { 'content-encoding': 'gzip' }],
    ['Content-Encoding: br', { 'content-encoding': 'br' }],
    ['text/plain', { 'content-type': 'text/plain' }],
    ['form-urlencoded', { 'content-type': 'application/x-www-form-urlencoded' }],
  ])('%s → 415 UNSUPPORTED_MEDIA_TYPE, nothing stored', async (_n, headers) => {
    await fresh();
    const r = await postEvents(t.app, key, ev.slice(0, 5), { headers });
    expect(problem(r)).toMatchObject({ status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' });
    expect((await counts(t.pool)).spans).toBe(0);
  });

  it('Content-Encoding: identity and application/json; charset=utf-8 are accepted', async () => {
    await fresh();
    expect((await postEvents(t.app, key, ev.slice(0, 5), { headers: { 'content-encoding': 'identity', 'content-type': 'application/json; charset=utf-8' } })).statusCode).toBe(200);
  });

  it('a malformed exporter block is ignored (the events are stored)', async () => {
    await fresh();
    const r = await postEvents(t.app, key, ev.slice(0, 3), { exporter: { dropped: -1, instanceId: 'x y' } });
    expect(r.statusCode).toBe(200);
    expect((await t.pool.query('SELECT exporter_stats FROM project_keys')).rows[0].exporter_stats).toEqual({});
  });

  it('a write that fails → 503 DB_UNAVAILABLE with Retry-After: 1, the whole batch rolled back; the retry stores it once', async () => {
    await fresh();
    await t.pool.query(`CREATE FUNCTION fail_usage() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$`);
    await t.pool.query(`CREATE TRIGGER fail_usage BEFORE INSERT ON usage FOR EACH ROW EXECUTE FUNCTION fail_usage()`);
    try {
      const r = await postEvents(t.app, key, ev);
      expect(problem(r)).toMatchObject({ status: 503, code: 'DB_UNAVAILABLE' });
      expect(r.headers['retry-after']).toBe('1');
      expect(await counts(t.pool)).toEqual({ spans: 0, usage: 0 });
      expect((await t.pool.query('SELECT last_used_at FROM project_keys')).rows[0].last_used_at).toBeNull();
    } finally {
      await t.pool.query('DROP TRIGGER fail_usage ON usage; DROP FUNCTION fail_usage()');
    }
    expect((await postEvents(t.app, key, ev)).statusCode).toBe(200);
    expect((await postEvents(t.app, key, ev)).statusCode).toBe(200);
    expect(await counts(t.pool)).toEqual({ spans: new Set(ev.map((e) => e.spanId)).size, usage: ev.filter((e) => e.type === 'model.end' && e['usage']).length });
  });
});
