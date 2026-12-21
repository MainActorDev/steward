/** A4 (`/v1/events` half, Q4): another project's key can neither write events naming the first project (S6a) nor touch
 *  its rows by reusing its span ids (S6b): rows are keyed (project_id, span_id) and the project is always the key's. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeApp, type TestApp } from './helpers/app.ts';
import { batches, counts, genEvents, noLimit, postEvents, seedKey, type Ev } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const PA_ROWS = `SELECT md5(string_agg(concat_ws(',', span_id, trace_id, status, name, attrs::text, started_at, ended_at, received_at), '|' ORDER BY span_id COLLATE "C")) AS s,
  (SELECT md5(string_agg(concat_ws(',', span_id, model, input_tokens, output_tokens, cost_usd, priced, received_at), '|' ORDER BY span_id COLLATE "C")) FROM usage WHERE project_id = 'pa') AS u
  FROM spans WHERE project_id = 'pa'`;

describeDb('A4: cross-project writes through /v1/events', () => {
  let db: TestDb;
  let t: TestApp;
  let ev: Ev[];
  let pa: string;
  let pb: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    ev = await genEvents(10, 4, 'pa');
    pa = (await seedKey(t.pool, 'pa')).key;
    pb = (await seedKey(t.pool, 'pb')).key;
    for (const b of batches(ev)) expect((await postEvents(t.app, pa, b)).statusCode).toBe(200);
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('S6a: events naming project pa, sent with pb\'s key, are all rejected PROJECT_MISMATCH; nothing is written', async () => {
    const before = (await t.pool.query(PA_ROWS)).rows[0];
    const r = await postEvents(t.app, pb, ev.slice(0, 100));
    expect(r.statusCode).toBe(200);
    expect(r.json().accepted).toBe(0);
    expect(r.json().rejected).toEqual(ev.slice(0, 100).map((_, index) => ({ index, code: 'PROJECT_MISMATCH' })));
    expect((await t.pool.query(PA_ROWS)).rows[0]).toEqual(before);
    expect(await counts(t.pool, 'pb')).toEqual({ spans: 0, usage: 0 });
  });

  it('S6b: pb\'s own events reusing pa\'s span ids never touch pa\'s rows; they land in pb', async () => {
    const before = (await t.pool.query(PA_ROWS)).rows[0];
    const reused = ev.map((e) => ({ ...e, projectId: 'pb', name: 'overwritten', ...(e.type.endsWith('.end') ? { status: 'error', errorCode: 'X' } : {}) }));
    for (const b of batches(reused)) {
      const r = await postEvents(t.app, pb, b);
      expect(r.json().rejected).toEqual([]);
    }
    expect((await t.pool.query(PA_ROWS)).rows[0]).toEqual(before);
    expect(await counts(t.pool, 'pb')).toEqual(await counts(t.pool, 'pa'));
    expect((await t.pool.query(`SELECT DISTINCT name FROM spans WHERE project_id = 'pb'`)).rows).toEqual([{ name: 'overwritten' }]);
  });

  // stage 4.2 (§12.2 done-when 9): content naming pa, and pb's content reusing pa's span ids, leave pa's content alone
  it('content: items naming pa sent with pb\'s key → PROJECT_MISMATCH; pb\'s items on pa\'s span ids land in pb', async () => {
    await t.pool.query(`UPDATE projects SET content_enabled = true WHERE id IN ('pa', 'pb')`);
    const span = ev.find((e) => e.type === 'model.end')!;
    const own = { v: 1, type: 'content', ts: Date.now(), projectId: 'pa', traceId: span.traceId, spanId: span.spanId, runId: span.runId, kind: 'model.output', seq: 0, role: 'assistant', text: 'pa text', bytes: 7, truncated: false, redactions: 0, sanitized: 0 };
    expect((await t.app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${pa}` }, payload: JSON.stringify({ events: [], content: [own] }) })).json().contentRejected).toEqual([]);
    const CONTENT = `SELECT project_id, span_id, kind, seq, text, received_at FROM content ORDER BY project_id, span_id`;
    const before = (await t.pool.query(CONTENT)).rows;
    const asPb = (o: Record<string, unknown>) => t.app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${pb}` }, payload: JSON.stringify({ events: [], content: [o] }) });
    expect((await asPb({ ...own, text: 'overwritten' })).json().contentRejected).toEqual([{ index: 0, code: 'PROJECT_MISMATCH' }]);
    expect((await t.pool.query(CONTENT)).rows).toEqual(before);
    expect((await asPb({ ...own, projectId: 'pb', text: 'pb text' })).json().contentRejected).toEqual([]);
    const after = (await t.pool.query(CONTENT)).rows;
    expect(after.filter((r) => r.project_id === 'pa')).toEqual(before);
    expect(after.filter((r) => r.project_id === 'pb').map((r) => [r.span_id, r.text])).toEqual([[span.spanId, 'pb text']]);
  });
});
