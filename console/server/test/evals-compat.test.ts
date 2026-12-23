/** `POST /v1/evals` end to end with the 8.1 SDK (phase-8 plan done-when 1 = A14 gate part, §6.5; §13 items 7, 8; §15):
 *  - the released-in-8.1 `steward-eval post` bin (a real child process) against this route on a listening Console:
 *    gate failed → exit 1, passed → 0, no gate → 0, an `ingest` key → 2 (KEY_SCOPE); the key and URL never printed;
 *  - leaks: a secret in an identifier → `400 EVAL_SECRET` with path and class and no value; a secret in a case's
 *    detail is stored redacted; the planted values appear in no answer, log line, table or audit row; the ingest
 *    metrics stay at zero requests (they count `/v1/events` only). */

import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { IngestMetrics } from '../src/ingest/metrics.ts';
import { testConfig } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);
// planted at runtime (push protection): an OpenAI-style key and a GitHub token shape
const SECRET = ['sk', 'proj', 'Q7rT9vX2bN4mK8pL1sD6fG3hJ5wE0yU2iO4aZ6cV8nB1mQ3'].join('-');
const GH = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_');

describeDb('POST /v1/evals with the 8.1 SDK and the leak paths', () => {
  let db: TestDb;
  let pool: Pool;
  let app: FastifyInstance;
  let url: string;
  let dir: string;
  const logs: string[] = [];
  const metrics = new IngestMetrics();
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 10 });
    const logStream = new Writable({ write(chunk, _e, cb) { logs.push(String(chunk)); cb(); } });
    app = buildApp({ config: testConfig(db, { logLevel: 'info', jobs: false }), pool, logStream, ingestBucket: noLimit(), ingestMetrics: metrics });
    await app.listen({ host: '127.0.0.1', port: 0 });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    dir = mkdtempSync(join(tmpdir(), 'steward-eval-compat-'));
  }, 60_000);
  afterAll(async () => { await app.close(); await pool.end(); await db.drop(); rmSync(dir, { recursive: true, force: true }); });

  let n = 0;
  const body = (suite: string, failing: number) => ({
    runKey: `compat-run-${String(++n).padStart(4, '0')}`, suite, git: { sha: 'abcdef1234567', ref: 'refs/heads/main' },
    cases: Array.from({ length: 10 }, (_, i) => ({ id: `c${i + 1}`, pass: i >= failing, ...(i < failing ? { metric: 'exact', detail: 'expected refund policy' } : {}) })),
  });
  async function cli(key: string, runs: unknown[]): Promise<{ code: number; out: string }> {
    const file = join(dir, `results-${++n}.json`);
    writeFileSync(file, JSON.stringify({ stewardEvalResults: 1, runs }));
    try {
      const r = await run(process.execPath, ['--import', 'tsx', 'bin/steward-eval.ts', 'post', file], {
        cwd: ROOT, env: { PATH: process.env['PATH'] ?? '', STEWARD_CONSOLE_URL: url, STEWARD_CONSOLE_KEY: key }, timeout: 60_000,
      });
      return { code: 0, out: r.stdout + r.stderr };
    } catch (e) {
      const x = e as { code?: number; stdout?: string; stderr?: string };
      return { code: typeof x.code === 'number' ? x.code : -1, out: (x.stdout ?? '') + (x.stderr ?? '') };
    }
  }

  it('A14: steward-eval post exits 1 on a failed gate, 0 on a passed one and with no gate, 2 with an ingest key; never prints key or URL', async () => {
    const key = (await seedKey(pool, 'pe', { scope: 'evals' })).key;
    await pool.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_updated_at) VALUES ('pe', 'gated', '{"minPassRate":0.9,"onMissingBaseline":"pass"}', now())`);
    const failed = await cli(key, [body('gated', 3)]);
    expect(failed.code, failed.out).toBe(1);
    expect(failed.out).toMatch(/pass rate 0\.7 is below the gate's 0\.9/);
    const passed = await cli(key, [body('gated', 1)]);
    expect(passed.code, passed.out).toBe(0);
    const recorded = await cli(key, [body('ungated', 5)]);
    expect(recorded.code, recorded.out).toBe(0);
    const ingest = (await seedKey(pool, 'pe')).key;
    const scoped = await cli(ingest, [body('gated', 0)]);
    expect(scoped.code, scoped.out).toBe(2);
    expect(scoped.out).toMatch(/KEY_SCOPE/);
    for (const o of [failed, passed, recorded, scoped]) {
      expect(o.out).not.toContain(key.slice(4));
      expect(o.out).not.toContain(ingest.slice(4));
      expect(o.out).not.toContain(url);
    }
    expect((await pool.query(`SELECT verdict FROM eval_runs WHERE project_id = 'pe' ORDER BY received_at`)).rows.map((r: { verdict: string }) => r.verdict)).toEqual(['fail', 'pass', 'none']);
  }, 120_000);

  it('D9: identifier secrets refused with path + class; detail secrets stored redacted; nothing planted reaches answers, logs, tables or audit; ingest metrics untouched', async () => {
    const key = (await seedKey(pool, 'pk', { scope: 'evals' })).key;
    const post = (b: unknown) => app.inject({ method: 'POST', url: '/v1/evals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, payload: JSON.stringify(b) });
    const before = JSON.stringify(metrics.summary());
    const a = await post({ ...body('leaks', 0), cases: [{ id: `case ${GH}`, pass: true }] });
    expect(a.statusCode).toBe(400);
    expect(a.json()).toMatchObject({ code: 'EVAL_SECRET', path: 'cases[0].id' });
    expect(a.json().detail).toMatch(/^cases\[0\]\.id looks like a secret \([a-z_]+\); identifiers must not hold secrets$/);
    const b = await post({ ...body('leaks', 0), cases: [{ id: 'c1', pass: false, metric: 'judge', detail: `the model printed ${SECRET} in its answer` }] });
    expect(b.statusCode, b.body).toBe(201);
    const stored = (await pool.query(`SELECT detail FROM eval_case_details WHERE project_id = 'pk'`)).rows[0].detail as string;
    expect(stored).toMatch(/^the model printed .+ in its answer$/);
    for (const s of [SECRET, GH]) {
      const probe = s.slice(6, 26);
      expect(a.body + b.body).not.toContain(probe);
      expect(logs.join('')).not.toContain(probe);
      for (const t of ['eval_runs', 'eval_results', 'eval_case_details', 'eval_suites', 'audit_log']) {
        expect((await pool.query(`SELECT count(*)::int AS n FROM ${t} x WHERE x::text LIKE $1`, [`%${probe}%`])).rows[0].n, `${t}`).toBe(0);
      }
    }
    expect(JSON.stringify(metrics.summary())).toBe(before);
  });
});
