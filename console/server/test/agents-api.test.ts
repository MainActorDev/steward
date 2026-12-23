/** `/api` agent routes (phase-7 plan §6.4, §13 done-when 4, 6, 7, 7b, 8, 9, 9b, 13, 14) on the real app:
 *  - create → 201 1..n; list, detail (`total`, keyset `before`), version, alias history (keyset cursor);
 *  - D4: 20 concurrent creates → 1..20, no gap after a refused create; D18/9b: identical configs (params in another
 *    order too) → `409 AGENT_VERSION_UNCHANGED`, 20 concurrent identical creates → 1 created + 19 unchanged;
 *  - D5/item 6: 20 concurrent moves from the same expected version → 1 move, 1 history row, 1 audit row, 19 ×
 *    `409 ALIAS_MOVED` naming who and when; a move to the current version → 200 with no rows; quiet losers (no warn or
 *    error log line); an injected audit failure rolls the move (and a create) back;
 *  - item 9 (D15, r4 W1/W4): 20 concurrent first moves at 19 aliases → 1 created + 19 × `AGENT_LIMIT`, no `40P01`/503,
 *    under 1 s; two new agents at 199 → 1 + 1 × `AGENT_LIMIT`; the 256 MiB byte cap under a race; the 1,000-versions
 *    cap leaves the counter unbumped; a create racing a project delete → 404; a stubbed `40P01` → `503 DB_BUSY`;
 *  - items 7/7b: a planted secret → 400 naming path + class, the value nowhere (server log, audit, tables); oversize
 *    and invalid bodies send no SQL; the PostgreSQL log has no `Failing row` and no marker, also with
 *    `log_parameter_max_length_on_error` raised for the database (the route's `SET LOCAL` keeps bind values out);
 *  - item 8: members read and get 403 on both writes; a cross-site write → 403 CSRF and nothing written;
 *  - path parts checked in the handler: malformed → 404 with no agent or project query. */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { AGENT_CAPS } from '../src/agents/store.ts';
import { AgentsResponse } from '../src/read/schemas.ts';
import { call, login, seedUser, testConfig } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const PW = 'correct horse battery staple';
const cfg = (prompt: string, over: Record<string, unknown> = {}) => ({ systemPrompt: prompt, model: 'm-1', tools: ['search'], params: { temperature: 0.2, mode: 'short' }, ...over });

interface Env { db: TestDb; app: FastifyInstance; pool: Pool; admin: string; admin2: string; member: string; logs: Array<{ level: number; msg: string; [k: string]: unknown }>; close(): Promise<void> }

/** an app with a pool large enough for 20-way races (the shared helper's has 5) and a captured log */
async function env(o: { db?: TestDb } = {}): Promise<Env> {
  const db = o.db ?? await createTestDb();
  const pool = createPool(db.url, { max: 30 });
  const logs: Env['logs'] = [];
  const logStream = new Writable({ write(chunk, _e, cb) { for (const l of String(chunk).split('\n')) if (l) logs.push(JSON.parse(l)); cb(); } });
  const app = buildApp({ config: testConfig(db, { logLevel: 'info', jobs: false }), pool, logStream });
  await app.ready();
  await pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B') ON CONFLICT DO NOTHING`);
  for (const [email, role] of [['admin@example.com', 'admin'], ['ana@example.com', 'admin'], ['member@example.com', 'member']] as const) {
    if ((await pool.query('SELECT 1 FROM users WHERE email = $1', [email])).rowCount === 0) await seedUser(pool, { email, role, password: PW, ...(email === 'ana@example.com' ? { name: 'Ana' } : {}) });
  }
  return {
    db, app, pool, logs,
    admin: await login(app, 'admin@example.com', PW), admin2: await login(app, 'ana@example.com', PW), member: await login(app, 'member@example.com', PW),
    close: async () => { await app.close(); await pool.end(); if (!o.db) await db.drop(); },
  };
}

const create = (e: Env, agentId: string, config: unknown, o: { note?: string; cookie?: string; project?: string } = {}): Promise<LightMyRequestResponse> =>
  call(e.app, 'POST', `/api/projects/${o.project ?? 'pa'}/agents/${agentId}/versions`, { cookie: o.cookie ?? e.admin, body: { config, ...(o.note !== undefined ? { note: o.note } : {}) } });
const move = (e: Env, agentId: string, alias: string, version: number, expectedVersion: number | null, cookie?: string): Promise<LightMyRequestResponse> =>
  call(e.app, 'PUT', `/api/projects/pa/agents/${agentId}/aliases/${alias}`, { cookie: cookie ?? e.admin, body: { version, expectedVersion } });
const count = async (p: Pool, sql: string, args: unknown[] = []): Promise<number> => (await p.query(sql, args)).rows[0].n as number;
const warnLines = (e: Env): Env['logs'] => e.logs.filter((l) => l.level >= 40);

describeDb('/api agents: reads, creates and moves', () => {
  let e: Env;
  beforeAll(async () => { e = await env(); }, 60_000);
  afterAll(async () => { await e.close(); });

  it('create → 201 v1, v2; detail with total and keyset pages; version read; list with aliases', async () => {
    expect((await create(e, 'support-bot', cfg('v1'), { note: 'first' })).json()).toEqual({ version: 1 });
    const r2 = await create(e, 'support-bot', cfg('v2'));
    expect(r2.statusCode).toBe(201);
    expect(r2.json()).toEqual({ version: 2 });
    for (let i = 3; i <= 5; i++) expect((await create(e, 'support-bot', cfg(`v${i}`))).statusCode).toBe(201);
    expect((await move(e, 'support-bot', 'prod', 5, null)).json()).toEqual({ alias: 'prod', version: 5, moved: true, from: null });

    const d = await call(e.app, 'GET', '/api/projects/pa/agents/support-bot?limit=2', { cookie: e.member });
    expect(d.statusCode, d.body).toBe(200);
    const b = d.json();
    expect(b).toMatchObject({ agentId: 'support-bot', latestVersion: 5, total: 5, next: '4' });
    expect(b.versions.map((v: { version: number }) => v.version)).toEqual([5, 4]);
    expect(b.versions[0]).toMatchObject({ aliases: ['prod'], createdBy: 'admin <admin@example.com>', note: null, bytes: expect.any(Number), configSha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(b.aliases).toEqual([{ alias: 'prod', version: 5, movedAt: expect.any(String), movedBy: 'admin <admin@example.com>' }]);
    const p2 = (await call(e.app, 'GET', '/api/projects/pa/agents/support-bot?limit=2&before=4', { cookie: e.member })).json();
    expect(p2.versions.map((v: { version: number }) => v.version)).toEqual([3, 2]);
    expect(p2.total).toBe(5);
    const p3 = (await call(e.app, 'GET', '/api/projects/pa/agents/support-bot?limit=2&before=2', { cookie: e.member })).json();
    expect(p3.versions.map((v: { version: number }) => v.version)).toEqual([1]);
    expect(p3.next).toBeNull();
    expect(p3.versions[0].note).toBe('first');

    const v = (await call(e.app, 'GET', '/api/projects/pa/agents/support-bot/versions/5', { cookie: e.member })).json();
    expect(v).toMatchObject({ agentId: 'support-bot', version: 5, config: cfg('v5'), aliases: ['prod'], latestVersion: 5 });
    const nf = await call(e.app, 'GET', '/api/projects/pa/agents/support-bot/versions/99', { cookie: e.member });
    expect(nf.statusCode).toBe(404);
    expect(nf.json()).toMatchObject({ code: 'VERSION_NOT_FOUND', latestVersion: 5 });
    expect((await call(e.app, 'GET', '/api/projects/pa/agents/ghost/versions/1', { cookie: e.member })).json().code).toBe('AGENT_NOT_FOUND');
    expect((await call(e.app, 'GET', '/api/projects/pa/agents/ghost', { cookie: e.member })).json().code).toBe('AGENT_NOT_FOUND');
    // another project's agent is just unknown
    expect((await call(e.app, 'GET', '/api/projects/pb/agents/support-bot', { cookie: e.member })).json().code).toBe('AGENT_NOT_FOUND');

    await create(e, 'writer', cfg('w1'));
    // the released list route keeps `agents` (ids seen in runs; none here) and gains `versioned`
    const listR = await call(e.app, 'GET', '/api/projects/pa/agents', { cookie: e.member });
    expect(AgentsResponse.safeParse(listR.json()).success, listR.body).toBe(true);
    const list = listR.json();
    expect(list.agents).toEqual([]);
    expect(list.versioned.map((a: { agentId: string }) => a.agentId)).toEqual(['writer', 'support-bot']);
    expect(list.versioned[1]).toMatchObject({ latestVersion: 5, lastChangeBy: 'admin <admin@example.com>', aliases: [{ alias: 'prod', version: 5 }] });
    expect((await call(e.app, 'GET', '/api/projects/pb/agents', { cookie: e.member })).json()).toEqual({ agents: [], versioned: [] });
  });

  it('audit rows: agent_version_created (hash and size, never the config or note) and agent_alias_moved', async () => {
    const rows = (await e.pool.query(`SELECT action, target_type, target_id, detail, actor_label FROM audit_log WHERE action LIKE 'agent_%' ORDER BY id`)).rows;
    expect(rows[0]).toMatchObject({ action: 'agent_version_created', target_type: 'agent', target_id: 'support-bot', detail: { projectId: 'pa', agentId: 'support-bot', version: 1, hasNote: true, bytes: expect.any(Number), configSha256: expect.any(String) } });
    expect(JSON.stringify(rows)).not.toMatch(/first|"v1"|systemPrompt/);
    expect(rows.find((r) => r.action === 'agent_alias_moved')).toMatchObject({ target_id: 'support-bot', detail: { projectId: 'pa', agentId: 'support-bot', alias: 'prod', from: null, to: 5 } });
  });

  it('D18: the newest config again, with params in another order → 409 AGENT_VERSION_UNCHANGED; the counter is not bumped', async () => {
    const r = await create(e, 'support-bot', { params: { mode: 'short', temperature: 0.2 }, tools: ['search'], model: 'm-1', systemPrompt: 'v5' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'AGENT_VERSION_UNCHANGED', version: 5 });
    // an older version's config is not "unchanged" (only the newest is compared)
    expect((await create(e, 'support-bot', cfg('v4'))).json()).toEqual({ version: 6 });
  });

  it('moves: same target → 200 no rows; stale expectedVersion → 409 ALIAS_MOVED naming who and when; back → a history row', async () => {
    const before = await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves`);
    expect((await move(e, 'support-bot', 'prod', 5, 4)).json()).toEqual({ alias: 'prod', version: 5, moved: false, from: 5 });
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves`)).toBe(before);
    expect((await move(e, 'support-bot', 'prod', 6, 5, e.admin2)).json()).toMatchObject({ moved: true, from: 5, version: 6 });
    const stale = await move(e, 'support-bot', 'prod', 4, 5);
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'ALIAS_MOVED', current: 6, by: 'Ana <ana@example.com>', at: expect.stringMatching(/T/) });
    expect((await move(e, 'support-bot', 'prod', 5, 6)).json()).toMatchObject({ moved: true, from: 6, version: 5 });
    // the /v1 etag follows the move (D8: set by every move)
    const etag = (await e.pool.query(`SELECT etag FROM agent_aliases WHERE project_id = 'pa' AND agent_id = 'support-bot' AND alias = 'prod'`)).rows[0].etag;
    const sha = (await e.pool.query(`SELECT config_sha256 FROM agent_versions WHERE project_id = 'pa' AND agent_id = 'support-bot' AND version = 5`)).rows[0].config_sha256;
    const { aliasEtag } = await import('../src/agents/store.ts');
    expect(etag).toBe(aliasEtag(5, sha));
    // unknown version, unknown agent, an expectedVersion for a new alias
    expect((await move(e, 'support-bot', 'prod', 99, 5)).json()).toMatchObject({ code: 'VERSION_NOT_FOUND', latestVersion: 6 });
    expect((await move(e, 'ghost', 'prod', 1, null)).json().code).toBe('AGENT_NOT_FOUND');
    expect((await move(e, 'support-bot', 'qa', 1, 3)).json()).toMatchObject({ code: 'ALIAS_MOVED', current: null });
    expect((await move(e, 'support-bot', 'prod', 1, 'x' as never)).json().code).toBe('INVALID_REQUEST');

    const h = await call(e.app, 'GET', '/api/projects/pa/agents/support-bot/aliases/prod/moves?limit=2', { cookie: e.member });
    expect(h.statusCode, h.body).toBe(200);
    const hb = h.json();
    expect(hb.moves.map((m: { from: number | null; to: number }) => [m.from, m.to])).toEqual([[6, 5], [5, 6]]);
    const h2 = (await call(e.app, 'GET', `/api/projects/pa/agents/support-bot/aliases/prod/moves?limit=2&cursor=${hb.next}`, { cookie: e.member })).json();
    expect(h2.moves.map((m: { from: number | null; to: number }) => [m.from, m.to])).toEqual([[null, 5]]);
    expect(h2.next).toBeNull();
    // a cursor from another alias's history is refused
    expect((await call(e.app, 'GET', `/api/projects/pa/agents/support-bot/aliases/staging/moves?cursor=${hb.next}`, { cookie: e.member })).json().code).toBe('INVALID_CURSOR');
    expect((await call(e.app, 'GET', '/api/projects/pa/agents/support-bot/aliases/staging/moves', { cookie: e.member })).json().code).toBe('ALIAS_NOT_FOUND');
  });

  it('path parts are checked in the handler: malformed → 404 with no agent or project query', async () => {
    const seen: string[] = [];
    const orig = e.pool.query.bind(e.pool) as (...a: unknown[]) => unknown;
    (e.pool as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) => { const t = typeof a[0] === 'string' ? a[0] : (a[0] as { text?: string })?.text; if (t) seen.push(t); return orig(...a); };
    try {
      const cases: Array<[string, string, string, unknown?]> = [
        ['GET', '/api/projects/pa/agents/Support_Bot', 'AGENT_NOT_FOUND'],
        ['GET', '/api/projects/pa/agents/support-bot/versions/0', 'VERSION_NOT_FOUND'],
        ['GET', '/api/projects/pa/agents/support-bot/versions/01', 'VERSION_NOT_FOUND'],
        ['GET', '/api/projects/pa/agents/support-bot/aliases/PROD/moves', 'ALIAS_NOT_FOUND'],
        ['POST', '/api/projects/pa/agents/%00x/versions', 'AGENT_NOT_FOUND', { config: cfg('x') }],
        ['PUT', '/api/projects/pa/agents/support-bot/aliases/Prod', 'ALIAS_NOT_FOUND', { version: 1, expectedVersion: null }],
      ];
      for (const [m, url, code, body] of cases) {
        seen.length = 0;
        const r = await call(e.app, m, url, { cookie: e.admin, ...(body !== undefined ? { body } : {}) });
        expect(r.statusCode, url).toBe(404);
        expect(r.json(), url).toMatchObject({ code, requestId: r.headers['x-request-id'] });
        expect(seen.filter((q) => /agent|FROM projects/.test(q)), url).toEqual([]);
      }
    } finally { (e.pool as unknown as { query: unknown }).query = orig; }
  });

  it('item 8: members read but get 403 on both writes; a cross-site write → 403 CSRF; nothing written', async () => {
    const n0 = await count(e.pool, `SELECT count(*)::int AS n FROM agent_versions`);
    const m0 = await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves`);
    expect((await create(e, 'support-bot', cfg('member try'), { cookie: e.member })).statusCode).toBe(403);
    expect((await move(e, 'support-bot', 'prod', 1, 5, e.member)).statusCode).toBe(403);
    for (const [method, url, body] of [['POST', '/api/projects/pa/agents/support-bot/versions', { config: cfg('csrf') }], ['PUT', '/api/projects/pa/agents/support-bot/aliases/prod', { version: 1, expectedVersion: 5 }]] as const) {
      const r = await call(e.app, method, url, { cookie: e.admin, body, headers: { 'sec-fetch-site': 'cross-site' } });
      expect(r.statusCode, url).toBe(403);
      expect(r.json().code).toBe('CSRF');
    }
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_versions`)).toBe(n0);
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves`)).toBe(m0);
  });
});

describeDb('/api agents: races and caps (D4, D5, D15, D21)', () => {
  let e: Env;
  beforeAll(async () => { e = await env(); }, 60_000);
  afterAll(async () => { await e.close(); });

  it('D4: 20 concurrent creates → versions 1..20, no gaps; a refused create leaves no gap', async () => {
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => create(e, 'race', cfg(`c${i}`))));
    expect(rs.map((r) => r.statusCode)).toEqual(Array(20).fill(201));
    expect(rs.map((r) => r.json().version as number).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // the newest version's config again (which cN won the last number is up to the race) → refused after the bump
    const newest = (await call(e.app, 'GET', '/api/projects/pa/agents/race/versions/20', { cookie: e.member })).json().config;
    expect((await create(e, 'race', newest)).statusCode).toBe(409);
    expect((await create(e, 'race', { ...cfg('x'), model: '' })).statusCode).toBe(400);
    expect((await create(e, 'race', cfg('next'))).json()).toEqual({ version: 21 });
  });

  it('9b: 20 concurrent identical creates → 1 created + 19 × 409 AGENT_VERSION_UNCHANGED', async () => {
    await create(e, 'same', cfg('base'));
    const rs = await Promise.all(Array.from({ length: 20 }, () => create(e, 'same', cfg('identical'))));
    const codes = rs.map((r) => (r.statusCode === 201 ? 'created' : r.json().code as string));
    expect(codes.filter((c) => c === 'created')).toHaveLength(1);
    expect(codes.filter((c) => c === 'AGENT_VERSION_UNCHANGED')).toHaveLength(19);
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_versions WHERE project_id = 'pa' AND agent_id = 'same'`)).toBe(2);
  });

  it('item 6: 20 concurrent moves from the same expected version → 1 move, 1 history row, 1 audit row, 19 × 409 ALIAS_MOVED; quiet losers', async () => {
    for (let i = 0; i < 21; i++) await create(e, 'mover', cfg(`m${i}`));
    await move(e, 'mover', 'prod', 1, null);
    const h0 = await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves WHERE agent_id = 'mover'`);
    const a0 = await count(e.pool, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'agent_alias_moved'`);
    e.logs.length = 0;
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => move(e, 'mover', 'prod', i + 2, 1, i % 2 ? e.admin : e.admin2)));
    const ok = rs.filter((r) => r.statusCode === 200);
    expect(ok).toHaveLength(1);
    expect(ok[0]!.json().moved).toBe(true);
    const losers = rs.filter((r) => r.statusCode === 409).map((r) => r.json());
    expect(losers).toHaveLength(19);
    for (const l of losers) expect(l).toMatchObject({ code: 'ALIAS_MOVED', current: ok[0]!.json().version, by: expect.stringMatching(/<(admin|ana)@example.com>/), at: expect.any(String) });
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves WHERE agent_id = 'mover'`)).toBe(h0 + 1);
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM audit_log WHERE action = 'agent_alias_moved'`)).toBe(a0 + 1);
    expect(warnLines(e)).toEqual([]);
  });

  it('item 6: 20 concurrent first moves of one new alias → 1 created, the rest 200 (same target) or 409; 1 history row', async () => {
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => move(e, 'mover', 'canary', (i % 2) + 1, null)));
    const created = rs.filter((r) => r.statusCode === 200 && r.json().moved === true);
    expect(created).toHaveLength(1);
    const target = created[0]!.json().version as number;
    for (const r of rs) {
      if (r === created[0]) continue;
      const b = r.json();
      if (r.statusCode === 200) expect(b).toMatchObject({ moved: false, version: target });
      else expect(b).toMatchObject({ code: 'ALIAS_MOVED', current: target });
    }
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves WHERE agent_id = 'mover' AND alias = 'canary'`)).toBe(1);
  });

  it('item 9 (r4 W1): 20 concurrent first moves of new aliases on an agent with 19 → 1 created, 19 × AGENT_LIMIT, no 40P01/503, < 1 s', async () => {
    await create(e, 'cap', cfg('one'));
    for (let i = 0; i < 19; i++) expect((await move(e, 'cap', `a${i}`, 1, null)).statusCode).toBe(200);
    e.logs.length = 0;
    const t0 = performance.now();
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => move(e, 'cap', `new${i}`, 1, null)));
    const ms = performance.now() - t0;
    process.stdout.write(`20 first moves at 19 aliases: ${Math.round(ms)} ms\n`);
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(1);
    const lim = rs.filter((r) => r.statusCode === 409).map((r) => r.json());
    expect(lim).toHaveLength(19);
    for (const l of lim) expect(l).toMatchObject({ code: 'AGENT_LIMIT', cap: 'aliasesPerAgent', limit: 20 });
    expect(rs.some((r) => r.statusCode === 503)).toBe(false);
    expect(ms).toBeLessThan(1_000);
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_aliases WHERE agent_id = 'cap'`)).toBe(20);
    expect(warnLines(e)).toEqual([]);
  });

  it('item 9 (r4 W4): two concurrent creates of new agents at 199 agents → 1 created + 1 × AGENT_LIMIT', async () => {
    const have = await count(e.pool, `SELECT count(*)::int AS n FROM agents WHERE project_id = 'pa'`);
    await e.pool.query(`INSERT INTO agents (project_id, agent_id) SELECT 'pa', 'filler-' || g FROM generate_series(1, $1::int) g`, [AGENT_CAPS.agentsPerProject - 1 - have]);
    const rs = await Promise.all([create(e, 'new-a', cfg('a')), create(e, 'new-b', cfg('b'))]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.statusCode === 409)!.json()).toMatchObject({ code: 'AGENT_LIMIT', cap: 'agentsPerProject', limit: 200 });
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agents WHERE project_id = 'pa'`)).toBe(200);
    // an existing agent still gets versions at the cap
    expect((await create(e, 'race', cfg('at the agents cap'))).statusCode).toBe(201);
    await e.pool.query(`DELETE FROM agents WHERE project_id = 'pa' AND agent_id LIKE 'filler-%'`);
  });

  it('item 9 (r3 V9): two concurrent 32 KiB creates on different agents at 256 MiB − 40 KiB → one 201, one 409 AGENT_LIMIT', async () => {
    const used = await count(e.pool, `SELECT coalesce(sum(config_bytes), 0)::int AS n FROM agent_versions WHERE project_id = 'pa'`);
    // one version row standing for the stored bytes (config_bytes is what the cap sums; D20 has no CHECK tying it to config)
    await e.pool.query(`INSERT INTO agents (project_id, agent_id) VALUES ('pa', 'bulk')`);
    await e.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pa', 'bulk', 1, '{}', $1, $2, 'seed')`, ['0'.repeat(64), AGENT_CAPS.configBytesPerProject - 40 * 1024 - used]);
    const big = (s: string) => cfg(s.repeat(32_000));
    const rs = await Promise.all([create(e, 'race', big('x')), create(e, 'same', big('y'))]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(rs.find((r) => r.statusCode === 409)!.json()).toMatchObject({ code: 'AGENT_LIMIT', cap: 'configBytesPerProject' });
    await e.pool.query(`DELETE FROM agents WHERE project_id = 'pa' AND agent_id = 'bulk'`);
  });

  it('the 1,000-versions cap → 409 AGENT_LIMIT and the counter stays (the bump rolls back)', async () => {
    await e.pool.query(`UPDATE agents SET next_version = 1001 WHERE project_id = 'pa' AND agent_id = 'cap'`);
    const r = await create(e, 'cap', cfg('one more'));
    expect(r.json()).toMatchObject({ code: 'AGENT_LIMIT', cap: 'versionsPerAgent', limit: 1000 });
    expect(await count(e.pool, `SELECT next_version AS n FROM agents WHERE project_id = 'pa' AND agent_id = 'cap'`)).toBe(1001);
    await e.pool.query(`UPDATE agents SET next_version = 2 WHERE project_id = 'pa' AND agent_id = 'cap'`);
  });

  it('an injected audit failure rolls the move and the create back (no alias change, no history row, no version, no bump)', async () => {
    await e.pool.query(`CREATE FUNCTION t_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action LIKE 'agent_%' THEN RAISE EXCEPTION 'injected'; END IF; RETURN NEW; END $$`);
    await e.pool.query(`CREATE TRIGGER t_fail_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION t_fail_audit()`);
    try {
      const alias0 = (await e.pool.query(`SELECT version, etag FROM agent_aliases WHERE agent_id = 'mover' AND alias = 'prod'`)).rows[0];
      const h0 = await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves`);
      const next0 = await count(e.pool, `SELECT next_version AS n FROM agents WHERE project_id = 'pa' AND agent_id = 'mover'`);
      expect((await move(e, 'mover', 'prod', alias0.version === 2 ? 3 : 2, alias0.version)).statusCode).toBe(500);
      expect((await e.pool.query(`SELECT version, etag FROM agent_aliases WHERE agent_id = 'mover' AND alias = 'prod'`)).rows[0]).toEqual(alias0);
      expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_alias_moves`)).toBe(h0);
      expect((await create(e, 'mover', cfg('audited'))).statusCode).toBe(500);
      expect(await count(e.pool, `SELECT next_version AS n FROM agents WHERE project_id = 'pa' AND agent_id = 'mover'`)).toBe(next0);
    } finally {
      await e.pool.query(`DROP TRIGGER t_fail_audit ON audit_log; DROP FUNCTION t_fail_audit()`);
    }
  });

  it('D21: a 40P01 raised inside the create (a stub trigger) → 503 DB_BUSY with retry-after: 2', async () => {
    await e.pool.query(`CREATE FUNCTION t_deadlock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'stub' USING ERRCODE = 'deadlock_detected'; END $$`);
    await e.pool.query(`CREATE TRIGGER t_deadlock BEFORE INSERT ON agent_versions FOR EACH ROW EXECUTE FUNCTION t_deadlock()`);
    try {
      const r = await create(e, 'mover', cfg('deadlocked'));
      expect(r.statusCode).toBe(503);
      expect(r.json()).toMatchObject({ code: 'DB_BUSY' });
      expect(r.headers['retry-after']).toBe('2');
    } finally {
      await e.pool.query(`DROP TRIGGER t_deadlock ON agent_versions; DROP FUNCTION t_deadlock()`);
    }
  });

  it('V8: a create racing a project delete → 404 NOT_FOUND, not 500', async () => {
    await e.pool.query(`INSERT INTO projects (id, name) VALUES ('pdel', 'D')`);
    const c = await e.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`DELETE FROM projects WHERE id = 'pdel'`);
      const pending = create(e, 'fresh', cfg('racing'), { project: 'pdel' });
      await new Promise((r) => setTimeout(r, 300));
      await c.query('COMMIT');
      const r = await pending;
      expect(r.statusCode, r.body).toBe(404);
      expect(r.json().code).toBe('NOT_FOUND');
    } finally { c.release(); }
  });
});

describeDb('/api agents: secrets and the PostgreSQL log (items 7, 7b; D2, D20)', () => {
  let e: Env;
  const pgLog = process.env['STEWARD_TEST_PG_LOG'];
  const logFrom = (): number => (pgLog && existsSync(pgLog) ? statSync(pgLog).size : 0);
  const logSince = (at: number): string | null => (pgLog && existsSync(pgLog) ? readFileSync(pgLog).subarray(at).toString('utf8') : null);
  beforeAll(async () => { e = await env(); }, 60_000);
  afterAll(async () => { await e.close(); });

  it('a planted secret → 400 naming path + class; the value is in no answer, log line, audit row or table', async () => {
    const secret = ['sk', 'proj', 'Q7rT9vX2bN4mK8pL1sD6fG3hJ5wE0yU2iO4aZ6cV8nB1mQ3'].join('-');
    const r = await create(e, 'bot', cfg(`Call the API with\n${secret}\nalways`));
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ code: 'AGENT_VERSION_SECRET', detail: expect.stringContaining('config.systemPrompt (api_key)') });
    expect(r.body).not.toContain(secret.slice(8, 30));
    expect(JSON.stringify(e.logs)).not.toContain(secret.slice(8, 30));
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM audit_log WHERE detail::text LIKE $1`, [`%${secret.slice(8, 30)}%`])).toBe(0);
    expect(await count(e.pool, `SELECT count(*)::int AS n FROM agent_versions`)).toBe(0);
  });

  it('7b: oversize, long-note, emoji-note and U+0000 bodies are judged in the route; no Failing row and no marker in the PG log', async () => {
    const at = logFrom();
    const M = 'P7MARKER';
    const tooBig = { ...cfg(`${M}${'a'.repeat(32_000)}`), tools: Array.from({ length: 128 }, (_, i) => `${M}${i}`.padEnd(128, '€')) };
    const cases: Array<[unknown, string | undefined, number, string?]> = [
      [tooBig, undefined, 400, 'config: larger than 65536 bytes'],
      [cfg(`${M} note`), 'x'.repeat(501), 400, 'note'],
      [cfg(`${M} emoji 501`), '😀'.repeat(501), 400, 'note'],
      [cfg(`${M}\u0000`), undefined, 400, 'config.systemPrompt'],
      [cfg(`${M} emoji 500`), '😀'.repeat(500), 201],
    ];
    for (const [config, note, status, detail] of cases) {
      const r = await create(e, 'logbot', config, note !== undefined ? { note } : {});
      expect(r.statusCode, r.body.slice(0, 200)).toBe(status);
      if (detail) expect(r.json().detail).toContain(detail);
      expect(r.body).not.toContain(M);
    }
    // a PK/trigger error from SQL logs keys and placeholders only (the trigger refuses an UPDATE)
    await e.pool.query(`UPDATE agent_versions SET note = 'x' WHERE agent_id = 'logbot'`).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 300));
    const text = logSince(at);
    if (text === null) { process.stdout.write('7b: NOTE the PG-log leg did not run: set STEWARD_TEST_PG_LOG\n'); return; }
    expect(text).toContain('agent_versions rows are immutable');
    expect(text).not.toContain('Failing row contains');
    expect(text).not.toContain(M);
  });

  it('7b (p9 c2/c3): with log_parameter_max_length_on_error raised for the database, a failing version insert still logs no bind value', async () => {
    if (!pgLog || !existsSync(pgLog)) { process.stdout.write('7b raised: NOTE the PG-log leg did not run\n'); return; }
    await e.pool.query(`ALTER DATABASE ${e.db.name} SET log_parameter_max_length_on_error = 64`);
    const raised = await env({ db: e.db });
    try {
      await raised.pool.query(`CREATE FUNCTION t_fail_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected version failure'; END $$`);
      await raised.pool.query(`CREATE TRIGGER t_fail_version BEFORE INSERT ON agent_versions FOR EACH ROW EXECUTE FUNCTION t_fail_version()`);
      expect((await raised.pool.query('SHOW log_parameter_max_length_on_error')).rows[0].log_parameter_max_length_on_error).toBe('64B');
      // the leg is live: the same failing insert without SET LOCAL logs its bind values
      const at0 = logFrom();
      await raised.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ($1, 'x', 1, $2::jsonb, $3, 1, 'x')`, ['pa', JSON.stringify({ systemPrompt: 'P7PROBE' }), '0'.repeat(64)]).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 300));
      expect(logSince(at0)).toContain('P7PROBE');
      // the route: SET LOCAL log_parameter_max_length_on_error = 0 first, so the same failure logs no parameter
      const at1 = logFrom();
      const r = await create(raised, 'raised', cfg('P7RAISED secret-ish prompt'));
      expect(r.statusCode).toBe(500);
      await new Promise((r2) => setTimeout(r2, 300));
      const text = logSince(at1)!;
      expect(text).toContain('injected version failure');
      expect(text).not.toContain('P7RAISED');
      expect(text).not.toContain('Failing row contains');
      // the move too (D20: every agent write transaction): a failing alias insert binds the mover's label, which here
      // carries a marker; with the raised setting it would be logged without the move's own SET LOCAL
      await raised.pool.query(`DROP TRIGGER t_fail_version ON agent_versions`);
      expect((await create(raised, 'raised', cfg('ok now'))).statusCode).toBe(201);
      await seedUser(raised.pool, { email: 'mark@example.com', role: 'admin', password: PW, name: 'P7MOVEMARK' });
      const mark = await login(raised.app, 'mark@example.com', PW);
      await raised.pool.query(`CREATE FUNCTION t_fail_alias() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected alias failure'; END $$`);
      await raised.pool.query(`CREATE TRIGGER t_fail_alias BEFORE INSERT ON agent_aliases FOR EACH ROW EXECUTE FUNCTION t_fail_alias()`);
      const at2 = logFrom();
      expect((await move(raised, 'raised', 'prod', 1, null, mark)).statusCode).toBe(500);
      await new Promise((r2) => setTimeout(r2, 300));
      const text2 = logSince(at2)!;
      expect(text2).toContain('injected alias failure');
      expect(text2).not.toContain('P7MOVEMARK');
    } finally {
      await raised.pool.query(`DROP TRIGGER IF EXISTS t_fail_version ON agent_versions; DROP FUNCTION IF EXISTS t_fail_version(); DROP TRIGGER IF EXISTS t_fail_alias ON agent_aliases; DROP FUNCTION IF EXISTS t_fail_alias()`);
      await raised.close();
    }
  });
});

describe('caps are the plan\'s (D15)', () => {
  it('200 agents, 1,000 versions, 20 aliases, 256 MiB', () => {
    expect(AGENT_CAPS).toEqual({ agentsPerProject: 200, versionsPerAgent: 1000, aliasesPerAgent: 20, configBytesPerProject: 268_435_456 });
  });
});

describe('7b (D20): the kept CHECK/NOT NULL columns of agent_versions get server-made values from createVersion', () => {
  it('version ≥ 1 from the counter, config_sha256 hex, bytes a number, a non-empty label; the config text is the canonical text', async () => {
    const calls: Array<{ sql: string; args: unknown[] }> = [];
    const fake = {
      query: async (sql: string, args: unknown[] = []) => {
        calls.push({ sql, args });
        if (/^SELECT 1 FROM agents/.test(sql)) return { rowCount: 0, rows: [] };
        if (/count\(\*\)/.test(sql)) return { rowCount: 1, rows: [{ n: 0 }] };
        if (/sum\(config_bytes\)/.test(sql)) return { rowCount: 1, rows: [{ b: '0' }] };
        if (/^UPDATE agents SET next_version/.test(sql)) return { rowCount: 1, rows: [{ version: 1 }] };
        return { rowCount: 1, rows: [] };
      },
    };
    const { createVersion } = await import('../src/agents/store.ts');
    const { validateVersionBody } = await import('../src/agents/validate.ts');
    const v = validateVersionBody({ config: cfg('hello'), note: 'n' });
    const o = await createVersion(fake as never, { projectId: 'pa', agentId: 'bot', canonical: v.canonical, sha256: v.sha256, bytes: v.bytes, note: v.note, createdByUserId: null, createdByLabel: 'local (logins off)' });
    expect(o).toEqual({ kind: 'created', version: 1 });
    // §6.4 order: SET LOCAL, the advisory lock, the caps, the agents upsert, the counter, the insert
    expect(calls.map((c) => c.sql.split(/\s+/).slice(0, 3).join(' '))).toEqual([
      'SET LOCAL log_parameter_max_length_on_error', 'SELECT pg_advisory_xact_lock(hashtextextended(\'agents:\' ||', 'SELECT 1 FROM',
      'SELECT count(*)::int AS', 'SELECT coalesce(sum(config_bytes), 0)::bigint::text', 'INSERT INTO agents', 'UPDATE agents SET', 'INSERT INTO agent_versions',
    ]);
    const ins = calls.at(-1)!.args;
    expect(ins[2]).toBe(1);
    expect(ins[3]).toBe(v.canonical);
    expect(ins[4]).toMatch(/^[0-9a-f]{64}$/);
    expect(ins[5]).toBe(Buffer.byteLength(v.canonical));
    expect(ins[8]).toBe('local (logins off)');
    // every statement takes its values as $n parameters (the STATEMENT log line never carries them)
    for (const c of calls) expect(c.sql).not.toContain('hello');
  });
});
