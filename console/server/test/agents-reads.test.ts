/** Stage 7.2 chunk C (phase-7 plan §13 done-when 2 (A14 against the real route), 10, 11; E1 and the fields the
 *  owner-picked 7.0 sketch A1 needs, screen contract §19.13):
 *  - the released agents list's `versioned` entries carry `latestCreatedAt`/`latestCreatedBy`; the agent answer too,
 *    plus `spanRetentionDays`;
 *  - E1: `lastRunAt` per version from ONE grouped read over `spans` per page (50 versions → one spans query), `null`
 *    for a version whose last run is older than the project's span retention; the same on the version answer;
 *  - the version answer stands alone for a deep link: metadata, aliases on it, `aliasesHeldBefore`, `lastRunAt`;
 *  - alias history `movedBack` per move, right across pages;
 *  - runs list `agentVersion` (D16): only with `agent` (else 400), `fallback` accepted, in the cursor's filter hash;
 *  - project delete removes the four tables, the preview counts them, a project at the 256 MiB cap deletes < 10 s;
 *  - no retention class: the retention job leaves the agent tables alone; `/v1/agents` reads are not ingest metrics;
 *  - the 7.1 SDK loader against the real route over HTTP: ready → 200, refresh → 304 and the same snapshot, a move →
 *    a new snapshot, moved back → the first ETag again (304 after one 200). */

import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { createAgentLoader } from '../../../src/console/agents.ts';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { AGENT_CAPS } from '../src/agents/store.ts';
import { runRetention } from '../src/jobs/retention.ts';
import {
  AgentAliasV1Response, AgentLimitProblem, AgentResponse, AgentsResponse, AgentVersionResponse, AliasMovedProblem, AliasMovesResponse,
  CreateVersionResponse, MoveAliasResponse, VersionNotFoundProblem, VersionTooLargeProblem, VersionUnchangedProblem,
} from '../src/read/schemas.ts';
import { filterHash } from '../src/read/cursor.ts';
import { runsFilterHash } from '../src/read/runs.ts';
import { call, login, seedUser, testConfig } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const PW = 'correct horse battery staple';
const cfg = (prompt: string) => ({ systemPrompt: prompt, model: 'm-1', tools: ['search'], params: { temperature: 0.2 } });
const AGENT_TABLES = ['agents', 'agent_versions', 'agent_aliases', 'agent_alias_moves'];

interface Env { db: TestDb; app: FastifyInstance; pool: Pool; admin: string; member: string; queries: string[]; close(): Promise<void> }

async function env(): Promise<Env> {
  const db = await createTestDb();
  const pool = createPool(db.url, { max: 10 });
  const queries: string[] = [];
  const orig = pool.query.bind(pool) as (...a: unknown[]) => unknown;
  (pool as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) => {
    const t = typeof a[0] === 'string' ? a[0] : (a[0] as { text?: string } | null)?.text;
    if (typeof t === 'string') queries.push(t);
    return orig(...a);
  };
  const app = buildApp({ config: testConfig(db, { jobs: false }), pool, ingestBucket: noLimit() });
  await app.ready();
  await pool.query(`INSERT INTO projects (id, name, retention_spans_days) VALUES ('pa', 'A', 30)`);
  await seedUser(pool, { email: 'admin@example.com', role: 'admin', password: PW, name: 'Ana Lima' });
  await seedUser(pool, { email: 'member@example.com', role: 'member', password: PW });
  return {
    db, app, pool, queries,
    admin: await login(app, 'admin@example.com', PW), member: await login(app, 'member@example.com', PW),
    close: async () => { await app.close(); await pool.end(); await db.drop(); },
  };
}

const create = (e: Env, agentId: string, prompt: string, note?: string): Promise<LightMyRequestResponse> =>
  call(e.app, 'POST', `/api/projects/pa/agents/${agentId}/versions`, { cookie: e.admin, body: { config: cfg(prompt), ...(note ? { note } : {}) } });
const move = (e: Env, agentId: string, alias: string, version: number, expectedVersion: number | null): Promise<LightMyRequestResponse> =>
  call(e.app, 'PUT', `/api/projects/pa/agents/${agentId}/aliases/${alias}`, { cookie: e.admin, body: { version, expectedVersion } });
const get = (e: Env, url: string) => call(e.app, 'GET', url, { cookie: e.member });

let spanSeq = 0;
/** one finished top-level run span of `agentId`/`version` started `agoMs` ago */
async function run(pool: Pool, agentId: string, version: string | null, agoMs: number): Promise<string> {
  const id = (0x7000000000000 + ++spanSeq).toString(16).padStart(16, '0');
  await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, agent_id, agent_version, started_at, ended_at)
    VALUES ('pa', $1, $1, $1, 'run', 'agent.run', 'ok', $2, $3, now() - $4 * interval '1 millisecond', now() - $4 * interval '1 millisecond' + interval '1 second')`, [id, agentId, version, agoMs]);
  return id;
}

describeDb('agents: the reads the 7.0 sketch needs (E1, deep links, moved back)', () => {
  let e: Env;
  beforeAll(async () => { e = await env(); }, 60_000);
  afterAll(async () => { await e.close(); });

  it('the agents list: versioned entries carry createdAt and the latest version\'s createdAt/createdBy', async () => {
    await create(e, 'support-bot', 'v1');
    await create(e, 'support-bot', 'v2', 'second');
    const r = await get(e, '/api/projects/pa/agents');
    expect(AgentsResponse.safeParse(r.json()).success, r.body).toBe(true);
    const v = r.json().versioned[0];
    const row = (await e.pool.query(`SELECT created_at FROM agent_versions WHERE agent_id = 'support-bot' AND version = 2`)).rows[0];
    expect(v).toMatchObject({ agentId: 'support-bot', latestVersion: 2, createdAt: expect.any(String), latestCreatedAt: row.created_at.toISOString(), latestCreatedBy: 'Ana Lima <admin@example.com>' });
  });

  it('E1: 50 versions on a page → lastRunAt from ONE grouped spans query; null past the span retention; spanRetentionDays', async () => {
    for (let i = 3; i <= 52; i++) expect((await create(e, 'support-bot', `v${i}`)).statusCode).toBe(201);
    await run(e.pool, 'support-bot', '52', 60_000);
    await run(e.pool, 'support-bot', '52', 120_000);
    await run(e.pool, 'support-bot', '10', 3_600_000);
    await run(e.pool, 'support-bot', '9', 31 * 86_400_000); // older than the 30-day span retention, not yet deleted
    await run(e.pool, 'other-bot', '51', 1_000); // another agent's v51 does not count
    e.queries.length = 0;
    const r = await get(e, '/api/projects/pa/agents/support-bot?limit=50');
    expect(r.statusCode, r.body).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({ spanRetentionDays: 30, total: 52, latestVersion: 52, latestCreatedBy: 'Ana Lima <admin@example.com>', latestCreatedAt: expect.any(String) });
    expect(b.versions).toHaveLength(50);
    expect(e.queries.filter((q) => /FROM spans/.test(q))).toHaveLength(1);
    const by = new Map<number, string | null>(b.versions.map((v: { version: number; lastRunAt: string | null }) => [v.version, v.lastRunAt]));
    const last52 = (await e.pool.query(`SELECT max(started_at) AS t FROM spans WHERE agent_id = 'support-bot' AND agent_version = '52'`)).rows[0].t as Date;
    expect(by.get(52)).toBe(last52.toISOString());
    expect(by.get(51)).toBeNull();
    expect(by.get(10)).toEqual(expect.any(String));
    expect(by.get(3)).toBeNull();
    const p2 = (await get(e, `/api/projects/pa/agents/support-bot?limit=50&before=${b.next}`)).json();
    expect(p2.versions.map((v: { version: number; lastRunAt: string | null }) => [v.version, v.lastRunAt])).toEqual([[2, null], [1, null]]);
    // v9's only run is 31 days old: past the retention, so null (exact even before the retention job ran)
    expect((await get(e, '/api/projects/pa/agents/support-bot/versions/9')).json().lastRunAt).toBeNull();
    expect((await get(e, '/api/projects/pa/agents/support-bot/versions/10')).json()).toMatchObject({ lastRunAt: expect.any(String), spanRetentionDays: 30 });
  });

  it('the version answer stands alone (deep link): metadata, aliases on it, aliasesHeldBefore, and moved back in history', async () => {
    // prod: created → v1, v1 → v2, v2 → v3, v3 → v2 (moved back), v2 → v4; staging: created → v2
    expect((await move(e, 'support-bot', 'prod', 1, null)).statusCode).toBe(200);
    for (const [to, from] of [[2, 1], [3, 2], [2, 3], [4, 2]] as const) expect((await move(e, 'support-bot', 'prod', to, from)).json().moved).toBe(true);
    expect((await move(e, 'support-bot', 'staging', 2, null)).statusCode).toBe(200);
    const v2 = (await get(e, '/api/projects/pa/agents/support-bot/versions/2')).json();
    expect(v2).toMatchObject({
      agentId: 'support-bot', version: 2, note: 'second', createdBy: 'Ana Lima <admin@example.com>', createdAt: expect.any(String),
      bytes: expect.any(Number), configSha256: expect.stringMatching(/^[0-9a-f]{64}$/), config: cfg('v2'),
      aliases: ['staging'], aliasesHeldBefore: ['prod'], lastRunAt: null, spanRetentionDays: 30, latestVersion: 52,
    });
    const v4 = (await get(e, '/api/projects/pa/agents/support-bot/versions/4')).json();
    expect(v4).toMatchObject({ aliases: ['prod'], aliasesHeldBefore: [] });
    expect((await get(e, '/api/projects/pa/agents/support-bot/versions/1')).json()).toMatchObject({ aliases: [], aliasesHeldBefore: ['prod'] });
    expect((await get(e, '/api/projects/pa/agents/support-bot/versions/5')).json()).toMatchObject({ aliases: [], aliasesHeldBefore: [] });

    // history in pages of 2: movedBack is right even when the earlier move is on another page
    const pages: Array<{ from: number | null; to: number; movedBack: boolean }> = [];
    let next: string | null = null;
    do {
      const h: { moves: Array<{ from: number | null; to: number; movedBack: boolean }>; next: string | null } = (await get(e, `/api/projects/pa/agents/support-bot/aliases/prod/moves?limit=2${next ? `&cursor=${next}` : ''}`)).json();
      pages.push(...h.moves);
      next = h.next;
    } while (next);
    expect(pages.map((m) => [m.from, m.to, m.movedBack])).toEqual([[2, 4, false], [3, 2, true], [2, 3, false], [1, 2, false], [null, 1, false]]);
  });

  it('movedBack means back to an EARLIER version the alias held before (7.3 review F5): forward to a held version and back to a never-held one are false', async () => {
    // canary: created → v5, v5 → v6, v6 → v5 (back, held), v5 → v6 (forward, held before), v6 → v3 (back, never held)
    expect((await move(e, 'support-bot', 'canary', 5, null)).statusCode).toBe(200);
    for (const [to, from] of [[6, 5], [5, 6], [6, 5], [3, 6]] as const) expect((await move(e, 'support-bot', 'canary', to, from)).json().moved).toBe(true);
    const h = (await get(e, '/api/projects/pa/agents/support-bot/aliases/canary/moves?limit=1')).json();
    const all: Array<{ from: number | null; to: number; movedBack: boolean }> = [...h.moves];
    let next: string | null = h.next;
    while (next) {
      const p: { moves: typeof all; next: string | null } = (await get(e, `/api/projects/pa/agents/support-bot/aliases/canary/moves?limit=1&cursor=${next}`)).json();
      all.push(...p.moves);
      next = p.next;
    }
    expect(all.map((m) => [m.from, m.to, m.movedBack])).toEqual([[6, 3, false], [5, 6, false], [6, 5, true], [5, 6, false], [null, 5, false]]);
  });

  it('moves at the same instant page newest first by id as a number (ids crossing 99 → 100), none lost or repeated', async () => {
    // `SELECT id::text … ORDER BY at DESC, id DESC` broke ties by the text column while the cursor compares numbers
    expect((await move(e, 'support-bot', 'tie', 5, null)).statusCode).toBe(200);
    await e.pool.query(`SELECT setval(pg_get_serial_sequence('agent_alias_moves', 'id'), GREATEST((SELECT max(id) FROM agent_alias_moves), 95))`);
    const ids = (await e.pool.query<{ id: string }>(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label, at)
      SELECT 'pa', 'support-bot', 'tie', 5, 5, 'tie ' || n, timestamptz '2030-01-01T00:00:00Z' FROM generate_series(1, 12) n ORDER BY n RETURNING id::text`)).rows.map((r) => r.id);
    expect(ids.some((x) => x.length === 2) && ids.some((x) => x.length === 3)).toBe(true);
    const seen: string[] = [];
    let next: string | null = null;
    do {
      const p: { moves: Array<{ id: string }>; next: string | null } = (await get(e, `/api/projects/pa/agents/support-bot/aliases/tie/moves?limit=5${next ? `&cursor=${next}` : ''}`)).json();
      seen.push(...p.moves.map((m) => m.id));
      next = p.next;
    } while (next);
    expect(seen.slice(0, 12)).toEqual([...ids].sort((x, y) => Number(y) - Number(x)));
    expect(seen).toHaveLength(13);
  });

  it('a byte-limit refusal carries the measured size and the limit (numbers only)', async () => {
    const big = { systemPrompt: 'a'.repeat(32_768), model: 'm', tools: Array.from({ length: 128 }, (_, i) => `${i}`.padEnd(128, '€')), params: {} };
    const r = await call(e.app, 'POST', '/api/projects/pa/agents/support-bot/versions', { cookie: e.admin, body: { config: big } });
    expect(r.statusCode).toBe(400);
    const b = r.json();
    expect(b).toMatchObject({ code: 'AGENT_VERSION_INVALID', path: 'config', limit: 65_536, bytes: expect.any(Number) });
    expect(b.bytes).toBe(Buffer.byteLength(JSON.stringify({ systemPrompt: big.systemPrompt, model: 'm', tools: big.tools, params: {} })));
    const p = (await call(e.app, 'POST', '/api/projects/pa/agents/support-bot/versions', { cookie: e.admin, body: { config: { ...cfg('x'), systemPrompt: 'é'.repeat(16_385) } } })).json();
    expect(p).toMatchObject({ path: 'config.systemPrompt', bytes: 32_770, limit: 32_768 });
    expect(JSON.stringify(p)).not.toContain('éé');
  });
});

describeDb('every agents answer parses with its read-schemas.ts schema (strict; the web types come from these)', () => {
  let e: Env;
  beforeAll(async () => { e = await env(); }, 60_000);
  afterAll(async () => { await e.close(); });

  it('list, agent, version, moves (with total), create, move, the /v1 read and the problem extras', async () => {
    const created = await create(e, 'bot', 'one', 'first');
    expect(created.statusCode).toBe(201);
    CreateVersionResponse.parse(created.json());
    await create(e, 'bot', 'two');
    MoveAliasResponse.parse((await move(e, 'bot', 'prod', 1, null)).json());
    MoveAliasResponse.parse((await move(e, 'bot', 'prod', 2, 1)).json());
    MoveAliasResponse.parse((await move(e, 'bot', 'prod', 1, 2)).json());
    MoveAliasResponse.parse((await move(e, 'bot', 'prod', 1, 2)).json()); // already there: moved false
    AgentsResponse.parse((await get(e, '/api/projects/pa/agents')).json());
    AgentResponse.parse((await get(e, '/api/projects/pa/agents/bot?limit=1')).json());
    AgentVersionResponse.parse((await get(e, '/api/projects/pa/agents/bot/versions/1')).json());
    // moves: `total` is the alias's whole history, not the page
    const m1 = AliasMovesResponse.parse((await get(e, '/api/projects/pa/agents/bot/aliases/prod/moves?limit=2')).json());
    expect(m1).toMatchObject({ total: 3 });
    expect(m1.moves).toHaveLength(2);
    const m2 = AliasMovesResponse.parse((await get(e, `/api/projects/pa/agents/bot/aliases/prod/moves?limit=2&cursor=${m1.next}`)).json());
    expect(m2.total).toBe(3);
    expect(m2.moves).toHaveLength(1);
    await move(e, 'bot', 'staging', 2, null);
    expect(AliasMovesResponse.parse((await get(e, '/api/projects/pa/agents/bot/aliases/staging/moves')).json()).total).toBe(1);
    const { key } = await seedKey(e.pool, 'pa');
    AgentAliasV1Response.parse((await e.app.inject({ method: 'GET', url: '/v1/agents/bot/aliases/prod', headers: { authorization: `Bearer ${key}` } })).json());
    // the problem extras
    AliasMovedProblem.parse((await move(e, 'bot', 'prod', 2, 2)).json());
    VersionUnchangedProblem.parse((await create(e, 'bot', 'two')).json());
    VersionNotFoundProblem.parse((await get(e, '/api/projects/pa/agents/bot/versions/99')).json());
    VersionNotFoundProblem.parse((await move(e, 'bot', 'prod', 99, 1)).json());
    const big = { ...cfg('x'), systemPrompt: 'a'.repeat(32_769) };
    VersionTooLargeProblem.parse((await call(e.app, 'POST', '/api/projects/pa/agents/bot/versions', { cookie: e.admin, body: { config: big } })).json());
    for (let i = 0; i < 19; i++) await move(e, 'bot', `a${i}`, 1, null);
    AgentLimitProblem.parse((await move(e, 'bot', 'one-more', 1, null)).json());
  });
});

describeDb('runs list: agentVersion (D16)', () => {
  let e: Env;
  beforeAll(async () => {
    e = await env();
    for (let i = 0; i < 5; i++) await run(e.pool, 'refund-agent', '3', 1_000 * (i + 1));
    for (let i = 0; i < 2; i++) await run(e.pool, 'refund-agent', 'fallback', 10_000 * (i + 1));
    await run(e.pool, 'refund-agent', '2', 100_000);
    await run(e.pool, 'writer', '3', 2_000);
    await run(e.pool, 'refund-agent', null, 3_000);
  }, 60_000);
  afterAll(async () => { await e.close(); });
  const runs = async (q: string) => { const r = await get(e, `/api/projects/pa/runs${q}`); expect(r.statusCode, r.body).toBe(200); return r.json() as { runs: Array<{ agentId: string; agentVersion: string | null }>; next: string | null } };

  it('agent + version filters to that pair; "fallback" is a value like any other; no match → empty', async () => {
    const v3 = await runs('?agent=refund-agent&agentVersion=3');
    expect(v3.runs).toHaveLength(5);
    expect(new Set(v3.runs.map((r) => `${r.agentId}@${r.agentVersion}`))).toEqual(new Set(['refund-agent@3']));
    expect((await runs('?agent=refund-agent&agentVersion=fallback')).runs.map((r) => r.agentVersion)).toEqual(['fallback', 'fallback']);
    expect((await runs('?agent=refund-agent&agentVersion=1')).runs).toEqual([]);
    expect((await runs('?agent=refund-agent')).runs).toHaveLength(9);
  });

  it('agentVersion without agent → 400 INVALID_REQUEST naming agentVersion', async () => {
    const r = await get(e, '/api/projects/pa/runs?agentVersion=3');
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ code: 'INVALID_REQUEST', detail: expect.stringContaining('agentVersion') });
  });

  it('the version is in the cursor\'s filter hash: a cursor from another version (or none) is refused; a released cursor keeps working', async () => {
    const p1 = await runs('?agent=refund-agent&agentVersion=3&limit=2');
    expect(p1.next).not.toBeNull();
    const p2 = await runs(`?agent=refund-agent&agentVersion=3&limit=2&cursor=${p1.next}`);
    expect(p2.runs).toHaveLength(2);
    for (const q of ['?agent=refund-agent&agentVersion=fallback', '?agent=refund-agent']) {
      const r = await get(e, `/api/projects/pa/runs${q}&limit=2&cursor=${p1.next}`);
      expect(r.statusCode, q).toBe(400);
      expect(r.json().code, q).toBe('INVALID_CURSOR');
    }
    // a cursor made without agentVersion (as a 0.4 web made it) stays valid: the hash only changes when the filter is set
    // pinned: without agentVersion the hash is the released formula's (status, agent, q), so 0.4 cursors stay valid
    expect(runsFilterHash({ agent: 'refund-agent' })).toBe(filterHash({ status: null, agent: 'refund-agent', q: null }));
    expect(runsFilterHash({ agent: 'refund-agent', agentVersion: '3' })).not.toBe(runsFilterHash({ agent: 'refund-agent' }));
    const plain = await runs('?agent=refund-agent&limit=2');
    expect((await runs(`?agent=refund-agent&limit=2&cursor=${plain.next}`)).runs).toHaveLength(2);
  });
});

describeDb('project delete, retention, metrics: the agent tables (done-when 10)', () => {
  let e: Env;
  beforeAll(async () => { e = await env(); }, 60_000);
  afterAll(async () => { await e.close(); });

  it('the retention job leaves the agent tables alone (no retention class: kept forever)', async () => {
    await create(e, 'bot', 'one');
    await move(e, 'bot', 'prod', 1, null);
    const before = await Promise.all(AGENT_TABLES.map(async (t) => (await e.pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number));
    await runRetention(e.pool, new Date(Date.now() + 10 * 365 * 86_400_000));
    // the job also prunes sessions expired by that date: sign in again for the next tests
    e.admin = await login(e.app, 'admin@example.com', PW);
    e.member = await login(e.app, 'member@example.com', PW);
    const after = await Promise.all(AGENT_TABLES.map(async (t) => (await e.pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number));
    expect(after).toEqual(before);
    expect(before).toEqual([1, 1, 1, 1]);
  });

  it('/v1/agents reads are not counted in the ingest metrics', async () => {
    const { key } = await seedKey(e.pool, 'pa');
    const before = JSON.stringify(e.app.ingestMetrics.summary());
    for (let i = 0; i < 5; i++) {
      const r = await e.app.inject({ method: 'GET', url: '/v1/agents/bot/aliases/prod', headers: { authorization: `Bearer ${key}` } });
      expect(r.statusCode).toBe(200);
    }
    expect(JSON.stringify(e.app.ingestMetrics.summary())).toBe(before);
  });

  it('the delete preview counts the four tables; the delete removes them; a project at the 256 MiB cap deletes inside 10 s', async () => {
    const pr = await call(e.app, 'GET', '/api/projects/pa/delete-preview', { cookie: e.admin });
    expect(pr.statusCode, pr.body).toBe(200);
    const prev = pr.json();
    expect(prev.rows).toMatchObject({ agents: 1, agent_versions: 1, agent_aliases: 1, agent_alias_moves: 1 });
    // fill 'pa' to the byte cap the way p11 did: many versions of md5-hex text, 200 agents × 20 aliases worth of rows
    await e.pool.query(`INSERT INTO agents (project_id, agent_id, next_version) SELECT 'pa', 'f' || g, 101 FROM generate_series(1, 199) g`);
    const per = Math.floor(AGENT_CAPS.configBytesPerProject / (199 * 100));
    await e.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
      SELECT 'pa', 'f' || g, v, jsonb_build_object('systemPrompt', repeat(md5(g::text || '/' || v::text), $1::int / 32)), md5(g::text || v::text) || md5(v::text || g::text), $1, 'seed'
        FROM generate_series(1, 199) g, generate_series(1, 100) v`, [per]);
    await e.pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) SELECT 'pa', 'f' || g, 'a' || n, 1, md5(g || '/' || n), 'seed' FROM generate_series(1, 199) g, generate_series(1, 20) n`);
    await e.pool.query(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label) SELECT 'pa', 'f' || g, 'a' || n, NULL, 1, 'seed' FROM generate_series(1, 199) g, generate_series(1, 20) n`);
    const bytes = Number((await e.pool.query(`SELECT sum(config_bytes)::bigint AS b FROM agent_versions WHERE project_id = 'pa'`)).rows[0].b);
    expect(bytes).toBeGreaterThan(AGENT_CAPS.configBytesPerProject * 0.99);
    const t0 = performance.now();
    const r = await call(e.app, 'DELETE', '/api/projects/pa', { cookie: e.admin, body: { confirm: 'pa' } });
    const ms = Math.round(performance.now() - t0);
    process.stdout.write(`project delete at the 256 MiB cap (19,901 versions, 3,981 aliases): ${ms} ms\n`);
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect(ms).toBeLessThan(10_000);
    for (const t of AGENT_TABLES) expect((await e.pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
  }, 120_000);
});

describeDb('the 7.1 SDK loader against the real 7.2 route (done-when 2 / A14, compatibility)', () => {
  let e: Env;
  let base: string;
  let key: string;
  beforeAll(async () => {
    e = await env();
    key = (await seedKey(e.pool, 'pa')).key;
    await create(e, 'support-bot', 'You are v1.');
    await create(e, 'support-bot', 'You are v2.');
    await move(e, 'support-bot', 'prod', 1, null);
    await e.app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(e.app.server.address() as AddressInfo).port}`;
  }, 60_000);
  afterAll(async () => { await e.close(); });

  it('ready → 200 (v1); refresh → 304, same snapshot; move → v2; moved back → 200 v1, then 304 on the first ETag', async () => {
    let tick: (() => Promise<void>) | null = null;
    const etags: Array<string | null> = [];
    const statuses: number[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      etags.push((init?.headers as Record<string, string>)['if-none-match'] ?? null);
      const res = await fetch(url, init);
      statuses.push(res.status);
      return res;
    };
    const loader = createAgentLoader({ url: base, key, agentId: 'support-bot', alias: 'prod', fetchImpl, log: () => undefined }, {
      setTimer: (fn) => { tick = fn; return 1; }, clearTimer: () => undefined,
    });
    try {
      const s1 = await loader.ready();
      expect(s1).toMatchObject({ version: '1', source: 'console', agentRef: { id: 'support-bot', version: '1' } });
      expect(s1.config.systemPrompt).toBe('You are v1.');
      await tick!();
      expect(loader.current()).toBe(s1);
      await move(e, 'support-bot', 'prod', 2, 1);
      await tick!();
      const s2 = loader.current()!;
      expect(s2).toMatchObject({ version: '2', agentRef: { id: 'support-bot', version: '2' } });
      expect(s2.config.systemPrompt).toBe('You are v2.');
      await move(e, 'support-bot', 'prod', 1, 2);
      await tick!();
      expect(loader.current()!.version).toBe('1');
      await tick!();
      expect(statuses).toEqual([200, 304, 200, 200, 304]);
      // the moved-back answer carries the first ETag again (same representation, D8)
      expect(etags[4]).toBe(etags[1]);
      expect(loader.stats()).toMatchObject({ loads: 3, notModified: 2 });
    } finally { await loader.close(); }
  });
});

describe('E1 needs no write: the grouped read is a SELECT', () => {
  it('the agent routes module never writes spans', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/agents/routes-api.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s+spans/);
  });
});
