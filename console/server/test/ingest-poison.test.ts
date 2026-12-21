/** Stage 4.0b (plan phase 4 §10b.2-2, D17, N1, N6): one event holding U+0000 or an unpaired surrogate never fails a
 *  batch. Through the real route and PostgreSQL:
 *  - a poisoned IDENTITY field (envelope ids, `type`, `v`, `sessionId`, `agent.*`, `served.*`, `name`, `tool`,
 *    `invocationId`, `workflowId`, `requestedModel`, `status`, `errorCode`) or a poisoned KEY → 200, that item
 *    rejected `INVALID_EVENT`, one `ingest_rejections` row by hash, a resend raises `rejected_total` by 0;
 *  - poisoned FREE TEXT (`decisions[0].reason`, `stopReason`, an extra attribute value, an unknown type's value) → 200,
 *    nothing rejected, stored with U+FFFD, the ingest metrics' `sanitized` +1; a `model.end` keeps its usage and cost;
 *  - a batch [poisoned, 50 valid] → 200, index 0 rejected, 50/50 stored; a poisoned exporter block is ignored;
 *  - emoji (paired surrogates) and the six characters `\u0000` (text, not a NUL) are stored unchanged;
 *  - no `ingest write failed` line in any case.
 *  Every case uses a FRESH key, and the app keeps the real per-key bucket (20/s, burst 40): a 429 fails the test, it is
 *  never counted as a refusal (N6). p7's 40 single-field cases (19 event fields + the exporter block, NUL and lone
 *  surrogate) are all here, the lone surrogate both as a high and as a low one. */

import { randomBytes } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { SystemResponse } from '../src/read/schemas.ts';
import { call, login, seedUser, testConfig, type TestApp } from './helpers/app.ts';
import { postEvents, seedKey, ack } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const P = 'pz';
const CHARS = [['NUL', '\u0000'], ['high surrogate', '\uD800'], ['low surrogate', '\uDC00']] as const;
const hex = (n: number): string => randomBytes(n / 2).toString('hex');
type Obj = Record<string, unknown>;
const base = (): Obj => ({ v: 1, ts: Date.now(), projectId: P, traceId: hex(32), spanId: hex(16), runId: hex(16) });
const T: Record<string, () => Obj> = {
  'run.start': () => ({ ...base(), parentSpanId: hex(16), type: 'run.start', name: 'agent.run', sessionId: 'sess_1', agent: { id: 'writer', version: '1' }, extraField: 'e' }),
  'run.end': () => ({ ...base(), type: 'run.end', name: 'agent.run', status: 'ok', hops: 1, ms: 5, stopReason: 'stop', errorCode: 'E_X' }),
  'model.end': () => ({ ...base(), type: 'model.end', name: 'model.call', hop: 0, requestedModel: 'm', status: 'ok', ms: 2,
    served: { model: 'm', kind: 'k', modelId: 'id', provider: 'p' }, usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 },
    cost: { usd: 0.0125, priced: true }, decisions: [{ hook: 'h', action: 'allow', reason: 'r' }] }),
  'tool.end': () => ({ ...base(), type: 'tool.end', name: 'tool.call', hop: 0, tool: 'read', invocationId: 'c1', status: 'ok', argBytes: 1, resultBytes: 1, ms: 1 }),
  'workflow.start': () => ({ ...base(), type: 'workflow.start', name: 'wf', workflowId: 'wf1' }),
  'x.unknown': () => ({ ...base(), type: 'x.unknown', note: 'n', nested: { deep: { list: ['a', 'b'] } } }),
};

/** puts `a<ch>b` at `path` (dots; a number is an array index); `key:` paths add a key holding `ch` instead */
function poison(o: Obj, path: string, ch: string): Obj {
  const keyAt = path.startsWith('key:');
  const ks = (keyAt ? path.slice(4) : path).split('.').filter((k) => k !== '');
  let t = o as Obj;
  for (const k of keyAt ? ks : ks.slice(0, -1)) t = t[k] as Obj;
  if (keyAt) { t[`k${ch}`] = 'x'; return o; }
  const last = ks.at(-1)!;
  t[last] = last === 'type' ? `${String(t[last])}${ch}` : last === 'v' ? `1${ch}` : `a${ch}b`;
  return o;
}

/** identity fields and keys: the item is refused alone (the `p7` mark: one of p7's 40 cases) */
const IDENTITY_CASES: Array<[type: string, path: string, p7?: true]> = [
  ['run.start', 'name', true], ['run.start', 'sessionId', true], ['run.start', 'agent.id', true], ['run.start', 'agent.version', true],
  ['run.start', 'key:', true], ['run.start', 'type'], ['run.start', 'v'], ['run.start', 'projectId'], ['run.start', 'traceId'],
  ['run.start', 'spanId'], ['run.start', 'parentSpanId'], ['run.start', 'runId'],
  ['run.end', 'status', true], ['run.end', 'errorCode', true],
  ['model.end', 'requestedModel', true], ['model.end', 'served.model', true], ['model.end', 'served.provider', true],
  ['model.end', 'served.modelId', true], ['model.end', 'served.kind'], ['model.end', 'key:decisions.0'],
  ['tool.end', 'tool', true], ['tool.end', 'invocationId', true],
  ['workflow.start', 'workflowId', true],
  ['x.unknown', 'type', true], ['x.unknown', 'key:nested.deep'],
];
/** free text: sanitised and stored; `read` gives the stored value back */
const FREE_CASES: Array<[type: string, path: string, read: string, p7?: true]> = [
  ['run.start', 'extraField', `SELECT attrs->>'extraField' AS v FROM spans WHERE span_id = $1`, true],
  ['run.end', 'stopReason', `SELECT attrs->>'stopReason' AS v FROM spans WHERE span_id = $1`, true],
  ['model.end', 'decisions.0.reason', `SELECT attrs->'decisions'->0->>'reason' AS v FROM spans WHERE span_id = $1`, true],
  ['model.end', 'decisions.0.hook', `SELECT attrs->'decisions'->0->>'hook' AS v FROM spans WHERE span_id = $1`],
  ['x.unknown', 'note', `SELECT raw->>'note' AS v FROM unknown_events WHERE raw->>'spanId' = $1`, true],
  ['x.unknown', 'nested.deep.list.1', `SELECT raw->'nested'->'deep'->'list'->>1 AS v FROM unknown_events WHERE raw->>'spanId' = $1`],
];

describeDb('ingest: poisoned items (NUL, unpaired surrogates) never fail a batch (0.1.1, D17)', () => {
  let db: TestDb;
  let t: TestApp;
  const lines: string[] = [];
  beforeAll(async () => {
    db = await createTestDb();
    const pool = createPool(db.url, { max: 5 });
    // the real per-key bucket on the real clock (no `ingestBucket`): a fresh key per case is what keeps 429 away (N6)
    const app = buildApp({ config: testConfig(db, { logLevel: 'warn' }), pool, logStream: { write: (l) => { lines.push(l); } } });
    await app.ready();
    t = { app, pool, close: async () => { await app.close(); await pool.end(); } };
  });
  afterAll(async () => {
    expect(lines.join('')).not.toContain('ingest write failed');
    await t.close(); await db.drop();
  });

  /** one post; a 429 fails the test (it is never counted as a refusal) */
  const post = async (key: string, events: unknown[], exporter?: unknown): Promise<LightMyRequestResponse> => {
    const r = await postEvents(t.app, key, events, exporter === undefined ? {} : { exporter });
    expect(r.statusCode, `429 means the test shared a key without pacing: ${r.body}`).not.toBe(429);
    return r;
  };
  const one = async <T = number>(sql: string, args: unknown[] = []): Promise<T> => (await t.pool.query(sql, args)).rows[0]?.v as T;
  const sanitizedTotal = (): number => t.app.ingestMetrics.summary().total.sanitized;
  let sanitizedCases = 0;

  describe('identity fields and keys: that item alone is refused INVALID_EVENT', () => {
    for (const [type, path, p7] of IDENTITY_CASES) {
      for (const [label, ch] of CHARS) {
        it(`${type} ${path || 'key'} with a ${label}${p7 ? ' (p7)' : ''}`, async () => {
          const { key, keyId } = await seedKey(t.pool, P);
          const ev = poison(T[type]!(), path, ch);
          const rows = `SELECT (SELECT count(*) FROM spans WHERE project_id = $1)::int AS s, (SELECT count(*) FROM usage WHERE project_id = $1)::int AS u`;
          const stored = (await t.pool.query(rows, [P])).rows[0];
          const before = sanitizedTotal();
          const r = await post(key, [ev]);
          expect(r.statusCode, r.body).toBe(200);
          expect(ack(r.json())).toEqual({ accepted: 0, rejected: [{ index: 0, code: 'INVALID_EVENT' }], contentRejected: [], content: 'off' });
          expect(await one(`SELECT count(*)::int AS v FROM ingest_rejections WHERE key_id = $1 AND code = 'INVALID_EVENT'`, [keyId])).toBe(1);
          expect(await one(`SELECT rejected_total::int AS v FROM project_keys WHERE id = $1`, [keyId])).toBe(1);
          expect((await t.pool.query(rows, [P])).rows[0]).toEqual(stored);
          expect(await one(`SELECT count(*)::int AS v FROM unknown_events WHERE key_id = $1`, [keyId])).toBe(0);
          // a resend: the same hash, so rejected_total grows by 0
          const again = await post(key, [ev]);
          expect(ack(again.json())).toEqual({ accepted: 0, rejected: [{ index: 0, code: 'INVALID_EVENT' }], contentRejected: [], content: 'off' });
          expect(await one(`SELECT rejected_total::int AS v FROM project_keys WHERE id = $1`, [keyId])).toBe(1);
          expect(sanitizedTotal()).toBe(before);
        });
      }
    }
  });

  describe('free text: stored with U+FFFD and counted as sanitized', () => {
    for (const [type, path, read, p7] of FREE_CASES) {
      for (const [label, ch] of CHARS) {
        it(`${type} ${path} with a ${label}${p7 ? ' (p7)' : ''}`, async () => {
          const { key, keyId } = await seedKey(t.pool, P);
          const ev = poison(T[type]!(), path, ch);
          const before = sanitizedTotal();
          const r = await post(key, [ev]);
          expect(r.statusCode, r.body).toBe(200);
          expect(ack(r.json())).toEqual({ accepted: 1, rejected: [], contentRejected: [], content: 'off' });
          expect(await one<string>(read, [ev['spanId']])).toBe('a\uFFFDb');
          expect(await one(`SELECT rejected_total::int AS v FROM project_keys WHERE id = $1`, [keyId])).toBe(0);
          expect(sanitizedTotal()).toBe(before + 1);
          sanitizedCases++;
        });
      }
    }

    it('a model.end whose decisions[0].reason holds a lone surrogate (a sliced emoji) keeps its span and its usage row with cost (N1)', async () => {
      const { key } = await seedKey(t.pool, P);
      const ev = T['model.end']!();
      (ev['decisions'] as Obj[])[0]!['reason'] = `blocked: ${'\uD83D\uDE00'.repeat(3).slice(0, 5)}`;
      const r = await post(key, [ev]);
      expect(ack(r.json())).toEqual({ accepted: 1, rejected: [], contentRejected: [], content: 'off' });
      const s = (await t.pool.query(`SELECT kind, status, attrs->'decisions'->0->>'reason' AS reason FROM spans WHERE project_id = $1 AND span_id = $2`, [P, ev['spanId']])).rows;
      expect(s).toEqual([{ kind: 'model', status: 'ok', reason: `blocked: ${'\uD83D\uDE00'.repeat(2)}\uFFFD` }]);
      const u = (await t.pool.query(`SELECT model, input_tokens::int AS i, output_tokens::int AS o, cost_usd::float8 AS usd, priced FROM usage WHERE project_id = $1 AND span_id = $2`, [P, ev['spanId']])).rows;
      expect(u).toEqual([{ model: 'm', i: 10, o: 5, usd: 0.0125, priced: true }]);
      sanitizedCases++;
    });
  });

  it('a batch [poisoned, 50 valid] → 200, index 0 refused INVALID_EVENT, 50/50 stored', async () => {
    const { key } = await seedKey(t.pool, P);
    const good = Array.from({ length: 50 }, () => T['run.start']!());
    const r = await post(key, [poison(T['tool.end']!(), 'tool', '\u0000'), ...good]);
    expect(r.statusCode, r.body).toBe(200);
    expect(ack(r.json())).toEqual({ accepted: 50, rejected: [{ index: 0, code: 'INVALID_EVENT' }], contentRejected: [], content: 'off' });
    expect(await one(`SELECT count(*)::int AS v FROM spans WHERE project_id = $1 AND span_id = ANY($2::text[])`, [P, good.map((g) => g['spanId'])])).toBe(50);
  });

  it('an item nested too deep to serialise is refused alone (0.1.0 answered 500, which the exporter retries forever)', async () => {
    const { key } = await seedKey(t.pool, P);
    const good = T['run.start']!();
    const raw = `{"events":[{"v":1,"type":"x.deep","projectId":"${P}","d":${'['.repeat(20_000)}${']'.repeat(20_000)}},${JSON.stringify(good)}]}`;
    const r = await postEvents(t.app, key, [], { raw });
    expect(r.statusCode, r.body).toBe(200);
    expect(ack(r.json())).toEqual({ accepted: 1, rejected: [{ index: 0, code: 'INVALID_EVENT' }], contentRejected: [], content: 'off' });
    expect(await one(`SELECT count(*)::int AS v FROM spans WHERE project_id = $1 AND span_id = $2`, [P, good['spanId']])).toBe(1);
  });

  describe('a poisoned exporter block is ignored: the events are stored, exporter_stats unchanged (p7)', () => {
    const block = { dropped: 3, rejected: 1, sdkVersion: '0.9.0', instanceId: 'inst1' };
    for (const [label, ch] of CHARS) {
      for (const where of ['sdkVersion', 'a key'] as const) {
        it(`${where} with a ${label}`, async () => {
          const { key, keyId } = await seedKey(t.pool, P);
          expect((await post(key, [T['run.start']!()], block)).statusCode).toBe(200);
          const stats = await one<Obj>(`SELECT exporter_stats AS v FROM project_keys WHERE id = $1`, [keyId]);
          expect(stats['inst1']).toMatchObject({ dropped: 3, rejected: 1, sdkVersion: '0.9.0' });
          const bad = where === 'sdkVersion' ? { ...block, dropped: 9, sdkVersion: `0.9${ch}` } : { ...block, dropped: 9, [`x${ch}`]: 1 };
          const ev = T['run.start']!();
          const r = await post(key, [ev], bad);
          expect(r.statusCode, r.body).toBe(200);
          expect(ack(r.json())).toEqual({ accepted: 1, rejected: [], contentRejected: [], content: 'off' });
          expect(await one(`SELECT count(*)::int AS v FROM spans WHERE project_id = $1 AND span_id = $2`, [P, ev['spanId']])).toBe(1);
          expect(await one<Obj>(`SELECT exporter_stats AS v FROM project_keys WHERE id = $1`, [keyId])).toEqual(stats);
        });
      }
    }
  });

  it('paired surrogates (emoji) and the six characters \\u0000 (text, not a NUL) are accepted unchanged, in identity fields and free text', async () => {
    const { key, keyId } = await seedKey(t.pool, P);
    const emoji = 'run \uD83D\uDE00 \uD83C\uDF89';
    const text = 'a\\u0000b';
    expect(text).toHaveLength(8);
    const ev: Obj = { ...T['run.start']!(), name: emoji, sessionId: text, extraField: `${emoji} ${text}`, [`k${emoji}`]: text };
    const before = sanitizedTotal();
    const r = await post(key, [ev]);
    expect(ack(r.json())).toEqual({ accepted: 1, rejected: [], contentRejected: [], content: 'off' });
    const row = (await t.pool.query(`SELECT name, session_id, attrs FROM spans WHERE project_id = $1 AND span_id = $2`, [P, ev['spanId']])).rows[0];
    expect(row.name).toBe(emoji);
    expect(row.session_id).toBe(text);
    expect(row.attrs['extraField']).toBe(`${emoji} ${text}`);
    expect(row.attrs[`k${emoji}`]).toBe(text);
    expect(await one(`SELECT rejected_total::int AS v FROM project_keys WHERE id = $1`, [keyId])).toBe(0);
    expect(sanitizedTotal()).toBe(before);
  });

  it('the System page shows the sanitized count (window and since start)', async () => {
    expect(sanitizedCases).toBe(FREE_CASES.length * CHARS.length + 1);
    await seedUser(t.pool, { email: 'm@example.com' });
    const r = await call(t.app, 'GET', '/api/system', { cookie: await login(t.app, 'm@example.com') });
    expect(r.statusCode, r.body).toBe(200);
    const s = SystemResponse.parse(r.json());
    expect(s.ingest.total.sanitized).toBe(sanitizedCases);
    expect(s.ingest.sanitized).toBe(sanitizedCases);
  });
});
