/** `GET /v1/agents/:agentId/aliases/:alias` (phase-7 plan §6.3, D8, D9; §13 done-when 2, 3, 3b, 3c) on the real app:
 *  - inside the `/v1` scope: no key or a wrong key → 401, the per-key bucket → 429 (HEAD counted too);
 *  - 200 with the strong ETag (D8 formula with the `r1` tag), `Cache-Control: private, no-cache`, `Vary: Authorization`;
 *  - `If-None-Match` exact, in a list, weak, `*` → 304 with no body, the same three headers, and one query on
 *    `agent_aliases` that selects no `config` (a query counter); another ETag → 200; moved → 200, moved back → 304;
 *  - the 304 query is one primary-key index scan on `agent_aliases` with 1,000 versions on the agent (EXPLAIN);
 *  - D9: unknown agent, unknown alias, another project's agent, malformed parts (no SQL), 101/128-character ids load,
 *    a 129-character id → `NOT_FOUND` (framework), `%zz` → 400;
 *  - `HEAD` → 200/304 with no body. */

import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { ALIAS_HEAD_SQL, aliasEtag, ifNoneMatchHits } from '../src/agents/store.ts';
import { makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

interface Cfg { systemPrompt: string; model: string; tools: string[]; params: Record<string, unknown> }
const cfg = (prompt: string): Cfg => ({ systemPrompt: prompt, model: 'm-1', tools: ['search'], params: { temperature: 0.2, b: true } });
/** the canonical text (D1 key order, params keys sorted): what chunk B's validator produces */
const canonical = (c: Cfg): string => JSON.stringify({ systemPrompt: c.systemPrompt, model: c.model, tools: c.tools, params: Object.fromEntries(Object.entries(c.params).sort(([a], [b]) => (a < b ? -1 : 1))) });

async function seedVersion(pool: Pool, projectId: string, agentId: string, version: number, c: Cfg): Promise<string> {
  const text = canonical(c);
  await pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ($1, $2, $3) ON CONFLICT (project_id, agent_id) DO UPDATE SET next_version = GREATEST(agents.next_version, EXCLUDED.next_version)`, [projectId, agentId, version + 1]);
  await pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ($1, $2, $3, $4::jsonb, $5, $6, 'Ana')`,
    [projectId, agentId, version, text, sha(text), Buffer.byteLength(text)]);
  return sha(text);
}

/** points an alias at a version the way a move does: the alias row's etag from the version's stored hash */
async function point(pool: Pool, projectId: string, agentId: string, alias: string, version: number): Promise<string> {
  const h = (await pool.query(`SELECT config_sha256 FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3`, [projectId, agentId, version])).rows[0].config_sha256 as string;
  const etag = aliasEtag(version, h);
  await pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ($1, $2, $3, $4, $5, 'Ana')
    ON CONFLICT (project_id, agent_id, alias) DO UPDATE SET version = EXCLUDED.version, etag = EXCLUDED.etag, updated_at = now()`, [projectId, agentId, alias, version, etag]);
  return etag;
}

function get(app: FastifyInstance, key: string | null, url: string, headers: Record<string, string> = {}, method: 'GET' | 'HEAD' = 'GET'): Promise<LightMyRequestResponse> {
  return app.inject({ method, url, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers } });
}

describe('D8 ETag formula (done-when 3c) and If-None-Match matching', () => {
  it('first 32 hex of sha256("r1:" + version + ":" + config_sha256)', () => {
    const h = 'c'.repeat(64);
    expect(aliasEtag(7, h)).toBe(createHash('sha256').update(`r1:7:${h}`).digest('hex').slice(0, 32));
    // the representation tag is part of the hash (a tagless formula gives another value)
    expect(aliasEtag(7, h)).not.toBe(createHash('sha256').update(`7:${h}`).digest('hex').slice(0, 32));
    expect(aliasEtag(7, h)).toMatch(/^[0-9a-f]{32}$/);
  });
  it('RFC 9110 weak comparison: exact, weak, lists, *; unquoted or other tags miss', () => {
    const e = '0123456789abcdef0123456789abcdef';
    for (const h of [`"${e}"`, `W/"${e}"`, `"x", "${e}"`, `W/"x",W/"${e}"`, '*', ` "${e}" `]) expect(ifNoneMatchHits(h, e), h).toBe(true);
    for (const h of [undefined, '', e, `"${e.slice(1)}"`, '"x"', `"${e}x"`]) expect(ifNoneMatchHits(h, e), String(h)).toBe(false);
  });
});

describeDb('GET /v1/agents/:agentId/aliases/:alias', () => {
  let db: TestDb;
  let t: TestApp;
  let keyA: string;
  let keyB: string;
  let etag1: string;
  let sha1: string;
  const queries: string[] = [];
  const agentQueries = (): string[] => queries.filter((q) => /agent/.test(q));
  const URL_PROD = '/v1/agents/support-bot/aliases/prod';

  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { jobs: false }, { ingestBucket: noLimit() });
    keyA = (await seedKey(t.pool, 'pa')).key;
    keyB = (await seedKey(t.pool, 'pb')).key;
    sha1 = await seedVersion(t.pool, 'pa', 'support-bot', 1, cfg('You are v1.'));
    await seedVersion(t.pool, 'pa', 'support-bot', 2, cfg('You are v2.'));
    etag1 = await point(t.pool, 'pa', 'support-bot', 'prod', 1);
    await seedVersion(t.pool, 'pb', 'other-bot', 1, cfg('B'));
    await point(t.pool, 'pb', 'other-bot', 'prod', 1);
    const orig = t.pool.query.bind(t.pool) as (...a: unknown[]) => unknown;
    (t.pool as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) => {
      const text = typeof a[0] === 'string' ? a[0] : (a[0] as { text?: string } | null)?.text;
      if (typeof text === 'string') queries.push(text);
      return orig(...a);
    };
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  it('inside the /v1 scope: no key, a wrong key → 401 KEY_INVALID, nothing read from the agent tables', async () => {
    queries.length = 0;
    for (const k of [null, 'stw_ingest_nope']) {
      const r = await get(t.app, k, URL_PROD);
      expect(r.statusCode).toBe(401);
      expect(r.json().code).toBe('KEY_INVALID');
    }
    expect(agentQueries()).toEqual([]);
  });

  it('200: the version\'s config, the D8 strong ETag, private no-cache, Vary: Authorization', async () => {
    queries.length = 0;
    const r = await get(t.app, keyA, URL_PROD);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['etag']).toBe(`"${aliasEtag(1, sha1)}"`);
    expect(r.headers['etag']).toBe(`"${etag1}"`);
    expect(r.headers['cache-control']).toBe('private, no-cache');
    expect(r.headers['vary']).toBe('Authorization');
    const b = r.json();
    expect(b).toEqual({ agentId: 'support-bot', alias: 'prod', version: 1, config: cfg('You are v1.'), createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(agentQueries()).toEqual([ALIAS_HEAD_SQL, expect.stringMatching(/SELECT config, created_at FROM agent_versions/)]);
  });

  it('If-None-Match exact, in a list, weak and * → 304: no body, the same ETag/Cache-Control/Vary, one alias query, no config selected', async () => {
    for (const inm of [`"${etag1}"`, `"zzz", "${etag1}"`, `W/"${etag1}"`, '*']) {
      queries.length = 0;
      const r = await get(t.app, keyA, URL_PROD, { 'if-none-match': inm });
      expect(r.statusCode, inm).toBe(304);
      expect(r.body, inm).toBe('');
      expect(r.headers['content-length'] ?? '0', inm).toBe('0');
      expect(r.headers['content-type'], inm).toBeUndefined();
      expect(r.headers['etag'], inm).toBe(`"${etag1}"`);
      expect(r.headers['cache-control'], inm).toBe('private, no-cache');
      expect(r.headers['vary'], inm).toBe('Authorization');
      expect(agentQueries(), inm).toEqual([ALIAS_HEAD_SQL]);
      expect(queries.some((q) => /config/.test(q)), inm).toBe(false);
    }
    const other = await get(t.app, keyA, URL_PROD, { 'if-none-match': '"0123456789abcdef0123456789abcdef"' });
    expect(other.statusCode).toBe(200);
  });

  it('moved → 200 with the new version and ETag; moved back → the old ETag matches again → 304', async () => {
    const etag2 = await point(t.pool, 'pa', 'support-bot', 'prod', 2);
    expect(etag2).not.toBe(etag1);
    const moved = await get(t.app, keyA, URL_PROD, { 'if-none-match': `"${etag1}"` });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().version).toBe(2);
    expect(moved.json().config.systemPrompt).toBe('You are v2.');
    expect(moved.headers['etag']).toBe(`"${etag2}"`);
    expect((await get(t.app, keyA, URL_PROD, { 'if-none-match': `"${etag2}"` })).statusCode).toBe(304);
    await point(t.pool, 'pa', 'support-bot', 'prod', 1);
    const back = await get(t.app, keyA, URL_PROD, { 'if-none-match': `"${etag1}"` });
    expect(back.statusCode).toBe(304);
    expect(back.headers['etag']).toBe(`"${etag1}"`);
  });

  it('HEAD → 200 / 304 with no body and the same headers', async () => {
    const h = await get(t.app, keyA, URL_PROD, {}, 'HEAD');
    expect(h.statusCode).toBe(200);
    expect(h.body).toBe('');
    expect(h.headers['etag']).toBe(`"${etag1}"`);
    expect(h.headers['vary']).toBe('Authorization');
    expect(h.headers['cache-control']).toBe('private, no-cache');
    const h304 = await get(t.app, keyA, URL_PROD, { 'if-none-match': `"${etag1}"` }, 'HEAD');
    expect(h304.statusCode).toBe(304);
    expect(h304.body).toBe('');
    expect((await get(t.app, null, URL_PROD, {}, 'HEAD')).statusCode).toBe(401);
  });

  it('D9: unknown agent → AGENT_NOT_FOUND, unknown alias → ALIAS_NOT_FOUND, another project\'s agent → AGENT_NOT_FOUND (key B cannot read A)', async () => {
    const cases: Array<[string, string, string]> = [
      [keyA, '/v1/agents/ghost/aliases/prod', 'AGENT_NOT_FOUND'],
      [keyA, '/v1/agents/support-bot/aliases/staging', 'ALIAS_NOT_FOUND'],
      [keyA, '/v1/agents/other-bot/aliases/prod', 'AGENT_NOT_FOUND'],
      [keyB, URL_PROD, 'AGENT_NOT_FOUND'],
    ];
    for (const [k, url, code] of cases) {
      const r = await get(t.app, k, url);
      expect(r.statusCode, url).toBe(404);
      expect(r.json(), url).toMatchObject({ code, requestId: r.headers['x-request-id'] });
      expect(r.headers['etag'], url).toBeUndefined();
      expect(r.body, url).not.toContain('You are');
    }
    // the same alias name in project B is B's own
    expect((await get(t.app, keyB, '/v1/agents/other-bot/aliases/prod')).json().config.systemPrompt).toBe('B');
  });

  it('path parts are checked in the handler: malformed → 404 problem with requestId and no agent SQL; 129 characters → NOT_FOUND; %zz → 400', async () => {
    const cases: Array<[string, number, string]> = [
      ['/v1/agents/Support_Bot/aliases/prod', 404, 'AGENT_NOT_FOUND'],
      ['/v1/agents/%00x/aliases/prod', 404, 'AGENT_NOT_FOUND'],
      ['/v1/agents/a%2Fb/aliases/prod', 404, 'AGENT_NOT_FOUND'],
      ['/v1/agents/-bot/aliases/prod', 404, 'AGENT_NOT_FOUND'],
      ['/v1/agents/support-bot/aliases/PROD', 404, 'ALIAS_NOT_FOUND'],
      [`/v1/agents/support-bot/aliases/${'a'.repeat(33)}`, 404, 'ALIAS_NOT_FOUND'],
      ['/v1/agents/support-bot/aliases/1prod', 404, 'ALIAS_NOT_FOUND'],
      // stage 9.2 (router limit 512): a 129-character id now reaches the handler and gets its own 404 (no agent SQL);
      // over the limit is still the framework's NOT_FOUND
      [`/v1/agents/${'a'.repeat(129)}/aliases/prod`, 404, 'AGENT_NOT_FOUND'],
      [`/v1/agents/${'a'.repeat(513)}/aliases/prod`, 404, 'NOT_FOUND'],
      ['/v1/agents/%zz/aliases/prod', 400, 'INVALID_REQUEST'],
    ];
    for (const [url, status, code] of cases) {
      queries.length = 0;
      const r = await get(t.app, keyA, url);
      expect(r.statusCode, url).toBe(status);
      expect(r.headers['content-type'], url).toMatch(/^application\/problem\+json/);
      expect(r.json(), url).toMatchObject({ code, requestId: r.headers['x-request-id'] });
      expect(agentQueries(), url).toEqual([]);
    }
  });

  it('a 101- and a 128-character agent id load (200)', async () => {
    for (const n of [101, 128]) {
      const id = 'a'.repeat(n);
      await seedVersion(t.pool, 'pa', id, 1, cfg(`long ${n}`));
      await point(t.pool, 'pa', id, 'prod', 1);
      const r = await get(t.app, keyA, `/v1/agents/${id}/aliases/prod`);
      expect(r.statusCode, String(n)).toBe(200);
      expect(r.json().agentId).toBe(id);
    }
  });

  it('the stored jsonb key order is not the canonical order, and the ETag stays the stored hash\'s across reads (D18)', async () => {
    const stored = (await t.pool.query(`SELECT config::text AS t, config_sha256 FROM agent_versions WHERE project_id = 'pa' AND agent_id = 'support-bot' AND version = 1`)).rows[0];
    expect(stored.t).not.toBe(canonical(cfg('You are v1.')));
    for (let i = 0; i < 3; i++) expect((await get(t.app, keyA, URL_PROD)).headers['etag']).toBe(`"${aliasEtag(1, stored.config_sha256)}"`);
  });
});

describeDb('the alias read at scale and under the per-key bucket', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { jobs: false }, { ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 4 }) });
    key = (await seedKey(t.pool, 'pa')).key;
    // 1,000 versions on one agent, 200 agents × ~20 aliases (the D15 caps, p6)
    await t.pool.query(`INSERT INTO agents (project_id, agent_id, next_version) SELECT 'pa', 'a' || g, 1001 FROM generate_series(0, 199) g`);
    await t.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
      SELECT 'pa', 'a0', v, jsonb_build_object('systemPrompt', 'p' || v, 'model', 'm', 'tools', '[]'::jsonb, 'params', '{}'::jsonb), encode(sha256(v::text::bytea), 'hex'), 40, 'Ana' FROM generate_series(1, 1000) v`);
    await t.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
      SELECT 'pa', 'a' || g, 1, '{}'::jsonb, encode(sha256(g::text::bytea), 'hex'), 2, 'Ana' FROM generate_series(1, 199) g`);
    await t.pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label)
      SELECT 'pa', 'a' || g, 'al' || n, 1, substr(md5(g || '/' || n), 1, 32), 'Ana' FROM generate_series(0, 199) g, generate_series(0, 18) n`);
    await t.pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pa', 'a0', 'prod', 1000, $1, 'Ana')`, [aliasEtag(1000, createHash('sha256').update('1000').digest('hex'))]);
    await t.pool.query('ANALYZE agents, agent_versions, agent_aliases');
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  it('the 304 query is one primary-key index scan on agent_aliases (EXPLAIN, 1,000 versions on the agent, 3,801 alias rows)', async () => {
    const r = await t.pool.query({ text: `EXPLAIN (FORMAT JSON) ${ALIAS_HEAD_SQL}`, values: ['pa', 'a0', 'prod'] });
    const plan = (r.rows[0]['QUERY PLAN'] as Array<{ Plan: Record<string, unknown> }>)[0]!.Plan;
    expect(plan['Node Type']).toBe('Index Scan');
    expect(plan['Index Name']).toBe('agent_aliases_pkey');
    expect(plan['Relation Name']).toBe('agent_aliases');
    expect(plan['Plans']).toBeUndefined();
  });

  it('GET and HEAD are counted by the per-key bucket: the 5th request in a burst of 4 → 429 RATE_LIMITED with retry-after', async () => {
    const answers: number[] = [];
    for (const m of ['GET', 'HEAD', 'GET', 'HEAD', 'HEAD'] as const) answers.push((await get(t.app, key, '/v1/agents/a0/aliases/prod', {}, m)).statusCode);
    expect(answers).toEqual([200, 200, 200, 200, 429]);
    const r = await get(t.app, key, '/v1/agents/a0/aliases/prod');
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('RATE_LIMITED');
    expect(r.headers['retry-after']).toBeTruthy();
  });
});
