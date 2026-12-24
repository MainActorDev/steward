/** OTLP content and sessions through the real route (phase-9 plan D2/V3, §5.1 D6; r3-q5, r4-a (3); stage 9.2).
 *  - r3-q5: content switch on, an early child carrying `gen_ai.input.messages` arrives before its root; after the root,
 *    the released "delete this run's content" removes the child's prompt too (0 rows); with the switch off the prompt
 *    is dropped and counted, never stored, never in `spans.attrs`.
 *  - r4-a (3): a non-Steward `session.id = eval:x` is stored as `otlp:eval:x` and the run is in the production runs
 *    list, its session page opens; a Steward-scope `eval:x` stays an eval run (hidden from production lists); 300-char
 *    and 300-emoji `eval:` ids store 256 code points and are listed. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { call, makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const T = 'ab'.repeat(16);
const ROOT = '00000000000000a1';
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);

function body(spans: { id: string; parent?: string; trace?: string; attrs?: Record<string, string | number> }[], scope = 'app'): string {
  return JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: scope }, spans: spans.map((s) => ({
    traceId: s.trace ?? T, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: 'op', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
    attributes: Object.entries(s.attrs ?? {}).map(([key, v]) => ({ key, value: typeof v === 'number' ? { intValue: v } : { stringValue: v } })),
  })) }] }] });
}

describeDb('OTLP content and sessions through the route', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => { await truncateAll(t.pool); key = (await seedKey(t.pool, 'pa')).key; });

  const send = async (b: string): Promise<void> => {
    const r = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: b });
    expect([r.statusCode, r.body]).toEqual([200, '{}']);
  };
  const n = async (sql: string): Promise<number> => Number((await t.pool.query(sql)).rows[0].n);

  it('r3-q5: an early child\'s prompt moves with the late root; "delete this run\'s content" leaves 0 rows', async () => {
    await t.pool.query(`UPDATE projects SET content_enabled = true WHERE id = 'pa'`);
    await send(body([{ id: '00000000000000b1', parent: ROOT, attrs: { 'gen_ai.input.messages': '[{"role":"user","content":"hello"}]' } }]));
    expect((await t.pool.query(`SELECT run_id, kind, text FROM content`)).rows).toEqual([{ run_id: `otlp:${T}`, kind: 'gen_ai.input.messages', text: '[{"role":"user","content":"hello"}]' }]);
    expect(await n(`SELECT count(*) AS n FROM spans WHERE attrs::text LIKE '%hello%'`)).toBe(0);
    await send(body([{ id: ROOT }]));
    expect((await t.pool.query(`SELECT run_id FROM content`)).rows).toEqual([{ run_id: ROOT }]);
    const d = await call(t.app, 'DELETE', `/api/projects/pa/runs/${ROOT}/content`, { body: { confirm: ROOT } });
    expect(d.statusCode).toBe(200);
    expect(await n(`SELECT count(*) AS n FROM content`)).toBe(0);
  });

  it('owner\'s ruling, late smaller root (through the route): orphans under a bigger root move to it with their descendants, usage and content', async () => {
    await t.pool.query(`UPDATE projects SET content_enabled = true WHERE id = 'pa'`);
    const BIG = '00000000000000f1', SMALL = '00000000000000a0', ORPHAN = '00000000000000c1', KID = '00000000000000c2', CHILD_OF_BIG = '00000000000000d1';
    const model = { 'gen_ai.operation.name': 'chat', 'gen_ai.response.model': 'm', 'gen_ai.input.messages': 'orphan prompt', 'gen_ai.usage.input_tokens': 5 };
    await send(body([{ id: BIG }, { id: ORPHAN, parent: '00000000000000ee', attrs: model }, { id: KID, parent: ORPHAN }, { id: CHILD_OF_BIG, parent: BIG }]));
    const runs = async () => Object.fromEntries((await t.pool.query(`SELECT span_id, run_id FROM spans ORDER BY span_id`)).rows.map((x) => [x.span_id, x.run_id]));
    expect(await runs()).toEqual({ [BIG]: BIG, [ORPHAN]: BIG, [KID]: BIG, [CHILD_OF_BIG]: BIG });
    await send(body([{ id: SMALL }]));
    // the orphan and its descendant follow the smallest root; a child whose parent is the big root stays with it
    expect(await runs()).toEqual({ [SMALL]: SMALL, [BIG]: BIG, [ORPHAN]: SMALL, [KID]: SMALL, [CHILD_OF_BIG]: BIG });
    expect((await t.pool.query(`SELECT span_id, run_id FROM usage`)).rows).toEqual([{ span_id: ORPHAN, run_id: SMALL }]);
    expect((await t.pool.query(`SELECT span_id, run_id FROM content`)).rows).toEqual([{ span_id: ORPHAN, run_id: SMALL }]);
    // a later, bigger root moves nothing
    await send(body([{ id: '00000000000000f9' }]));
    expect((await runs())[ORPHAN]).toBe(SMALL);
  });

  it('content switch off: the prompt is dropped and counted, never stored', async () => {
    await send(body([{ id: ROOT, attrs: { 'gen_ai.input.messages': 'secret prompt', 'gen_ai.output.messages': 'answer' } }]));
    expect(await n(`SELECT count(*) AS n FROM content`)).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM spans WHERE attrs::text LIKE '%secret prompt%'`)).toBe(0);
    expect(await n(`SELECT content_dropped AS n FROM otlp_daily`)).toBe(2);
  });

  it('r4-a (3): non-Steward eval: sessions are prefixed and production-visible; Steward-scope eval: runs stay eval runs', async () => {
    await send(body([{ id: ROOT, attrs: { 'session.id': 'eval:x' } }]));
    await send(body([{ id: '00000000000000a2', trace: 'cd'.repeat(16), attrs: { 'session.id': 'eval:x', 'gen_ai.operation.name': 'invoke_agent' } }], 'steward'));
    const runs = JSON.parse((await call(t.app, 'GET', '/api/projects/pa/runs')).body) as { runs: { sessionId?: string | null }[] };
    expect(runs.runs.map((r) => r.sessionId)).toEqual(['otlp:eval:x']);
    const page = await call(t.app, 'GET', `/api/projects/pa/sessions/${encodeURIComponent('otlp:eval:x')}`);
    expect(page.statusCode).toBe(200);
    expect(await n(`SELECT count(*) AS n FROM spans WHERE session_id = 'eval:x'`)).toBe(1);
  });

  it('r4-a (3): 300-character and 300-emoji eval: ids store 256 code points (distinct, with the hash) and are listed', async () => {
    const long = `eval:${'x'.repeat(295)}`;
    const emoji = `eval:${'😀'.repeat(295)}`;
    await send(body([{ id: ROOT, attrs: { 'session.id': long } }, { id: '00000000000000a2', trace: 'cd'.repeat(16), attrs: { 'session.id': emoji } }]));
    const stored = (await t.pool.query<{ session_id: string }>(`SELECT session_id FROM spans ORDER BY span_id`)).rows.map((r) => r.session_id);
    expect(stored.map((s) => [...s].length)).toEqual([256, 256]);
    expect(stored.every((s) => s.startsWith('otlp:eval:') && /~[0-9a-f]{16}$/.test(s))).toBe(true);
    const list = JSON.parse((await call(t.app, 'GET', '/api/projects/pa/sessions')).body) as { sessions: { id?: string; sessionId?: string }[] };
    expect(list.sessions.map((s) => s.sessionId ?? s.id).sort()).toEqual([...stored].sort());
  });
});
