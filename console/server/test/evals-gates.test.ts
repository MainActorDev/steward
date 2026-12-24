/** Gate writes, Test this gate, suite and project deletes, the purge, the System row and retention (phase-8 plan D5,
 *  D10, D15, D25, D27; §13 items 9 (writes), 10, 12, 18, 19, 28; owner-approved additions 1, 5, 6) and the races the
 *  owner named: two admins saving one gate (one 200 + one 412), a gate save racing posts (each snapshot is the old
 *  gate or the new one, whole), a suite delete racing a post (no orphan case rows). */

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { createEvalPurger, purgeBatch } from '../src/jobs/eval-purge.ts';
import { startJobs } from '../src/jobs/runner.ts';
import { runRetention } from '../src/jobs/retention.ts';
import { gateEtag, NULL_GATE_ETAG, type Gate } from '../src/evals/verdict.ts';
import { SESSION_COOKIE } from '../src/accounts/sessions.ts';
import { EvalGateSaved, EvalGateTestResponse, EvalSuiteDeletePreview, EvalSuiteDeleted, GateChangedProblem, GateInvalidProblem } from '../src/read/schemas.ts';
import { call, login, makeApp, seedUser, testConfig, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const MAIN = 'refs/heads/main';
let seq = 0;
const body = (o: { suite?: string; failing?: number[]; n?: number; agent?: string | null; version?: string; ref?: string } = {}) => ({
  runKey: `gate-key-${String(++seq).padStart(6, '0')}`, suite: o.suite ?? 's1', git: { sha: 'abcdef1234567', ref: o.ref ?? MAIN },
  ...(o.agent === null ? {} : { agent: { id: o.agent ?? 'writer', version: o.version ?? '7', alias: 'prod' } }),
  cases: Array.from({ length: o.n ?? 10 }, (_, i) => ({ id: `c${i + 1}`, pass: !(o.failing ?? []).includes(i + 1), ...((o.failing ?? []).includes(i + 1) ? { detail: 'wrong' } : {}) })),
});

describeDb('eval gates, deletes and the purge', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  let admin2: string;
  let member: string;
  let key: string;
  const post = async (b: unknown, k = key) => {
    const r = await t.app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, payload: JSON.stringify(b) });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };
  // every gate answer parses with its response schema (stage 8.3: the web imports these types, never copies)
  const put = async (suite: string, gate: unknown, headers: Record<string, string>, cookie = admin, project = 'pg') => {
    const r = await call(t.app, 'PUT', `/api/projects/${project}/evals/${suite}/gate`, { cookie, body: { gate }, headers });
    if (r.statusCode < 300) EvalGateSaved.parse(r.json());
    if (r.statusCode === 412) GateChangedProblem.parse(r.json());
    if (r.statusCode === 400) GateInvalidProblem.parse(r.json());
    return r;
  };
  const count = async (sql: string, a: unknown[] = []): Promise<number> => (await t.pool.query(sql, a)).rows[0].n as number;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin', name: 'Ada' });
    await seedUser(t.pool, { email: 'ana@example.com', role: 'admin', name: 'Ana' });
    await seedUser(t.pool, { email: 'm@example.com', role: 'member' });
    admin = await login(t.app, 'admin@example.com');
    admin2 = await login(t.app, 'ana@example.com');
    member = await login(t.app, 'm@example.com');
    key = (await seedKey(t.pool, 'pg', { scope: 'evals' })).key;
    await t.pool.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pg', 'writer', 9)`);
    await t.pool.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pg', 'writer', 7, '{}', repeat('a', 64), 2, 't')`);
    await t.pool.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pg', 'writer', 'prod', 7, repeat('0', 32), 't')`);
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  describe('gate PUT (D5, D25)', () => {
    const G = { minPassRate: 0.9, baseline: { alias: 'prod' } };
    const NORMAL: Gate = { minPassRate: 0.9, baseline: { alias: 'prod', ref: MAIN, maxPassRateDrop: 0, noNewFailures: false }, onMissingBaseline: 'pass' };
    let etag: string;

    it('creating a suite by its first gate: no precondition → 428; If-None-Match: * → 201 with the normalised gate, ETag and audit', async () => {
      expect((await put('gs', G, {})).json().code).toBe('PRECONDITION_REQUIRED');
      const r = await put('gs', G, { 'if-none-match': '*' });
      expect(r.statusCode, r.body).toBe(201);
      etag = gateEtag(NORMAL);
      expect(r.headers['etag']).toBe(`"${etag}"`);
      expect(r.json()).toMatchObject({ suite: 'gs', gate: NORMAL, gateEtag: etag, gateUpdatedBy: 'Ada <admin@example.com>', gateUpdatedAt: expect.any(String) });
      const a = (await t.pool.query(`SELECT actor_label, target_type, target_id, detail FROM audit_log WHERE action = 'eval_gate_changed'`)).rows;
      expect(a).toEqual([{ actor_label: 'Ada <admin@example.com>', target_type: 'eval_suite', target_id: 'pg/gs', detail: { projectId: 'pg', suite: 'gs', from: null, to: NORMAL, created: true } }]);
      // If-None-Match: * on a suite that exists → 412 GATE_CHANGED with the current gate
      expect((await put('gs', G, { 'if-none-match': '*' })).json()).toMatchObject({ code: 'GATE_CHANGED', current: { gateEtag: etag } });
    });

    it('changing: no If-Match → 428; stale → 412 GATE_CHANGED carrying the current gate, its ETag, who and when; fresh → 200', async () => {
      const next = { ...G, minPassRate: 0.95 };
      expect((await put('gs', next, {})).statusCode).toBe(428);
      const stale = await put('gs', next, { 'if-match': `"${'f'.repeat(32)}"` });
      expect(stale.statusCode).toBe(412);
      expect(stale.json()).toMatchObject({ code: 'GATE_CHANGED', current: { gate: NORMAL, gateEtag: etag, gateUpdatedBy: 'Ada <admin@example.com>', gateUpdatedAt: expect.any(String) } });
      const ok = await put('gs', next, { 'if-match': `"${etag}"` }, admin2);
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json()).toMatchObject({ gate: { minPassRate: 0.95 }, gateUpdatedBy: 'Ana <ana@example.com>' });
      etag = ok.json().gateEtag as string;
      expect((await call(t.app, 'GET', '/api/projects/pg/evals/gs', { cookie: member })).json().gateEtag).toBe(etag);
    });

    it('an unchanged save → 200 with no new audit row; clearing → the ETag of null; the D5 defaults are filled in', async () => {
      const before = await count(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'eval_gate_changed'`);
      const same = await put('gs', { minPassRate: 0.95, baseline: { alias: 'prod', ref: MAIN, maxPassRateDrop: 0, noNewFailures: false } }, { 'if-match': `"${etag}"` });
      expect(same.statusCode).toBe(200);
      expect(same.json().gateEtag).toBe(etag);
      expect(await count(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'eval_gate_changed'`)).toBe(before);
      const cleared = await put('gs', null, { 'if-match': `"${etag}"` });
      expect(cleared.json()).toMatchObject({ gate: null, gateEtag: NULL_GATE_ETAG });
      etag = NULL_GATE_ETAG;
    });

    it('GATE_INVALID names the field; members → 403; a write without Sec-Fetch-Site → 403 CSRF', async () => {
      const bad: Array<[unknown, string]> = [
        [{}, 'gate'], [{ minPassRate: 1.5 }, 'gate.minPassRate'], [{ baseline: { alias: 'Prod' } }, 'gate.baseline.alias'],
        [{ baseline: { alias: 'prod', ref: 'main' } }, 'gate.baseline.ref'], [{ minPassRate: 1, extra: 1 }, 'gate'],
        [{ minScores: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}`, 1])) }, 'gate.minScores'],
        [{ minPassRate: 1, onMissingBaseline: 'skip' }, 'gate.onMissingBaseline'], [{ baseline: { alias: 'prod', maxPassRateDrop: -0.1 } }, 'gate.baseline.maxPassRateDrop'],
      ];
      for (const [g, path] of bad) {
        const r = await put('gs', g, { 'if-match': `"${etag}"` });
        expect(r.statusCode, JSON.stringify(g)).toBe(400);
        expect(r.json(), JSON.stringify(g)).toMatchObject({ code: 'GATE_INVALID', path });
      }
      expect((await put('gs', G, { 'if-match': `"${etag}"` }, member)).statusCode).toBe(403);
      const csrf = await t.app.inject({ method: 'PUT', url: '/api/projects/pg/evals/gs/gate', headers: { host: 'localhost:7430', cookie: `${SESSION_COOKIE}=${admin}`, 'content-type': 'application/json', 'sec-fetch-site': 'cross-site', 'if-match': `"${etag}"` }, payload: JSON.stringify({ gate: G }) });
      expect(csrf.statusCode, csrf.body).toBe(403);
      expect(csrf.json().code).toBe('CSRF');
    });

    it('race: two admins save the gate at once with the same If-Match → one 200, one 412', async () => {
      const cur = (await call(t.app, 'GET', '/api/projects/pg/evals/gs', { cookie: member })).json().gateEtag as string;
      const [a, b] = await Promise.all([
        put('gs', { minPassRate: 0.5 }, { 'if-match': `"${cur}"` }, admin),
        put('gs', { minPassRate: 0.6 }, { 'if-match': `"${cur}"` }, admin2),
      ]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 412]);
      const loser = a.statusCode === 412 ? a : b;
      const winner = a.statusCode === 200 ? a : b;
      expect(loser.json().current.gateEtag).toBe(winner.json().gateEtag);
    });

    it('race: a gate save among 12 concurrent posts — every snapshot is the old gate or the new one, whole', async () => {
      const cur = (await call(t.app, 'GET', '/api/projects/pg/evals/gs', { cookie: member })).json().gateEtag as string;
      const before = await count(`SELECT count(*)::int AS n FROM eval_runs WHERE project_id = 'pg' AND suite = 'gs'`);
      const posts = Array.from({ length: 12 }, () => post(body({ suite: 'gs', failing: [1] })));
      const [r] = await Promise.all([put('gs', { minPassRate: 0.95, onMissingBaseline: 'fail' }, { 'if-match': `"${cur}"` }), ...posts]);
      expect(r.statusCode, r.body).toBe(200);
      const rows = (await t.pool.query(`SELECT verdict, verdict_detail FROM eval_runs WHERE project_id = 'pg' AND suite = 'gs' ORDER BY received_at OFFSET $1`, [before])).rows as Array<{ verdict: string; verdict_detail: { gate: Gate | null; gateEtag: string } }>;
      expect(rows).toHaveLength(12);
      for (const x of rows) {
        expect([cur, r.json().gateEtag]).toContain(x.verdict_detail.gateEtag);
        expect(gateEtag(x.verdict_detail.gate)).toBe(x.verdict_detail.gateEtag); // the snapshot's gate and ETag belong together
        expect(x.verdict).toBe(x.verdict_detail.gateEtag === cur ? 'pass' : 'fail'); // 0.5 passes 0.9; 0.95 fails it
      }
    });
  });

  describe('Test this gate (addition 1)', () => {
    it('the suite\'s last run and the 30 before it, judged by the same verdict function; read-only; admin only', async () => {
      for (let i = 0; i < 20; i++) expect((await post(body({ suite: 'tg' }))).status).toBe(201);
      for (let i = 0; i < 10; i++) expect((await post(body({ suite: 'tg', failing: [2, 3] }))).status).toBe(201);
      await post(body({ suite: 'tg', failing: [4] })); // the 31st before the last → outside the 30
      const last = await post(body({ suite: 'tg', failing: [4, 5] }));
      const writes = async () => [await count('SELECT count(*)::int AS n FROM eval_runs'), await count('SELECT count(*)::int AS n FROM audit_log'), await count('SELECT count(*)::int AS n FROM eval_suites')];
      const w0 = await writes();
      const r = await call(t.app, 'POST', '/api/projects/pg/evals/tg/gate/test', { cookie: admin, body: { gate: { minPassRate: 0.85 } } });
      expect(r.statusCode, r.body).toBe(200);
      EvalGateTestResponse.parse(r.json());
      expect(r.json()).toMatchObject({
        lastRun: { runId: last.body['id'], storedVerdict: 'none', verdict: 'fail', reasons: ["pass rate 80% is below the minimum 85%"] },
        previous: { runs: 30, wouldPass: 20, wouldFail: 10 },
      });
      expect(await writes()).toEqual(w0);
      expect((await call(t.app, 'POST', '/api/projects/pg/evals/tg/gate/test', { cookie: member, body: { gate: { minPassRate: 0.85 } } })).statusCode).toBe(403);
      expect((await call(t.app, 'POST', '/api/projects/pg/evals/tg/gate/test', { cookie: admin, body: { gate: { minPassRate: 2 } } })).json().code).toBe('GATE_INVALID');
      expect((await call(t.app, 'POST', '/api/projects/pg/evals/nope/gate/test', { cookie: admin, body: { gate: { minPassRate: 0.5 } } })).json().code).toBe('SUITE_NOT_FOUND');
    });

    it('baselines are judged as of each run: the newest main run STORED as passing, received BEFORE it (never itself or later)', async () => {
      // a recorded gate so the runs are stored with verdict pass (a baseline is a run that passed when it was posted)
      await t.pool.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag) VALUES ('pg', 'tb', '{"minPassRate":0.5,"onMissingBaseline":"pass"}', repeat('c', 32))`);
      const a = await post(body({ suite: 'tb' }));
      await post(body({ suite: 'tb', failing: [4] }));
      const r = await call(t.app, 'POST', '/api/projects/pg/evals/tb/gate/test', { cookie: admin, body: { gate: { baseline: { alias: 'prod', noNewFailures: true } } } });
      EvalGateTestResponse.parse(r.json());
      expect(r.json().lastRun).toMatchObject({ verdict: 'fail', baseline: { runId: a.body['id'] } });
      expect(r.json().lastRun.reasons).toContain('1 case fails that passed on the baseline');
      expect(r.json().previous).toEqual({ runs: 1, wouldPass: 1, wouldFail: 0 }); // run a: no baseline before it → pass with the note
    });
    it('a baseline received in the same millisecond as the judged run still counts (microseconds, never a JS Date)', async () => {
      await t.pool.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag) VALUES ('pg', 'tm', '{"minPassRate":0.5,"onMissingBaseline":"pass"}', repeat('c', 32))`);
      const a = await post(body({ suite: 'tm' }));
      const b = await post(body({ suite: 'tm', failing: [4] }));
      // eval_runs rows are immutable (trigger): set the two times past it, in one transaction, as a test fixture only
      const c = await t.pool.connect();
      try {
        await c.query('BEGIN'); await c.query('SET LOCAL session_replication_role = replica');
        await c.query(`UPDATE eval_runs SET received_at = $2 WHERE id = $1`, [a.body['id'], '2026-12-20 09:00:00.000100+00']);
        await c.query(`UPDATE eval_runs SET received_at = $2 WHERE id = $1`, [b.body['id'], '2026-12-20 09:00:00.000400+00']);
        await c.query('COMMIT');
      } finally { c.release(); }
      const r = await call(t.app, 'POST', '/api/projects/pg/evals/tm/gate/test', { cookie: admin, body: { gate: { baseline: { alias: 'prod', noNewFailures: true } } } });
      expect(r.json().lastRun).toMatchObject({ runId: b.body['id'], verdict: 'fail', baseline: { runId: a.body['id'] } });
    });

    it('owner ruling (8.3): one scenario\'s reasons are byte-identical in the /v1 answer, the stored run, Test this gate and the CLI\'s printed lines, in the design\'s wording', async () => {
      const G: Gate = { minPassRate: 0.9, minScores: { helpfulness: 0.8 }, baseline: { alias: 'prod', ref: MAIN, maxPassRateDrop: 0.05, noNewFailures: true }, onMissingBaseline: 'pass' };
      await t.pool.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag) VALUES ('pg', 'bx', $1, $2)`, [JSON.stringify(G), gateEtag(G)]);
      const scored = (b: ReturnType<typeof body>, h: number) => ({ ...b, cases: b.cases.map((c) => ({ ...c, scores: { helpfulness: h } })) });
      expect((await post(scored(body({ suite: 'bx', n: 20 }), 0.9))).body['verdict']).toBe('pass'); // the baseline (no baseline before it → pass)
      const failing = scored(body({ suite: 'bx', n: 20, failing: [2, 5, 9] }), 0.79);
      const want = ['pass rate 85% is below the minimum 90%', 'helpfulness mean 0.79 is below 0.80', 'pass rate dropped 15 pts vs the baseline (max 5)', '3 cases fail that passed on the baseline'];
      const answer = (await post(failing)).body; // the /v1 answer (a failed run is never a baseline, so the CLI's run below meets the same one)
      const viaCli = { ...failing, runKey: `${failing.runKey}-cli` };
      // the CLI: the released bin as a child process against this Console, listening
      await t.app.listen({ host: '127.0.0.1', port: 0 });
      const dir = mkdtempSync(join(tmpdir(), 'steward-eval-reasons-'));
      const file = join(dir, 'results.json');
      writeFileSync(file, JSON.stringify({ stewardEvalResults: 1, runs: [viaCli] }));
      let out = '';
      try {
        await promisify(execFile)(process.execPath, ['--import', 'tsx', 'bin/steward-eval.ts', 'post', file], { cwd: fileURLToPath(new URL('../../../', import.meta.url)), env: { PATH: process.env['PATH'] ?? '', STEWARD_CONSOLE_URL: `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`, STEWARD_CONSOLE_KEY: key }, timeout: 60_000 });
      } catch (e) { out = String((e as { stderr?: string }).stderr ?? ''); }
      rmSync(dir, { recursive: true, force: true });
      const printed = out.split('\n').filter((l) => l.startsWith('  - ')).map((l) => l.slice(4));
      const stored = (await t.pool.query(`SELECT verdict_detail->'reasons' AS r FROM eval_runs WHERE project_id = 'pg' AND run_key = $1`, [viaCli.runKey])).rows[0].r as string[];
      const tested = (await call(t.app, 'POST', '/api/projects/pg/evals/bx/gate/test', { cookie: admin, body: { gate: G } })).json().lastRun.reasons as string[];
      for (const got of [printed, stored, answer['reasons'], tested]) expect(JSON.stringify(got)).toBe(JSON.stringify(want));
    }, 120_000);
  });

  describe('suite delete (D27), project delete (D10), the purge, the System row', () => {
    it('preview { runs, approxCases }; DELETE needs If-Match (428/412); then the runs are queued, the suite gone, audited', async () => {
      for (let i = 0; i < 3; i++) await post(body({ suite: 'del', failing: [1] }));
      const pv = (await call(t.app, 'GET', '/api/projects/pg/evals/del/delete-preview', { cookie: admin })).json();
      expect(pv).toMatchObject({ suite: 'del', runs: 3, approxCases: 30, gateEtag: NULL_GATE_ETAG });
      EvalSuiteDeletePreview.parse(pv);
      GateChangedProblem.parse((await call(t.app, 'DELETE', '/api/projects/pg/evals/del', { cookie: admin, headers: { 'if-match': `"${'e'.repeat(32)}"` } })).json());
      expect((await call(t.app, 'GET', '/api/projects/pg/evals/del/delete-preview', { cookie: member })).statusCode).toBe(403);
      expect((await call(t.app, 'DELETE', '/api/projects/pg/evals/del', { cookie: admin })).statusCode).toBe(428);
      expect((await call(t.app, 'DELETE', '/api/projects/pg/evals/del', { cookie: admin, headers: { 'if-match': `"${'f'.repeat(32)}"` } })).statusCode).toBe(412);
      const r = await call(t.app, 'DELETE', '/api/projects/pg/evals/del', { cookie: admin, headers: { 'if-match': `"${NULL_GATE_ETAG}"` } });
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toEqual({ deleted: 'del', runs: 3, approxCases: 30 });
      EvalSuiteDeleted.parse(r.json());
      expect(await count(`SELECT count(*)::int AS n FROM eval_suites WHERE project_id = 'pg' AND suite = 'del'`)).toBe(0);
      expect(await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'pg'`)).toBe(3);
      expect(await count(`SELECT count(*)::int AS n FROM eval_results x WHERE project_id = 'pg' AND NOT EXISTS (SELECT 1 FROM eval_runs r WHERE r.project_id = x.project_id AND r.id = x.run_id)`)).toBe(30); // loose until purged
      expect((await t.pool.query(`SELECT detail FROM audit_log WHERE action = 'eval_suite_deleted'`)).rows[0].detail).toEqual({ projectId: 'pg', suite: 'del', runs: 3, approxCases: 30, gate: null });
      const sys = (await call(t.app, 'GET', '/api/system', { cookie: admin })).json().evalPurge;
      expect(sys).toMatchObject({ runs: 3, approxCases: 30, startedAt: expect.any(String), waiting: null });
      const d = await createEvalPurger({ pool: t.pool, pauseMs: 0 }).drain();
      expect(d).toMatchObject({ runs: 3, caseRows: 33 }); // 30 results + 3 details
      expect((await call(t.app, 'GET', '/api/system', { cookie: admin })).json().evalPurge).toEqual({ runs: 0, approxCases: 0, startedAt: null, waiting: null, lastError: null });
    });

    it('race: a suite delete against concurrent posts to it leaves no orphan case rows (every case row\'s run exists or is queued)', async () => {
      for (let round = 0; round < 5; round++) {
        await post(body({ suite: 'racy' }));
        const etag = (await call(t.app, 'GET', '/api/projects/pg/evals/racy', { cookie: member })).json().gateEtag as string;
        const [del, ...posts] = await Promise.all([
          call(t.app, 'DELETE', '/api/projects/pg/evals/racy', { cookie: admin, headers: { 'if-match': `"${etag}"` } }),
          ...Array.from({ length: 4 }, () => post(body({ suite: 'racy', failing: [2] }))),
        ]);
        expect(del.statusCode, del.body).toBe(200);
        for (const p of posts) expect(p.status).toBe(201);
        expect(await count(`SELECT count(*)::int AS n FROM eval_results x WHERE project_id = 'pg'
          AND NOT EXISTS (SELECT 1 FROM eval_runs r WHERE r.project_id = x.project_id AND r.id = x.run_id)
          AND NOT EXISTS (SELECT 1 FROM eval_purge_runs q WHERE q.project_id = x.project_id AND q.run_id = x.run_id)`)).toBe(0);
      }
      await createEvalPurger({ pool: t.pool, pauseMs: 0 }).drain();
    });

    it('project delete queues every run; a re-created project with the purge pending previews 0 (item 28); jobs off → waiting', async () => {
      const k = (await seedKey(t.pool, 'gone', { scope: 'evals' })).key;
      for (let i = 0; i < 2; i++) expect((await post(body({ suite: 'x', agent: null }), k)).status).toBe(201);
      const del = await call(t.app, 'DELETE', '/api/projects/gone', { cookie: admin, body: { confirm: 'gone' } });
      expect(del.statusCode, del.body).toBe(200);
      expect(await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'gone'`)).toBe(2);
      // D10: the request only queues; the case rows stay (loose) until the purge, never deleted inside the request
      expect(await count(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = 'gone'`)).toBe(20);
      expect((await call(t.app, 'POST', '/api/projects', { cookie: admin, body: { id: 'gone', name: 'again' } })).statusCode).toBe(201);
      const pv = (await call(t.app, 'GET', '/api/projects/gone/delete-preview', { cookie: admin })).json();
      expect(pv.approxEvalCases).toBe(0);
      const off = await makeApp(db, { jobs: false });
      try {
        const sc = await login(off.app, 'admin@example.com');
        expect((await call(off.app, 'GET', '/api/system', { cookie: sc })).json().evalPurge).toMatchObject({ runs: 2, approxCases: 20, waiting: 'jobs_off' });
      } finally { await off.close(); }
      await createEvalPurger({ pool: t.pool, pauseMs: 0 }).drain();
      expect(await count(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = 'gone'`)).toBe(0);
    });

    it('the purge: 25 runs per transaction; a crash mid-batch rolls back and the next pass resumes; SKIP LOCKED never waits', async () => {
      await t.pool.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT 'lost', gen_random_uuid(), 2 FROM generate_series(1, 60)`);
      await t.pool.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass) SELECT project_id, run_id, c, true FROM eval_purge_runs, (VALUES ('a'), ('b')) v(c) WHERE project_id = 'lost'`);
      const boom = createEvalPurger({ pool: t.pool, pauseMs: 0, hooks: { afterCaseDelete: async () => { throw new Error('crash'); } } });
      await expect(boom.drain()).rejects.toThrow('crash');
      expect(await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'lost'`)).toBe(60);
      expect(await count(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = 'lost'`)).toBe(120);
      // another session holds the 10 oldest queue rows: a batch takes other rows at once instead of waiting
      const holder = await t.pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(`SELECT 1 FROM eval_purge_runs WHERE project_id = 'lost' ORDER BY queued_at, project_id, run_id LIMIT 10 FOR UPDATE`);
        const t0 = performance.now();
        const b = await purgeBatch(t.pool);
        expect(b.runs).toBe(25);
        expect(performance.now() - t0).toBeLessThan(2000);
      } finally { await holder.query('ROLLBACK'); holder.release(); }
      const rest = await createEvalPurger({ pool: t.pool, pauseMs: 0 }).drain();
      expect(rest).toMatchObject({ runs: 35, batches: 2 });
      expect(await count(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = 'lost'`)).toBe(0);
    });

    it('ruling on 31: a failed batch shows on System as lastError { at, code } (code only); the next batch clears it', async () => {
      let fail = true;
      const planted = 'PLANTED-purge-message-7f3a';
      const p = createEvalPurger({ pool: t.pool, pauseMs: 0, pollMs: 20, hooks: { afterCaseDelete: async () => { if (fail) throw Object.assign(new Error(planted), { code: '57014' }); } } });
      const withPurger = await makeApp(db, {}, { evalPurger: p });
      try {
        const sc = await login(withPurger.app, 'admin@example.com');
        const sys = async () => (await call(withPurger.app, 'GET', '/api/system', { cookie: sc }));
        expect((await sys()).json().evalPurge.lastError).toBeNull();
        await t.pool.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) VALUES ('err', gen_random_uuid(), 0)`);
        p.start();
        for (let i = 0; i < 100 && p.lastError() === null; i++) await new Promise((r) => setTimeout(r, 20));
        const r = await sys();
        expect(r.json().evalPurge.lastError).toEqual({ at: expect.any(String), code: '57014' });
        expect(r.body).not.toContain(planted);
        fail = false;
        for (let i = 0; i < 100 && p.lastError() !== null; i++) await new Promise((r2) => setTimeout(r2, 20));
        expect((await sys()).json().evalPurge.lastError).toBeNull();
        expect(await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'err'`)).toBe(0);
      } finally { await p.stop(); await withPurger.close(); }
    });

    it('integration: startJobs runs the purger on the jobs leader only; the follower purges after it takes over', async () => {
      const config = { databaseUrl: db.url, backupDir: null, backupKeep: 14 };
      const pa = createEvalPurger({ pool: t.pool, pauseMs: 0, pollMs: 20 });
      const pb = createEvalPurger({ pool: t.pool, pauseMs: 0, pollMs: 20 });
      const one = startJobs({ pool: t.pool, config, retryMs: 200, tickMs: 60_000, evalPurger: pa });
      const until = async (what: string, f: () => boolean | Promise<boolean>, ms = 10_000) => {
        const end = Date.now() + ms;
        while (!(await f())) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 20)); }
      };
      let two: ReturnType<typeof startJobs> | null = null;
      try {
        await until('one leads', () => one.leader.leading());
        two = startJobs({ pool: t.pool, config, retryMs: 200, tickMs: 60_000, evalPurger: pb });
        await new Promise((r) => setTimeout(r, 400));
        expect([pa.running(), pb.running()]).toEqual([true, false]);
        await t.pool.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT 'lead', gen_random_uuid(), 0 FROM generate_series(1, 30)`);
        await until('the leader purges', async () => (await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'lead'`)) === 0);
        await one.stop();
        expect(pa.running()).toBe(false);
        await until('two leads', () => two!.leader.leading());
        expect(pb.running()).toBe(true);
        await t.pool.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) VALUES ('lead', gen_random_uuid(), 0)`);
        await until('the new leader purges', async () => (await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'lead'`)) === 0);
      } finally { await one.stop(); await two?.stop(); }
    }, 30_000);

    it('the purge loop runs on its own and stops cleanly', async () => {
      await t.pool.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) VALUES ('loop', gen_random_uuid(), 0)`);
      const p = createEvalPurger({ pool: t.pool, pauseMs: 0, pollMs: 20 });
      p.start();
      for (let i = 0; i < 100 && (await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'loop'`)) > 0; i++) await new Promise((r) => setTimeout(r, 20));
      await p.stop();
      expect(await count(`SELECT count(*)::int AS n FROM eval_purge_runs WHERE project_id = 'loop'`)).toBe(0);
    });
  });

  it('retention: case details follow the approvals rule (≤ 30 days), case rows the span retention; run rows stay', async () => {
    await t.pool.query(`INSERT INTO projects (id, name, retention_spans_days) VALUES ('ret', 'R', 60)`);
    await t.pool.query(`INSERT INTO eval_suites (project_id, suite) VALUES ('ret', 's')`);
    const id = (await t.pool.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, cases, passed, verdict, verdict_detail, received_at)
      VALUES ('ret', 's', 'ret-key-0001', repeat('a', 64), 2, 1, 'none', '{}', now() - interval '45 days') RETURNING id`)).rows[0].id;
    await t.pool.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass, received_at) VALUES ('ret', $1, 'a', true, now() - interval '45 days'), ('ret', $1, 'b', false, now() - interval '45 days')`, [id]);
    await t.pool.query(`INSERT INTO eval_case_details (project_id, run_id, case_id, detail, received_at) VALUES ('ret', $1, 'b', 'x', now() - interval '45 days')`, [id]);
    await runRetention(t.pool, new Date());
    expect(await count(`SELECT count(*)::int AS n FROM eval_case_details WHERE project_id = 'ret'`)).toBe(0); // 45 > 30
    expect(await count(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = 'ret'`)).toBe(2);     // 45 < 60
    await runRetention(t.pool, new Date(Date.now() + 20 * 86_400_000));
    expect(await count(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = 'ret'`)).toBe(0);     // 65 > 60
    expect(await count(`SELECT count(*)::int AS n FROM eval_runs WHERE project_id = 'ret'`)).toBe(1);        // forever
  });
});

describeDb('gate and delete routes: nothing planted reaches answers, the server log, audit or the PostgreSQL log (§15; item 26)', () => {
  const M = 'P8GATELEAK';
  const SECRETISH = 'AKIAIOSFODNN7EXAMPLE';
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); });
  afterAll(async () => { await db.drop(); });

  it('answers never echo an unknown field or a refused score name; the server log and audit carry no case text', async () => {
    const logs: string[] = [];
    const pool = createPool(db.url, { max: 5 });
    const app = buildApp({ config: testConfig(db, { logLevel: 'info', jobs: false }), pool, logStream: new Writable({ write(chunk, _e, cb) { logs.push(String(chunk)); cb(); } }), ingestBucket: noLimit() });
    await app.ready();
    try {
      await seedUser(pool, { email: 'admin@example.com', role: 'admin' });
      const cookie = await login(app, 'admin@example.com');
      const key = (await seedKey(pool, 'lk', { scope: 'evals' })).key;
      const posted = await app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        payload: JSON.stringify({ runKey: 'leak-key-000001', suite: 's', cases: [{ id: 'c1', pass: false, detail: `judge says ${M} case text` }] }) });
      expect(posted.statusCode, posted.body).toBe(201);
      const bad = [{ [SECRETISH]: 1, minPassRate: 1 }, { minScores: { [SECRETISH]: 0.5 } }, { baseline: { alias: 'prod', [SECRETISH]: true } }];
      for (const g of bad) {
        const r = await call(app, 'PUT', '/api/projects/lk/evals/s/gate', { cookie, body: { gate: g }, headers: { 'if-match': `"${NULL_GATE_ETAG}"` } });
        expect(r.statusCode).toBe(400);
        expect(r.body).not.toContain(SECRETISH);
        const t2 = await call(app, 'POST', '/api/projects/lk/evals/s/gate/test', { cookie, body: { gate: g } });
        expect(t2.statusCode).toBe(400);
        expect(t2.body).not.toContain(SECRETISH);
      }
      const ok = await call(app, 'PUT', '/api/projects/lk/evals/s/gate', { cookie, body: { gate: { minPassRate: 1, baseline: { alias: 'prod', ref: `refs/heads/${M}` } } }, headers: { 'if-match': `"${NULL_GATE_ETAG}"` } });
      expect(ok.statusCode, ok.body).toBe(200);
      expect((await call(app, 'POST', '/api/projects/lk/evals/s/gate/test', { cookie, body: { gate: { minPassRate: 1 } } })).statusCode).toBe(200);
      const del = await call(app, 'DELETE', '/api/projects/lk/evals/s', { cookie, headers: { 'if-match': `"${ok.json().gateEtag}"` } });
      expect(del.statusCode, del.body).toBe(200);
      await createEvalPurger({ pool, pauseMs: 0 }).drain();
      const all = logs.join('');
      expect(all).toContain('/api/projects/lk/evals/s/gate'); // the leg is live: requests are logged
      expect(all).not.toContain(M);
      expect(all).not.toContain(SECRETISH);
      const audit = JSON.stringify((await pool.query(`SELECT action, detail FROM audit_log WHERE action LIKE 'eval_%'`)).rows);
      expect(audit).toContain('eval_gate_changed');
      expect(audit).not.toContain('case text');
      expect(audit).not.toContain(SECRETISH);
    } finally { await app.close(); await pool.end(); }
  });

  it('PG log: a failing gate write and a failing suite delete log no gate content (the evals: SET LOCAL covers both)', async () => {
    const pgLog = process.env['STEWARD_TEST_PG_LOG'];
    if (!pgLog || !existsSync(pgLog)) {
      // CI wires the log (check.yml restarts Postgres with --log): there the leg must run, never pass with a note
      if (process.env['CI']) throw new Error('CI must run the PG-log leg: set STEWARD_TEST_PG_LOG to the server log file');
      process.stdout.write('PG-log leg did not run: set STEWARD_TEST_PG_LOG\n');
      return;
    }
    const logFrom = (): number => statSync(pgLog).size;
    const logSince = (at: number): string => readFileSync(pgLog).subarray(at).toString('utf8');
    const setup = await makeApp(db);
    await setup.pool.query(`ALTER DATABASE ${db.name} SET log_parameter_max_length_on_error = 64`);
    await setup.close();
    const t = await makeApp(db);
    try {
      await seedUser(t.pool, { email: 'a2@example.com', role: 'admin' });
      const cookie = await login(t.app, 'a2@example.com');
      await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pgl', 'P') ON CONFLICT DO NOTHING`);
      // the leg is live: a failing statement outside the routes logs its bind values
      const at0 = logFrom();
      await t.pool.query(`INSERT INTO eval_suites (project_id, suite, gate_updated_by_label) VALUES ('no-such', 's', $1)`, [`${M}PROBE`]).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 300));
      expect(logSince(at0)).toContain(`${M}PROBE`);
      await t.pool.query(`CREATE FUNCTION t_gate_boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF TG_OP = 'DELETE' OR NEW.gate::text LIKE '%boom%' THEN RAISE EXCEPTION 'gate write refused by the test trigger'; END IF; RETURN NEW; END $$`);
      await t.pool.query(`CREATE TRIGGER t_gate_boom BEFORE INSERT OR UPDATE OR DELETE ON eval_suites FOR EACH ROW EXECUTE FUNCTION t_gate_boom()`);
      const at1 = logFrom();
      const create = await call(t.app, 'PUT', '/api/projects/pgl/evals/s/gate', { cookie, body: { gate: { minPassRate: 1, baseline: { alias: 'boom', ref: `refs/heads/${M}` } } }, headers: { 'if-none-match': '*' } });
      expect(create.statusCode).toBe(500);
      await t.pool.query('ALTER TABLE eval_suites DISABLE TRIGGER t_gate_boom');
      const made = await call(t.app, 'PUT', '/api/projects/pgl/evals/s/gate', { cookie, body: { gate: { minPassRate: 1, baseline: { alias: 'prod', ref: `refs/heads/${M}` } } }, headers: { 'if-none-match': '*' } });
      expect(made.statusCode, made.body).toBe(201);
      await t.pool.query('ALTER TABLE eval_suites ENABLE TRIGGER t_gate_boom');
      const upd = await call(t.app, 'PUT', '/api/projects/pgl/evals/s/gate', { cookie, body: { gate: { minPassRate: 0.5, baseline: { alias: 'boom', ref: `refs/heads/${M}x` } } }, headers: { 'if-match': `"${made.json().gateEtag}"` } });
      expect(upd.statusCode).toBe(500);
      const del = await call(t.app, 'DELETE', '/api/projects/pgl/evals/s', { cookie, headers: { 'if-match': `"${made.json().gateEtag}"` } });
      expect(del.statusCode).toBe(500);
      await new Promise((r) => setTimeout(r, 400));
      const text = logSince(at1);
      expect(text.match(/gate write refused by the test trigger/g)?.length).toBe(3);
      expect(text).not.toContain(M);
      expect(text).not.toMatch(/parameters: \$/);
    } finally { await t.close(); }
  }, 60_000);
});
