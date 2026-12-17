/** Key auth, the per-key bucket and the per-key bookkeeping (plan §5.10 done-when 5 and 6; E20, E32, E6, E34). */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { counts, genEvents, noLimit, postEvents, seedKey, type Ev } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const MIN = 60_000;

describeDb('ingest keys, limits and bookkeeping', () => {
  let db: TestDb;
  let t: TestApp;
  let ev: Ev[];
  let clock = new Date();
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit(), now: () => clock });
    ev = await genEvents(3, 3, 'pa');
  });
  afterEach(async () => { await truncateAll(t.pool); clock = new Date(); });
  afterAll(async () => { await t.close(); await db.drop(); });
  const code = (r: { statusCode: number; body: string }) => [r.statusCode, (JSON.parse(r.body) as { code?: string }).code];

  it('missing, malformed, unknown, wrong-secret and revoked keys → 401 KEY_INVALID; nothing stored', async () => {
    const good = await seedKey(t.pool, 'pa');
    const revoked = await seedKey(t.pool, 'pa', { revoked: true });
    const otherSecret = (await seedKey(t.pool, 'pa')).key.slice(21);
    for (const k of [null, 'not-a-key', `stw_${'0'.repeat(16)}_${'a'.repeat(43)}`, `${good.key.slice(0, 21)}${otherSecret}`, revoked.key]) {
      const r = await postEvents(t.app, k, ev.slice(0, 3));
      expect(code(r), String(k)).toEqual([401, 'KEY_INVALID']);
    }
    const basic = await postEvents(t.app, null, ev.slice(0, 3), { headers: { authorization: `Basic ${good.key}` } });
    expect(code(basic)).toEqual([401, 'KEY_INVALID']);
    expect((await counts(t.pool)).spans).toBe(0);
    expect((await postEvents(t.app, good.key, ev.slice(0, 3))).statusCode).toBe(200);
  });

  it('E32: a bad key with a malformed 1 MiB body → 401 KEY_INVALID (not 400 or 413): the body is never read', async () => {
    const raw = '{"events": [' + 'x'.repeat(1024 * 1024 + 10);
    for (const k of [null, `stw_${'0'.repeat(16)}_${'a'.repeat(43)}`]) {
      const r = await postEvents(t.app, k, [], { raw });
      expect(code(r)).toEqual([401, 'KEY_INVALID']);
    }
    const gz = await postEvents(t.app, null, [], { raw, headers: { 'content-encoding': 'gzip' } });
    expect(code(gz)).toEqual([401, 'KEY_INVALID']);
  });

  it('a deleted project: its keys are gone → 401', async () => {
    const { key } = await seedKey(t.pool, 'gone');
    await t.pool.query(`DELETE FROM projects WHERE id = 'gone'`);
    expect(code(await postEvents(t.app, key, [{ ...ev[0]!, projectId: 'gone' }]))).toEqual([401, 'KEY_INVALID']);
  });

  it('41 requests at once for one key (clock not moving) → exactly one 429 with Retry-After; another key is not affected', async () => {
    const t2 = await makeApp(db, {}, { ingestBucket: new TokenBucket(() => 1_000_000) });
    try {
      const a = await seedKey(t2.pool, 'pa');
      const b = await seedKey(t2.pool, 'pa');
      const rs = await Promise.all(Array.from({ length: 41 }, () => postEvents(t2.app, a.key, [ev[0]!])));
      const limited = rs.filter((r) => r.statusCode === 429);
      expect(limited).toHaveLength(1);
      expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(40);
      expect(limited[0]!.json()).toMatchObject({ code: 'RATE_LIMITED' });
      expect(limited[0]!.headers['retry-after']).toBe('1');
      expect((await postEvents(t2.app, b.key, [ev[0]!])).statusCode).toBe(200);
    } finally { await t2.close(); }
  });

  it('the bucket refills at 20 per second', () => {
    let now = 0;
    const bucket = new TokenBucket(() => now);
    for (let i = 0; i < 40; i++) expect(bucket.take('k')).toBeNull();
    expect(bucket.take('k')).toBe(1);
    now += 500; // +10 tokens
    for (let i = 0; i < 10; i++) expect(bucket.take('k')).toBeNull();
    expect(bucket.take('k')).not.toBeNull();
    now += 60_000;
    for (let i = 0; i < 40; i++) expect(bucket.take('k')).toBeNull(); // never above the burst
    expect(bucket.take('k')).not.toBeNull();
  });

  it('last_used_at is set by a stored batch', async () => {
    const { keyId, key } = await seedKey(t.pool, 'pa');
    clock = new Date('2027-03-01T10:00:00Z');
    await postEvents(t.app, key, [{ ...ev[0]!, ts: clock.getTime() }]);
    const r = (await t.pool.query('SELECT last_used_at FROM project_keys WHERE id = $1', [keyId])).rows[0];
    expect(r.last_used_at.toISOString()).toBe('2027-03-01T10:00:00.000Z');
  });

  it('E6: exporter_stats keeps the counts per instance, max-merged: a replayed or older batch does not raise or lower them', async () => {
    const { keyId, key } = await seedKey(t.pool, 'pa');
    const ex = (instanceId: string, dropped: number, rejected: number) => ({ dropped, rejected, sdkVersion: '0.9.0', instanceId });
    await postEvents(t.app, key, ev.slice(0, 2), { exporter: ex('aaaa', 3, 1) });
    await postEvents(t.app, key, ev.slice(0, 2), { exporter: ex('aaaa', 3, 1) }); // replay
    await postEvents(t.app, key, ev.slice(0, 2), { exporter: ex('aaaa', 2, 0) }); // an older batch arriving late
    await postEvents(t.app, key, ev.slice(0, 2), { exporter: ex('bbbb', 5, 0) });
    await postEvents(t.app, key, ev.slice(0, 2), { exporter: ex('aaaa', 4, 1) });
    await postEvents(t.app, key, ev.slice(0, 2), { exporter: { dropped: 9, rejected: 9, sdkVersion: '0.9.0' } }); // no instanceId: ignored
    const stats = (await t.pool.query('SELECT exporter_stats FROM project_keys WHERE id = $1', [keyId])).rows[0].exporter_stats;
    expect(Object.keys(stats).sort()).toEqual(['aaaa', 'bbbb']);
    expect(stats.aaaa).toMatchObject({ dropped: 4, rejected: 1, sdkVersion: '0.9.0' });
    expect(stats.bbbb).toMatchObject({ dropped: 5, rejected: 0 });
  });

  it('E34/N6: rejected_total counts distinct rejected items: 1 after 3 posts of one item, still 1 after retention deletes its row', async () => {
    const { keyId, key } = await seedKey(t.pool, 'pa');
    const bad = { ...ev[0]!, projectId: 'other' };
    for (let i = 0; i < 3; i++) await postEvents(t.app, key, [bad, ev[1]!]);
    const total = async () => Number((await t.pool.query('SELECT rejected_total FROM project_keys WHERE id = $1', [keyId])).rows[0].rejected_total);
    expect(await total()).toBe(1);
    await t.pool.query(`DELETE FROM ingest_rejections WHERE key_id = $1`, [keyId]); // what the retention job (1.5) does after 30 days
    expect(await total()).toBe(1);
    await postEvents(t.app, key, [{ ...bad, spanId: 'ffffffffffffffff' }]);
    expect(await total()).toBe(2);
  });

  it('clock skew: an event more than 5 minutes off the Console clock sets skew_ms and skew_seen_at; within 5 minutes it does not', async () => {
    const { keyId, key } = await seedKey(t.pool, 'pa');
    clock = new Date('2027-03-01T10:00:00Z');
    const at = (ms: number) => ({ ...ev[0]!, ts: clock.getTime() + ms });
    const skew = async () => (await t.pool.query('SELECT skew_ms, skew_seen_at FROM project_keys WHERE id = $1', [keyId])).rows[0];
    await postEvents(t.app, key, [at(4 * MIN)]);
    expect(await skew()).toEqual({ skew_ms: null, skew_seen_at: null });
    await postEvents(t.app, key, [at(-7 * MIN), { ...at(2 * MIN), spanId: 'eeeeeeeeeeeeeeee' }]);
    expect(await skew()).toEqual({ skew_ms: -7 * MIN, skew_seen_at: clock });
  });
});
