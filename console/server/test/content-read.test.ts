/** Reading a span's content (phase-4 plan §12.2 done-when 5, K16, K17): every state produced from real rows — shown,
 *  shown while content is off now (D8), off, none, expired (by `received_at`, the Console's clock, never the app's
 *  `ts`), deleted by a run delete (also a sub-run's span), deleted by a session delete, purged (owner Q1) — paging that
 *  walks every item exactly once (200 items or 1 MiB per page), 404s, and text returned byte for byte as stored. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { id16, item, post, runStart, setContent, toolStart, type Env } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { ContentResponse } from '../src/read/schemas.ts';

describeDb('GET /api/projects/:id/spans/:spanId/content', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() }); });
  afterAll(async () => { await t.close(); await db.drop(); });

  let n = 0;
  const project = async (): Promise<{ p: string; key: string; e: Env }> => {
    const p = `rd${++n}`;
    const k = await seedKey(t.pool, p);
    await setContent(t.pool, p, true);
    return { p, key: k.key, e: { projectId: p } };
  };
  const read = async (p: string, span: string, cursor?: string) => {
    const r = await call(t.app, 'GET', `/api/projects/${p}/spans/${span}/content${cursor ? `?cursor=${cursor}` : ''}`);
    return { status: r.statusCode, body: r.statusCode === 200 ? ContentResponse.parse(r.json()) : r.json() };
  };

  it('shown (with the prefix), shown while off, off, none', async () => {
    const { p, key, e } = await project();
    const R = id16(1); const M = id16(2); const M2 = id16(3);
    await post(t.app, key, [runStart(e, R), { ...toolStart(e, M, R), type: 'model.start', name: 'model', requestedModel: 'm', hop: 0 }, { ...toolStart(e, M2, R), type: 'model.start', name: 'model', requestedModel: 'm', hop: 1 }], [
      item(e, M, R, { kind: 'model.input', seq: 1, role: 'user', text: 'question' }),
      item(e, M, R, { kind: 'model.input.prefix', seq: 0, role: undefined, text: '', prefixCount: 12, prefixSpanId: id16(9), prefixRunId: id16(8) }),
    ]);
    const shown = await read(p, M);
    expect(shown.body).toMatchObject({ state: 'shown', contentEnabled: true, prefix: { count: 12, spanId: id16(9), runId: id16(8) } });
    expect(shown.body.items.map((i: { kind: string; seq: number }) => `${i.kind}:${i.seq}`)).toEqual(['model.input:1', 'model.input.prefix:0']);
    expect((await read(p, M2)).body).toMatchObject({ state: 'none', items: [] });
    await setContent(t.pool, p, false);
    expect((await read(p, M)).body).toMatchObject({ state: 'shown', contentEnabled: false });
    expect((await read(p, M2)).body).toMatchObject({ state: 'off', items: [] });
  });

  it('expired by received_at (the Console\'s clock), not by the app\'s ts', async () => {
    const { p, key, e } = await project();
    await post(t.app, key, [runStart({ ...e, ts: Date.now() - 400 * 86_400_000 }, id16(1))]); // app clock far behind, received now
    expect((await read(p, id16(1))).body.state).toBe('none');
    await post(t.app, key, [runStart(e, id16(2))]);
    await t.pool.query(`UPDATE spans SET received_at = now() - interval '31 days' WHERE project_id = $1 AND span_id = $2`, [p, id16(2)]);
    expect((await read(p, id16(2))).body.state).toBe('expired');
  });

  it('deleted by a run delete (also a sub-run\'s span), by a session delete; purged by the project-wide delete', async () => {
    const { p, key } = await project();
    const e: Env = { projectId: p, sessionId: 's1', ts: Date.now() - 60_000 };
    const R = id16(1); const T = id16(2); const C = id16(3); const CM = id16(4);
    await post(t.app, key, [runStart(e, R), toolStart(e, T, R), runStart(e, C, T), { ...toolStart(e, CM, C), type: 'model.start', name: 'model', requestedModel: 'm', hop: 0 }], [item(e, CM, C)]);
    expect((await call(t.app, 'DELETE', `/api/projects/${p}/runs/${R}/content`, { body: { confirm: R } })).statusCode).toBe(200);
    expect((await read(p, CM)).body).toMatchObject({ state: 'deleted', items: [], deleted: { by: 'local (logins off)', scope: 'run' } });
    // a session delete: a run of the session never deleted by run
    const S = id16(10); const SM = id16(11);
    await post(t.app, key, [runStart({ ...e, sessionId: 's2' }, S), { ...toolStart({ ...e, sessionId: 's2' }, SM, S), type: 'model.start', name: 'model', requestedModel: 'm', hop: 0 }], [item({ ...e, sessionId: 's2' }, SM, S)]);
    await call(t.app, 'DELETE', `/api/projects/${p}/sessions/s2/content`, { body: { confirm: 's2' } });
    await t.pool.query(`DELETE FROM content_tombstones WHERE project_id = $1 AND run_id = $2`, [p, S]); // the session tombstone alone decides
    expect((await read(p, SM)).body).toMatchObject({ state: 'deleted', deleted: { scope: 'session' } });
    // purge
    const P = id16(20); const PM = id16(21);
    await post(t.app, key, [runStart(e, P), { ...toolStart(e, PM, P), type: 'model.start', name: 'model', requestedModel: 'm', hop: 0 }], [item(e, PM, P)]);
    expect((await call(t.app, 'DELETE', `/api/projects/${p}/content`, { body: { confirm: p } })).json()).toMatchObject({ items: 1, runs: 1 });
    expect((await read(p, PM)).body).toMatchObject({ state: 'purged', deleted: { scope: 'project' } });
  });

  it('paging walks every item once (200 items per page; 1 MiB of text per page); text byte for byte', async () => {
    const { p, key, e } = await project();
    const M = id16(5);
    const many = Array.from({ length: 450 }, (_, i) => item(e, M, id16(1), { kind: 'model.input', seq: i, role: 'user', text: `m${i} \u00e9\u{1F600}\r\n` }));
    for (let i = 0; i < many.length; i += 150) expect((await post(t.app, key, [], many.slice(i, i + 150))).json().contentRejected).toEqual([]);
    await post(t.app, key, [runStart(e, id16(1)), { ...toolStart(e, M, id16(1)), type: 'model.start', name: 'model', requestedModel: 'm', hop: 0 }]);
    const seen: number[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const r = await read(p, M, cursor);
      expect(r.status).toBe(200);
      for (const it of r.body.items) { seen.push(it.seq); expect(it.text).toBe(`m${it.seq} \u00e9\u{1F600}\r\n`); }
      cursor = r.body.next ?? undefined;
      pages += 1;
    } while (cursor && pages < 60);
    expect(pages).toBe(3);
    expect(seen).toEqual(Array.from({ length: 450 }, (_, i) => i));

    const B = id16(6);
    const big = Array.from({ length: 40 }, (_, i) => item(e, B, id16(1), { kind: 'tool.result', seq: i, text: `${i}:${'y'.repeat(60_000)}` }));
    for (const b of big) await post(t.app, key, [], [b]);
    await post(t.app, key, [{ ...toolStart(e, B, id16(1)) }]);
    const got: number[] = [];
    cursor = undefined; pages = 0;
    do {
      const r = await read(p, B, cursor);
      expect(r.body.items.reduce((s: number, i: { storedBytes: number }) => s + i.storedBytes, 0)).toBeLessThanOrEqual(1024 * 1024);
      got.push(...r.body.items.map((i: { seq: number }) => i.seq));
      cursor = r.body.next ?? undefined;
      pages += 1;
    } while (cursor && pages < 60);
    expect(got).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(pages).toBeGreaterThanOrEqual(3);
  });

  it('unknown span → 404; another project\'s span id → 404; a cursor of another list → 400 INVALID_CURSOR', async () => {
    const a = await project();
    const b = await project();
    await post(t.app, b.key, [runStart(b.e, id16(1))], [item(b.e, id16(1), id16(1), { text: 'B only' })]);
    expect((await read(a.p, id16(1))).status).toBe(404);
    expect((await read(a.p, id16(77))).status).toBe(404);
    expect((await read(b.p, id16(1))).body.items[0].text).toBe('B only');
    const other = Buffer.from(JSON.stringify({ v: 1, k: 'runs', kind: 'x', seq: 0 })).toString('base64url');
    const r = await read(b.p, id16(1), other);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('INVALID_CURSOR');
  });
});
