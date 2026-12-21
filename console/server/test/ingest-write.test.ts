/** The write path through `POST /v1/events` (plan §5.10 done-when 4; the prototype's S1–S9 as route tests), the E34
 *  resend rules, N1's in-batch duplicates of rejected and unknown items, E31's bounded strings and the edge cases. */

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { batches, counts, genEvents, noLimit, postEvents, seedKey, snapshot, type Ev, ack } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('ingest write path (S1–S9 through the route)', () => {
  let db: TestDb;
  let t: TestApp;
  let ev: Ev[];
  let key: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    ev = await genEvents(40, 6, 'pa');
  });
  afterEach(async () => { await truncateAll(t.pool); });
  afterAll(async () => { await t.close(); await db.drop(); });

  const fresh = async (): Promise<void> => { key = (await seedKey(t.pool, 'pa')).key; };
  const post = async (events: unknown[], k = key) => {
    const r = await postEvents(t.app, k, events);
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as { accepted: number; rejected: { index: number; code: string }[] };
  };
  const spanIds = (xs: Ev[]) => new Set(xs.map((e) => e.spanId)).size;

  it('S1: every span and usage row stored once; unpriced calls have NULL cost, never 0', async () => {
    await fresh();
    for (const b of batches(ev)) await post(b);
    expect(await counts(t.pool)).toEqual({ spans: spanIds(ev), usage: ev.filter((e) => e.type === 'model.end' && e['usage']).length });
    const u = (await t.pool.query(`SELECT count(*) FILTER (WHERE NOT priced AND cost_usd IS NULL)::int AS unpriced, count(*) FILTER (WHERE priced AND cost_usd > 0)::int AS priced, count(*) FILTER (WHERE cost_usd = 0)::int AS zero FROM usage`)).rows[0];
    expect(u.unpriced).toBeGreaterThan(0);
    expect(u.priced).toBeGreaterThan(0);
    expect(u.zero).toBe(0);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM spans WHERE status = 'open'`)).rows[0].n).toBe(0);
  });

  it('S2: replaying every batch, then the whole stream, changes nothing (hash incl. received_at)', async () => {
    await fresh();
    for (const b of batches(ev)) await post(b);
    const before = await snapshot(t.pool);
    await new Promise((r) => setTimeout(r, 20)); // a later now(): a written received_at would differ
    for (const b of batches(ev)) await post(b);
    for (const b of batches(ev, 137)) await post(b);
    expect(await snapshot(t.pool)).toBe(before);
  });

  it('S3: a batch holding the same events twice is stored (in-batch de-duplication)', async () => {
    await fresh();
    const first = ev.slice(0, 50);
    await post([...first, ...first]);
    expect((await counts(t.pool)).spans).toBe(spanIds(first));
  });

  it('S4: end-before-start (the stream reversed) gives the same rows as normal order', async () => {
    const rows = `SELECT md5(string_agg(concat_ws(',', span_id, trace_id, parent_span_id, run_id, kind, name, status, error_code, ended_at, attrs::text), '|' ORDER BY span_id COLLATE "C")) AS h FROM spans`;
    await fresh();
    for (const b of batches(ev)) await post(b);
    const normal = (await t.pool.query(rows)).rows[0].h;
    await truncateAll(t.pool);
    await fresh();
    for (const b of batches([...ev].reverse())) await post(b);
    expect((await t.pool.query(rows)).rows[0].h).toBe(normal);
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM spans WHERE status = 'open'`)).rows[0].n).toBe(0);
  });

  it('S5: late starts after their ends change nothing', async () => {
    await fresh();
    const one = ev.filter((e) => e.runId === ev[0]!.runId);
    await post(one.filter((e) => !e.type.endsWith('.start')));
    const before = await snapshot(t.pool);
    await post(one.filter((e) => e.type.endsWith('.start')));
    expect(await snapshot(t.pool)).toBe(before);
  });

  it('S7: invalid items are rejected with their index; the rest is stored; nothing of them reaches the tables', async () => {
    await fresh();
    const bad: unknown[] = [...ev.slice(0, 20)];
    bad[5] = { ...(bad[5] as Ev), spanId: 'not-hex' };
    bad[9] = { ...(bad[9] as Ev), ts: 'yesterday' };
    bad[12] = 'not an object';
    const r = await post(bad);
    expect(r.rejected).toEqual([{ index: 5, code: 'INVALID_EVENT' }, { index: 9, code: 'INVALID_EVENT' }, { index: 12, code: 'INVALID_EVENT' }]);
    expect(r.accepted).toBe(17);
    expect((await counts(t.pool)).spans).toBe(spanIds(ev.slice(0, 20).filter((_, i) => ![5, 9, 12].includes(i))));
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM spans WHERE span_id = 'not-hex'`)).rows[0].n).toBe(0);
  });

  it('S8: an unknown type and an unknown version are stored raw in unknown_events, not rejected', async () => {
    await fresh();
    const r = await post([{ ...ev[0]!, type: 'memory.write', kind: 'model.input', seq: 0 }, { ...ev[1]!, v: 2 }]);
    expect(ack(r)).toEqual({ accepted: 2, rejected: [], contentRejected: [], content: 'off' });
    const rows = (await t.pool.query(`SELECT type, v, raw FROM unknown_events ORDER BY type`)).rows;
    expect(rows.map((x) => [x.type, x.v])).toEqual([['memory.write', 1], [ev[1]!.type, 2]]);
    expect(rows[0].raw).toMatchObject({ type: 'memory.write', seq: 0 });
    expect((await counts(t.pool)).spans).toBe(0);
  });

  it('S9: the same overlapping ends sent concurrently in opposite order, 30 rounds: 0 deadlocks', async () => {
    await fresh();
    const ends = ev.filter((e) => !e.type.endsWith('.start'));
    const codes: number[] = [];
    for (let i = 0; i < 30; i++) {
      const part = ends.slice((i * 37) % 200, ((i * 37) % 200) + 150);
      const rs = await Promise.all([postEvents(t.app, key, part), postEvents(t.app, key, [...part].reverse())]);
      codes.push(...rs.map((x) => x.statusCode));
    }
    expect(codes.filter((c) => c !== 200)).toEqual([]);
  });

  it('starts and ends of crossing spans in concurrent batches (start X + end Y vs start Y + end X), 30 rounds: 0 deadlocks', async () => {
    await fresh();
    const starts = new Map(ev.filter((e) => e.type.endsWith('.start')).map((e) => [e.spanId, e]));
    const ends = ev.filter((e) => !e.type.endsWith('.start'));
    const codes: number[] = [];
    for (let i = 0; i < 30; i++) {
      await truncateAll(t.pool); await fresh();
      const part = ends.slice((i * 13) % 400, ((i * 13) % 400) + 60);
      const half = part.length / 2;
      const xs = part.slice(0, half); const ys = part.slice(half);
      const a = [...xs.map((e) => starts.get(e.spanId)!), ...ys];
      const b = [...ys.map((e) => starts.get(e.spanId)!), ...xs];
      const rs = await Promise.all([postEvents(t.app, key, a), postEvents(t.app, key, b)]);
      codes.push(...rs.map((x) => x.statusCode));
    }
    expect(codes.filter((c) => c !== 200)).toEqual([]);
  });

  it('E34: unknown items and an invalid item posted three times → one unknown_events row per item, one ingest_rejections row', async () => {
    await fresh();
    const batch = [{ ...ev[0]!, type: 'memory.write', seq: 0 }, { ...ev[0]!, type: 'memory.write', seq: 1 }, { ...ev[2]!, spanId: 'zz' }, ev[3]!];
    for (let i = 0; i < 3; i++) await post(batch);
    expect((await t.pool.query('SELECT count(*)::int AS n FROM unknown_events')).rows[0].n).toBe(2);
    expect((await t.pool.query('SELECT code FROM ingest_rejections')).rows).toEqual([{ code: 'INVALID_EVENT' }]);
  });

  it('N1: the same PROJECT_MISMATCH item twice and the same unknown item twice in one batch → 200, one row each', async () => {
    await fresh();
    const wrong = { ...ev[0]!, projectId: 'other' };
    const unknown = { ...ev[1]!, type: 'memory.write', seq: 7 };
    const r = await post([wrong, wrong, unknown, unknown]);
    expect(r.rejected).toEqual([{ index: 0, code: 'PROJECT_MISMATCH' }, { index: 1, code: 'PROJECT_MISMATCH' }]);
    expect((await t.pool.query('SELECT count(*)::int AS n FROM ingest_rejections')).rows[0].n).toBe(1);
    expect((await t.pool.query('SELECT count(*)::int AS n FROM unknown_events')).rows[0].n).toBe(1);
  });

  it('N1: S9 extended with 40 rejected and 40 unknown items per batch, 30 rounds in opposite order: 0 deadlocks', async () => {
    await fresh();
    const ends = ev.filter((e) => !e.type.endsWith('.start'));
    const codes: number[] = [];
    for (let i = 0; i < 30; i++) {
      const part: unknown[] = [
        ...ends.slice((i * 37) % 200, ((i * 37) % 200) + 100),
        ...Array.from({ length: 40 }, (_, j) => ({ ...ev[0]!, projectId: 'other', round: i, j })),
        ...Array.from({ length: 40 }, (_, j) => ({ ...ev[0]!, type: 'memory.write', round: i, seq: j })),
      ];
      const rs = await Promise.all([postEvents(t.app, key, part), postEvents(t.app, key, [...part].reverse())]);
      codes.push(...rs.map((x) => x.statusCode));
    }
    expect(codes.filter((c) => c !== 200)).toEqual([]);
    expect((await t.pool.query('SELECT count(*)::int AS n FROM ingest_rejections')).rows[0].n).toBe(30 * 40);
    expect((await t.pool.query('SELECT rejected_total FROM project_keys')).rows[0].rejected_total).toBe('1200');
  });

  it('N1: batches holding only rejected and unknown items (no spans to serialise them), 30 rounds in opposite order: 0 deadlocks', async () => {
    await fresh();
    const codes: number[] = [];
    for (let i = 0; i < 30; i++) {
      const part: unknown[] = [
        ...Array.from({ length: 40 }, (_, j) => ({ ...ev[0]!, projectId: 'other', round: i, j })),
        ...Array.from({ length: 40 }, (_, j) => ({ ...ev[0]!, type: 'memory.write', round: i, seq: j })),
      ];
      const rs = await Promise.all([postEvents(t.app, key, part), postEvents(t.app, key, [...part].reverse())]);
      codes.push(...rs.map((x) => x.statusCode));
    }
    expect(codes.filter((c) => c !== 200)).toEqual([]);
    expect((await t.pool.query('SELECT count(*)::int AS n FROM unknown_events')).rows[0].n).toBe(30 * 40);
  });

  it('E31: a tool.end with status "cancelled" and a run.end with a new errorCode are stored with those values', async () => {
    await fresh();
    const tool = ev.find((e) => e.type === 'tool.end')!;
    const run = ev.find((e) => e.type === 'run.end')!;
    const r = await post([{ ...tool, status: 'cancelled' }, { ...run, status: 'error', errorCode: 'BRAND_NEW_CODE' }]);
    expect(r.rejected).toEqual([]);
    const rows = (await t.pool.query(`SELECT span_id, status, error_code FROM spans ORDER BY kind`)).rows;
    expect(rows).toEqual(expect.arrayContaining([{ span_id: tool.spanId, status: 'cancelled', error_code: null }, { span_id: run.spanId, status: 'error', error_code: 'BRAND_NEW_CODE' }]));
    const tooLong = await post([{ ...tool, status: 'x'.repeat(33) }]);
    expect(tooLong.rejected).toEqual([{ index: 0, code: 'INVALID_EVENT' }]);
  });

  it('edge cases: all-rejected batch; model.end without usage; usage without cost; one span from two keys of a project; an item over 64 KiB', async () => {
    await fresh();
    const all = await post([{ ...ev[0]!, projectId: 'x' }, { nope: true }]);
    expect(ack(all)).toEqual({ accepted: 0, rejected: [{ index: 0, code: 'PROJECT_MISMATCH' }, { index: 1, code: 'INVALID_EVENT' }], contentRejected: [], content: 'off' });
    const model = ev.find((e) => e.type === 'model.end' && e['usage'] && e['cost'])!;
    const { usage: _u, ...noUsage } = model;
    await post([noUsage]);
    expect(await counts(t.pool)).toEqual({ spans: 1, usage: 0 });
    await truncateAll(t.pool); await fresh();
    const { cost: _c, ...noCost } = model;
    await post([noCost]);
    expect((await t.pool.query('SELECT priced, cost_usd FROM usage')).rows).toEqual([{ priced: false, cost_usd: null }]);
    const second = await seedKey(t.pool, 'pa');
    await post([model], second.key);
    expect(await counts(t.pool)).toEqual({ spans: 1, usage: 1 });
    const big = await post([{ ...ev[0]!, pad: 'x'.repeat(70_000) }]);
    expect(big.rejected).toEqual([{ index: 0, code: 'TOO_LARGE' }]);
  });
});
