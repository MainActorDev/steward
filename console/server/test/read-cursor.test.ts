/** Opaque cursors (phase-3 plan P5, L7): round trip, canonical filter hash, refusals; and a row written through
 *  `/v1/events` with a sub-millisecond start is neither skipped nor repeated when a page boundary sits next to it. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, filterHash } from '../src/read/cursor.ts';
import { HttpProblem } from '../src/http/problem.ts';
import { RunsResponse } from '../src/read/schemas.ts';
import { instance, post, readFixture, type ReadFixture } from './helpers/read-fixture.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describe('cursor (P5)', () => {
  const f = filterHash({ status: ['ok'], agent: null, q: null });
  it('round-trips; microseconds are kept as a decimal string', () => {
    const c = encodeCursor({ k: 'runs', d: 'older', t: '1767225600123456', id: 'abc', f });
    expect(decodeCursor(c, 'runs', f)).toEqual({ v: 1, k: 'runs', d: 'older', t: '1767225600123456', id: 'abc', f });
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
  });
  it('the filter hash is canonical: key order does not matter, values do', () => {
    expect(filterHash({ a: 1, b: [2] })).toBe(filterHash({ b: [2], a: 1 }));
    expect(filterHash({ a: 1 })).not.toBe(filterHash({ a: 2 }));
    expect(filterHash({ a: 1 })).toHaveLength(16);
  });
  it.each([
    ['another list', encodeCursor({ k: 'sessions', d: 'older', t: '1', id: 'x', f })],
    ['other filters', encodeCursor({ k: 'runs', d: 'older', t: '1', id: 'x', f: '0000000000000000' })],
    ['not base64url JSON', 'bm90LWpzb24'],
    ['bad characters', 'a.b'],
    ['a millisecond float', Buffer.from(JSON.stringify({ v: 1, k: 'runs', d: 'older', t: '1.5', id: 'x', f })).toString('base64url')],
    ['an unknown direction', Buffer.from(JSON.stringify({ v: 1, k: 'runs', d: 'up', t: '1', id: 'x', f })).toString('base64url')],
    ['version 2', Buffer.from(JSON.stringify({ v: 2, k: 'runs', d: 'older', t: '1', id: 'x', f })).toString('base64url')],
  ])('%s → 400 INVALID_CURSOR', (_name, raw) => {
    try { decodeCursor(raw, 'runs', f); throw new Error('accepted'); } catch (err) {
      expect(err).toBeInstanceOf(HttpProblem);
      expect((err as HttpProblem).body).toMatchObject({ status: 400, code: 'INVALID_CURSOR' });
    }
  });
});

describeDb('cursor precision (L7): sub-millisecond starts through /v1/events', () => {
  let db: TestDb;
  let f: ReadFixture;
  beforeAll(async () => { db = await createTestDb(); f = await readFixture(db, 'us', { events: [], receivedAt: new Map() }); });
  afterAll(async () => { await f.close(); await db.drop(); });

  it('a run at .123456 and one at .123000 of the same millisecond: pages of 1 visit both, in both directions', async () => {
    const X = Math.floor(f.now.getTime() / 1000) * 1000 - 60_000;
    // A: ends at X+124 ms after 0.544 ms → started X+123.456 ms; B (smaller span id) starts at X+123 ms exactly
    const a = instance('tree', { i: 0xb, projectId: 'us', at: X }).filter((e) => e.type.startsWith('run.')).map((e) => (e.type === 'run.end' ? { ...e, ts: X + 124, ms: 0.544 } : { ...e, ts: X + 123 }));
    const b = instance('tree', { i: 0xa, projectId: 'us', at: X }).filter((e) => e.type.startsWith('run.')).map((e) => (e.type === 'run.end' ? { ...e, ts: X + 125, ms: 2 } : { ...e, ts: X + 123 }));
    const c = instance('tree', { i: 0xc, projectId: 'us', at: X - 5 }).filter((e) => e.type.startsWith('run.'));
    await post(f, f.key, [...a, ...b, ...c]);
    const us = (await f.pool.query(`SELECT span_id, to_char(started_at, 'SS.US') AS s FROM spans WHERE project_id = 'us' ORDER BY started_at DESC`)).rows;
    expect(us.map((r: { s: string }) => r.s.slice(-6))).toEqual(['123456', '123000', expect.any(String)]);
    expect(b[0]!.spanId < a[0]!.spanId).toBe(true);
    const page = async (q: string): Promise<RunsResponse> => RunsResponse.parse((await f.get(`/api/projects/us/runs?limit=1${q}`)).json());
    const p1 = await page('');
    const p2 = await page(`&cursor=${p1.next}`);
    const p3 = await page(`&cursor=${p2.next}`);
    expect([p1, p2, p3].map((p) => p.runs[0]!.runId)).toEqual([a[0]!.spanId, b[0]!.spanId, c[0]!.spanId]);
    expect(p3.next).toBeNull();
    const back2 = await page(`&cursor=${p3.prev}`);
    const back1 = await page(`&cursor=${back2.prev}`);
    expect([back1, back2].map((p) => p.runs[0]!.runId)).toEqual([a[0]!.spanId, b[0]!.spanId]);
    expect(back1.prev).toBeNull();
  });
});
