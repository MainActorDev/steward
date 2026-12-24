/** The OTLP writer against Postgres (phase-9 plan D2, D3, D11, D17, r3 V3; p8, p10 shape, r3-q5; stage 9.2).
 *  - a batch stores spans + usage (priced from the table, `budgeted` false for non-Steward scope); a resend changes
 *    nothing; a native span with the same id is never overwritten (insert-only, p10);
 *  - children that arrive before their root wait under `otlp:<trace>` and move under the root when it arrives —
 *    spans, usage AND content (V3: "delete this run's content" then leaves 0 rows, r3-q5); a child after its root
 *    finds the committed root;
 *  - p8's forced race: the child's batch holds the project's `otlp:` lock while the root's batch waits; with the
 *    lock the late root still re-points the child (0 orphans).
 *  The 200 random interleavings and both-writer orders (p10) are in `otlp-root-race.test.ts` / `otlp-double-ingest.test.ts`. */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { createPool, tx } from '../src/db/pool.ts';
import { decodeJson } from '../src/otlp/decode-json.ts';
import { mapBatch } from '../src/otlp/map.ts';
import { writeOtlp, partialMessage, type RedactedContent } from '../src/otlp/write.ts';
import { setPrice } from '../src/prices/store.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const CAPS = { spansPerDay: 20_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 };
const KEY = { id: 'aaaaaaaaaaaaaaa1', projectId: 'pa' };
const NOW = new Date();
const T = 'ab'.repeat(16);
const ROOT = '00000000000000a1';
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);

type S = { id: string; parent?: string; attrs?: Record<string, unknown>; trace?: string };
const av = (v: unknown): unknown => (typeof v === 'number' ? (Number.isInteger(v) ? { intValue: v } : { doubleValue: v }) : typeof v === 'boolean' ? { boolValue: v } : { stringValue: String(v) });

function body(spans: S[], scope = 'app'): Buffer {
  return Buffer.from(JSON.stringify({ resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'svc' } }] }, scopeSpans: [{ scope: { name: scope }, spans: spans.map((s) => ({
    traceId: s.trace ?? T, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: s.parent ? 'child' : 'root',
    startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
    attributes: Object.entries(s.attrs ?? {}).map(([key, v]) => ({ key, value: av(v) })),
  })) }] }] }));
}

const MODEL = { 'gen_ai.operation.name': 'chat', 'gen_ai.response.model': 'gpt-x', 'gen_ai.usage.input_tokens': 1_000_000, 'gen_ai.usage.output_tokens': 0 };

async function send(pool: Pool, spans: S[], o: { scope?: string; content?: RedactedContent[]; client?: PoolClient } = {}) {
  const map = mapBatch(KEY.projectId, decodeJson(body(spans, o.scope)), new Date());
  const input = { map, caps: CAPS, content: o.content ?? null, contentDropped: 0, now: new Date() };
  return o.client ? writeOtlp(o.client, KEY, input) : tx(pool, (c) => writeOtlp(c, KEY, input));
}

describeDb('OTLP writer', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 6 });
    await pool.query(`INSERT INTO projects (id, name, content_enabled) VALUES ('pa', 'A', true)`);
    await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, 'pa', '\\x01', 'k', 'ingest', 'Ana')`, [KEY.id]);
    await setPrice(pool, 'gpt-x', { inputPerMTok: 2, outputPerMTok: 8 }, { userId: null, label: 'Ana' });
  }, 60_000);
  afterAll(async () => { await pool.end(); await db.drop(); });
  beforeEach(async () => { await pool.query(`TRUNCATE spans, usage, content, otlp_daily, ingest_rejections`); });

  const runOf = async (span: string): Promise<string> => (await pool.query(`SELECT run_id FROM spans WHERE span_id = $1`, [span])).rows[0].run_id;

  it('stores spans and priced usage (budgeted false); a resend changes nothing; counters count admitted spans', async () => {
    const r = await send(pool, [{ id: ROOT }, { id: '00000000000000b1', parent: ROOT, attrs: MODEL }]);
    expect([r.accepted, r.storedSpans, r.usageRows, r.runIds]).toEqual([2, 2, 1, [ROOT]]);
    const before = (await pool.query(`SELECT span_id, run_id, kind, attrs, received_at FROM spans ORDER BY span_id`)).rows;
    expect(before.map((x) => [x.span_id, x.run_id, x.kind])).toEqual([[ROOT, ROOT, 'run'], ['00000000000000b1', ROOT, 'model']]);
    expect(before[0].attrs).toMatchObject({ source: 'otlp', 'service.name': 'svc' });
    expect((await pool.query(`SELECT cost_usd::text, priced, budgeted, run_id FROM usage`)).rows).toEqual([{ cost_usd: '2', priced: true, budgeted: false, run_id: ROOT }]);
    expect((await send(pool, [{ id: ROOT }, { id: '00000000000000b1', parent: ROOT, attrs: MODEL }])).storedSpans).toBe(0);
    expect((await pool.query(`SELECT span_id, run_id, kind, attrs, received_at FROM spans ORDER BY span_id`)).rows).toEqual(before);
    expect((await pool.query(`SELECT spans::int FROM otlp_daily`)).rows).toEqual([{ spans: 4 }]);
  });

  it('insert-only (D3, p10): a native span with the same id keeps its attributes and cost', async () => {
    await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES ('pa', $1, $2, $1, 'run', 'native', 'ok', now(), now(), '{"native":true}')`, [ROOT, T]);
    await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts) VALUES ('pa', '00000000000000b1', $1, $2, 'gpt-x', 1, 0, 0, 1, 0.0012, true, now())`, [T, ROOT]);
    await send(pool, [{ id: ROOT }, { id: '00000000000000b1', parent: ROOT, attrs: MODEL }]);
    expect((await pool.query(`SELECT name, attrs FROM spans WHERE span_id = $1`, [ROOT])).rows).toEqual([{ name: 'native', attrs: { native: true } }]);
    expect((await pool.query(`SELECT cost_usd::text FROM usage`)).rows).toEqual([{ cost_usd: '0.0012' }]);
  });

  it('D2 + V3: early children wait under otlp:<trace> (spans, usage, content) and move under the late root; a later child finds it', async () => {
    const content: RedactedContent[] = [{ spanId: '00000000000000b1', kind: 'gen_ai.input.messages', seq: 0, text: 'hello', consoleRedactions: 0, truncated: false, bytes: 5 }];
    await send(pool, [{ id: '00000000000000b1', parent: ROOT, attrs: MODEL }], { content });
    expect(await runOf('00000000000000b1')).toBe(`otlp:${T}`);
    expect((await pool.query(`SELECT run_id FROM content`)).rows).toEqual([{ run_id: `otlp:${T}` }]);
    await send(pool, [{ id: ROOT }]);
    expect(await runOf('00000000000000b1')).toBe(ROOT);
    expect((await pool.query(`SELECT run_id FROM usage`)).rows).toEqual([{ run_id: ROOT }]);
    expect((await pool.query(`SELECT run_id FROM content`)).rows).toEqual([{ run_id: ROOT }]);
    await send(pool, [{ id: '00000000000000b2', parent: '00000000000000b1' }]);
    expect(await runOf('00000000000000b2')).toBe(ROOT);
    // r3-q5: "delete this run's content" reaches the early child's prompt
    await pool.query(`DELETE FROM content WHERE project_id = 'pa' AND run_id = $1`, [ROOT]);
    expect(Number((await pool.query(`SELECT count(*) AS n FROM content`)).rows[0].n)).toBe(0);
  });

  it('D2 ruling: with two roots a child follows its parent chain; only a span whose parent never arrives goes under the smallest root', async () => {
    const R1 = '00000000000000a1', R2 = '00000000000000a2', C = '00000000000000c1', G = '00000000000000c2', O = '00000000000000d1';
    await send(pool, [{ id: C, parent: R2, attrs: MODEL }, { id: G, parent: C }]); // R2's subtree before any root
    expect([await runOf(C), await runOf(G)]).toEqual([`otlp:${T}`, `otlp:${T}`]);
    await send(pool, [{ id: R1 }]); // a root arrives: the waiting spans go under it provisionally
    expect([await runOf(C), await runOf(G)]).toEqual([R1, R1]);
    await send(pool, [{ id: O, parent: '00000000000000ee' }]); // its parent never arrives
    expect(await runOf(O)).toBe(R1);
    await send(pool, [{ id: R2 }]); // C's parent: C and its descendants follow the chain, usage too
    expect([await runOf(C), await runOf(G), await runOf(O), await runOf(R1), await runOf(R2)]).toEqual([R2, R2, R1, R1, R2]);
    expect((await pool.query(`SELECT run_id FROM usage WHERE span_id = $1`, [C])).rows).toEqual([{ run_id: R2 }]);
    // a later child of G finds the chain through the committed parent
    await send(pool, [{ id: '00000000000000c3', parent: G }]);
    expect(await runOf('00000000000000c3')).toBe(R2);
  });

  it('Steward scope uses steward.run.id: no placeholder even before its root', async () => {
    await send(pool, [{ id: '00000000000000b1', parent: ROOT, attrs: { ...MODEL, 'steward.run.id': ROOT } }], { scope: 'steward' });
    expect(await runOf('00000000000000b1')).toBe(ROOT);
    expect((await pool.query(`SELECT budgeted FROM usage`)).rows).toEqual([{ budgeted: true }]);
  });

  it('p8 forced race: a child batch holding the otlp: lock commits first; the waiting root batch still re-points it (0 orphans)', async () => {
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query('BEGIN');
      await send(pool, [{ id: '00000000000000b1', parent: ROOT }], { client: a }); // holds the lock, placeholder child
      await b.query('BEGIN');
      const root = send(pool, [{ id: ROOT }], { client: b }); // waits on the lock
      await new Promise((r) => setTimeout(r, 200));
      await a.query('COMMIT');
      await root;
      await b.query('COMMIT');
    } finally { a.release(); b.release(); }
    expect(await runOf('00000000000000b1')).toBe(ROOT);
    expect(Number((await pool.query(`SELECT count(*) AS n FROM spans WHERE run_id LIKE 'otlp:%'`)).rows[0].n)).toBe(0);
  });

  it('rejections land hashed in ingest_rejections; the partial message names classes and counts only', async () => {
    const r = await send(pool, [{ id: 'zz' }, { id: ROOT }]);
    expect(r.accepted).toBe(1);
    expect((await pool.query(`SELECT code FROM ingest_rejections`)).rows).toEqual([{ code: 'INVALID_EVENT' }]);
    expect(partialMessage(r.rejected, CAPS)).toBe('1 spans rejected: invalid ids (1)');
    expect(partialMessage(new Map([['install cap', 3], ['project cap', 2]]), CAPS)).toBe('5 spans rejected: daily span limit reached for this Console (50,000); resets at 00:00 UTC: 3; daily span limit reached for this project (20,000): 2');
  });
});
