/** The 8.2 evals bench (phase-8 plan §14, review W6 and W17 at 10×). Run once on Node 24.24:
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/evals.ts [--posts 30] [--concurrency 10] [--batches 20]
 *
 *  A. one 1,000-case `POST /v1/evals` at a time (gated suite: minPassRate + minScores + a baseline with
 *     noNewFailures) while `concurrency` exporters post 200-event batches through `/v1/events`; ingest runs alone first
 *     (the baseline). Logged: post p50/p99/max. Gated: ingest ack p99 under the posts ≤ 500 ms (phase-4 target), every
 *     post 201, every ack 200.
 *  B. project delete (W6, p13 shape): one project-year at the envelope (5 suites × 4 runs a day × 365 = 7,300 runs ×
 *     200 cases, a 200-byte detail on the 10 % failing cases) and 10× (73,000 runs, 14.6 M case rows). Logged: the
 *     delete request (gated: < 10 s, the per-statement limit), then the purge by `purgeBatch` with the loop's 50 ms
 *     pause: batches, per-batch p50/p99/max (reference: p13's 0.73 s), total wall time.
 *  C. the reviewer's late shape at 10× (W17, p17 × 10): 3,000,000 run spans in one project, the newest 2,900,000 eval
 *     case runs over 29 days (100,000 a day), the oldest 100,000 production runs before them; 10,000 eval model errors
 *     in the last 24 h. Default (eval hidden) runs page 1, error groups, the agent's version list and a version detail,
 *     over real sockets, 50 reads each after 5 warm-ups. Gated: p95 ≤ 300 ms (the A2 read target).
 *  D. E8 at 10×: 730,000 eval runs in one project (5 suites, 50 versions, main + PR refs): the version list with
 *     `lastEvals`, 50 reads. Gated: p95 ≤ 300 ms.
 *  Prints one JSON line. Creates `b82_bench_<stamp>` and leaves it for the operator to drop. */

import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { buildApp } from '../src/app.ts';
import { DEFAULT_REDACT, type Config } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { purgeBatch, PAUSE_MS } from '../src/jobs/eval-purge.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';
import { batches, genEvents } from '../test/helpers/ingest.ts';

const { values } = parseArgs({ options: {
  posts: { type: 'string', default: '30' }, concurrency: { type: 'string', default: '10' }, batches: { type: 'string', default: '20' },
  only: { type: 'string', default: 'ABCD' },
} });
const admin = process.env['STEWARD_TEST_PG'];
if (!admin) { process.stderr.write('STEWARD_TEST_PG is required\n'); process.exit(2); }
const log = (m: string): void => { process.stderr.write(`[${new Date().toISOString()}] ${m}\n`); };
const name = `b82_bench_${Date.now()}`;
const c0 = new Client({ connectionString: admin });
await c0.connect();
await c0.query(`CREATE DATABASE ${name}`);
await c0.end();
const u = new URL(admin); u.pathname = `/${name}`;
const url = u.toString();
const pool = createPool(url);
await migrate(pool);
const db = new Client({ connectionString: url });
await db.connect();
await db.query(`SET statement_timeout = 0`);
const keys: Record<string, string> = {};
const project = async (p: string, scope: 'ingest' | 'evals' = 'ingest'): Promise<void> => {
  await db.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [p]);
  const g = generateKey();
  await db.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'bench', $4, 'bench')`, [g.keyId, p, secretHash(g.secret), scope]);
  keys[p] = g.key;
};
const q = (xs: number[], p: number): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! * 10) / 10;
};
const timed = async (label: string, f: () => Promise<unknown>): Promise<number> => { const t = performance.now(); await f(); const ms = Math.round(performance.now() - t); log(`${label}: ${ms} ms`); return ms; };

const config: Config = { databaseUrl: url, host: '127.0.0.1', port: 0, logins: false, logLevel: 'silent', publicUrl: 'http://localhost:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: true, jobs: false, diskBudgetGb: null, redact: DEFAULT_REDACT };
const app = buildApp({ config, pool, ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1e9 }) });
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
const out: Record<string, unknown> = { node: process.version, database: name, run: randomBytes(3).toString('hex') };
const targets: Array<{ name: string; target: string; value: string; met: boolean }> = [];
const only = values.only!;

// ---------- A: 1,000-case posts under ingest load ----------
if (only.includes('A')) {
  await project('ingest');
  await project('ev', 'evals');
  await db.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('ev', 'w', 2)`);
  await db.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('ev', 'w', 1, '{}', repeat('a', 64), 2, 'b')`);
  await db.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('ev', 'w', 'prod', 1, repeat('0', 32), 'b')`);
  await db.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag) VALUES ('ev', 'big', '{"minPassRate":0.8,"minScores":{"accuracy":0.5},"baseline":{"alias":"prod","ref":"refs/heads/main","maxPassRateDrop":0.05,"noNewFailures":true},"onMissingBaseline":"pass"}', repeat('b', 32))`);
  const conc = Number(values.concurrency);
  const per = Number(values.batches);
  const work = await Promise.all(Array.from({ length: conc }, async () => batches(await genEvents(Math.ceil(per * 200 / 9) + 1, 3, 'ingest'), 200).slice(0, per)));
  let ackNotOk = 0;
  const ingest = async (until: () => boolean): Promise<number[]> => {
    const acks: number[] = [];
    await Promise.all(work.map(async (bs) => {
      for (let round = 0; round === 0 || until(); round++) {
        for (const b of bs) {
          const s = performance.now();
          const r = await app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${keys['ingest']}` }, payload: JSON.stringify({ events: b }) });
          acks.push(performance.now() - s);
          if (r.statusCode !== 200) ackNotOk += 1;
        }
      }
    }));
    return acks;
  };
  const baseAcks = await ingest(() => false);
  const body = (i: number): string => JSON.stringify({
    runKey: `bench-run-${String(i).padStart(6, '0')}`, suite: 'big', git: { sha: 'abcdef1234567', ref: 'refs/heads/main' }, agent: { id: 'w', version: '1', alias: 'prod' },
    cases: Array.from({ length: 1000 }, (_, k) => {
      const pass = (k + i) % 10 !== 0;
      return { id: `case-${String(k).padStart(4, '0')}`, pass, scores: { accuracy: pass ? 0.9 : 0.2, latency: 0.5 }, ...(pass ? {} : { metric: 'accuracy', detail: `the judge found the answer incomplete for case ${k}: ${'x'.repeat(120)}` }) };
    }),
  });
  const postMs: number[] = [];
  const statuses: Record<string, number> = {};
  let done = false;
  const posts = (async () => {
    for (let i = 0; i < Number(values.posts); i++) {
      const payload = body(i);
      const s = performance.now();
      const r = await app.inject({ method: 'POST', url: '/v1/evals', headers: { 'content-type': 'application/json', authorization: `Bearer ${keys['ev']}` }, payload });
      postMs.push(performance.now() - s);
      statuses[r.statusCode] = (statuses[r.statusCode] ?? 0) + 1;
    }
    done = true;
  })();
  const loadAcks = await ingest(() => !done);
  await posts;
  out['A'] = {
    posts: postMs.length, bodyBytes: body(0).length, statuses, postP50Ms: q(postMs, 0.5), postP99Ms: q(postMs, 0.99), postMaxMs: q(postMs, 1),
    concurrency: conc, ackAloneBatches: baseAcks.length, ackAloneP99Ms: q(baseAcks, 0.99), ackUnderPostsBatches: loadAcks.length, ackUnderPostsP50Ms: q(loadAcks, 0.5), ackUnderPostsP99Ms: q(loadAcks, 0.99), ackNotOk,
  };
  targets.push({ name: 'A ingest ack under 1,000-case posts', target: 'p99 ≤ 500 ms, every ack 200, every post 201', value: `p99 ${q(loadAcks, 0.99)} ms; post p99 ${q(postMs, 0.99)} ms (logged); ${JSON.stringify(statuses)}`, met: (q(loadAcks, 0.99) ?? Infinity) <= 500 && ackNotOk === 0 && statuses['201'] === postMs.length });
  log(`A done ${JSON.stringify(out['A'])}`);
}

// ---------- B: project delete + purge at 1× and 10× ----------
const seedEvalYear = async (p: string, runsPerSuitePerDay: number, cases: number): Promise<number> => {
  await project(p, 'evals');
  await db.query(`INSERT INTO eval_suites (project_id, suite) SELECT $1, 's' || g FROM generate_series(1, 5) g`, [p]);
  const runs = 5 * runsPerSuitePerDay * 365;
  await timed(`${p}: ${runs} runs`, () => db.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, git_sha, git_ref, cases, passed, verdict, verdict_detail, received_at)
    SELECT $1, 's' || (1 + g % 5), 'k-' || g, repeat('a', 64), 'abcdef1', 'refs/heads/main', $3, $3 - $3 / 10, 'none', '{}', now() - make_interval(secs => g * (365.0 * 86400 / $2))
      FROM generate_series(1, $2) g`, [p, runs, cases]));
  await timed(`${p}: ${runs * cases} case rows`, () => db.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass, scores, received_at)
    SELECT r.project_id, r.id, 'case-' || k, k % 10 <> 0, '{"accuracy":0.9}', r.received_at FROM eval_runs r, generate_series(1, $2) k WHERE r.project_id = $1`, [p, cases]));
  await timed(`${p}: ${runs * cases / 10} details`, () => db.query(`INSERT INTO eval_case_details (project_id, run_id, case_id, metric, detail, received_at)
    SELECT r.project_id, r.id, 'case-' || k, 'accuracy', repeat('d', 200), r.received_at FROM eval_runs r, generate_series(10, $2, 10) k WHERE r.project_id = $1`, [p, cases]));
  return runs;
};
const deleteAndPurge = async (p: string, label: string): Promise<Record<string, unknown>> => {
  await db.query('VACUUM ANALYZE eval_runs, eval_results, eval_case_details');
  const s = performance.now();
  const r = await fetch(`${base}/api/projects/${p}`, { method: 'DELETE', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ confirm: p }) });
  const requestMs = Math.round(performance.now() - s);
  const status = r.status;
  await r.arrayBuffer();
  const batchMs: number[] = [];
  let caseRows = 0;
  const t0 = performance.now();
  for (;;) {
    const b0 = performance.now();
    const b = await purgeBatch(pool);
    if (b.runs === 0) break;
    batchMs.push(performance.now() - b0);
    caseRows += b.caseRows;
    await new Promise((res) => setTimeout(res, PAUSE_MS));
  }
  const res = { status, requestMs, batches: batchMs.length, caseRowsPurged: caseRows, batchP50Ms: q(batchMs, 0.5), batchP99Ms: q(batchMs, 0.99), batchMaxMs: q(batchMs, 1), purgeWallS: Math.round((performance.now() - t0) / 100) / 10 };
  targets.push({ name: `B project delete ${label}`, target: 'request 200 < 10 s (statement limit); purge batch max logged vs p13 0.73 s', value: `request ${requestMs} ms (${status}); batch p99 ${res.batchP99Ms} ms, max ${res.batchMaxMs} ms; purge ${res.purgeWallS} s`, met: status === 200 && requestMs < 10_000 });
  log(`B ${label} ${JSON.stringify(res)}`);
  return res;
};
if (only.includes('B')) {
  const r1 = await seedEvalYear('del1', 4, 200);
  out['B1x'] = { runs: r1, ...(await deleteAndPurge('del1', '1× (7,300 runs, 1.46 M case rows)')) };
  const r10 = await seedEvalYear('del10', 40, 200);
  out['B10x'] = { runs: r10, ...(await deleteAndPurge('del10', '10× (73,000 runs, 14.6 M case rows)')) };
}

const readBench = async (label: string, path: string, n = 50): Promise<{ p50: number | null; p95: number | null; max: number | null; status: number; shape: string }> => {
  let status = 0;
  let shape = '';
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${base}${path}`); status = r.status;
    const j = await r.json() as Record<string, unknown>;
    // what the answer held (so a fast 200 is known to be a real page): row counts, hidden count, lastEvals entries
    shape = JSON.stringify(Object.fromEntries(Object.entries(j).map(([k, v]) => [k, Array.isArray(v) ? `${v.length} rows${v[0] && typeof v[0] === 'object' && 'lastEvals' in (v[0] as object) ? `, lastEvals on row 1: ${((v[0] as { lastEvals: unknown[] }).lastEvals).length}` : ''}` : k === 'hiddenEval' || k === 'lastRunAt' ? v : k === 'lastEvals' ? `${(v as unknown[]).length} entries` : typeof v]).filter(([k]) => k !== 'config')));
  }
  const ms: number[] = [];
  for (let i = 0; i < n; i++) { const s = performance.now(); const r = await fetch(`${base}${path}`); await r.arrayBuffer(); ms.push(performance.now() - s); if (r.status !== 200) status = r.status; }
  const res = { p50: q(ms, 0.5), p95: q(ms, 0.95), max: q(ms, 1), status, shape };
  targets.push({ name: label, target: 'p95 ≤ 300 ms, 200', value: `p95 ${res.p95} ms, max ${res.max} ms (${status})`, met: status === 200 && (res.p95 ?? Infinity) <= 300 });
  log(`${label} ${JSON.stringify(res)}`);
  return res;
};

// ---------- C: the late shape at 10× ----------
if (only.includes('C')) {
  await project('late');
  await db.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('late', 'w', 51)`);
  await db.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) SELECT 'late', 'w', v, '{}', repeat('a', 64), 2, 'b' FROM generate_series(1, 50) v`);
  // 100,000 production runs, days 30–59 ago; 2,900,000 eval case runs over the last 29 days (100,000 a day)
  await timed('late: 3,000,000 run spans', () => db.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, received_at)
    SELECT 'late', 's' || g, 't' || g, 'r' || g, CASE WHEN g > 100000 THEN 'eval:k' || (g / 50) ELSE NULL END, 'w', (1 + g % 50)::text, 'run',
           CASE WHEN g > 100000 THEN 'eval s1/c' || (g % 200) ELSE 'agent w' END, CASE WHEN g % 20 = 0 THEN 'error' ELSE 'ok' END, CASE WHEN g % 20 = 0 THEN 'PROVIDER_ERROR' END,
           ts, ts + interval '2 seconds', ts
      FROM generate_series(1, 3000000) g, LATERAL (SELECT CASE WHEN g <= 100000 THEN now() - interval '59 days' + make_interval(secs => g * (30.0 * 86400 / 100000))
                                                           ELSE now() - interval '29 days' + make_interval(secs => (g - 100000) * (29.0 * 86400 / 2900000)) END AS ts) x`));
  await timed('late: 10,000 eval model errors in the last 24 h', () => db.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, agent_version, kind, name, status, error_code, started_at, ended_at, received_at)
    SELECT 'late', 'm' || substr(span_id, 2), trace_id, span_id, run_id, session_id, 'w', agent_version, 'model', 'model gpt', 'error', 'RATE_LIMITED', started_at, ended_at, received_at
      FROM spans WHERE project_id = 'late' AND kind = 'run' AND received_at > now() - interval '24 hours' AND span_id IN (SELECT 's' || g FROM generate_series(2900001, 3000000, 10) g)`));
  await timed('late: VACUUM ANALYZE spans', () => db.query('VACUUM ANALYZE spans'));
  out['C10x'] = {
    runSpans: 3_000_000, evalRunSpans: 2_900_000,
    runsPage1: await readBench('C runs page 1 (eval hidden), late shape 10×', '/api/projects/late/runs'),
    errors: await readBench('C error groups (eval hidden, 24 h), late shape 10×', '/api/projects/late/errors'),
    versions: await readBench('C agent version list (last run per version, eval hidden), late shape 10×', '/api/projects/late/agents/w'),
    version: await readBench('C version detail (eval hidden), late shape 10×', '/api/projects/late/agents/w/versions/7'),
  };
}

// ---------- D: E8 at 10× ----------
if (only.includes('D')) {
  await project('e8', 'evals');
  await db.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('e8', 'w', 51)`);
  await db.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) SELECT 'e8', 'w', v, '{}', repeat('a', 64), 2, 'b' FROM generate_series(1, 50) v`);
  await db.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag) SELECT 'e8', 's' || g, CASE WHEN g = 1 THEN '{"minPassRate":0.5,"baseline":{"alias":"prod","ref":"refs/heads/release","maxPassRateDrop":0,"noNewFailures":false},"onMissingBaseline":"pass"}'::jsonb END, repeat('c', 32) FROM generate_series(1, 5) g`);
  await timed('e8: 730,000 runs', () => db.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, git_sha, git_ref, agent_id, agent_version, cases, passed, verdict, verdict_detail, received_at)
    SELECT 'e8', 's' || (1 + g % 5), 'k-' || g, repeat('a', 64), 'abcdef1',
           CASE g % 4 WHEN 0 THEN 'refs/pull/' || (g % 900) || '/merge' WHEN 1 THEN 'refs/heads/release' ELSE 'refs/heads/main' END,
           'w', (1 + (g / 14600))::text, 200, 190, CASE WHEN g % 7 = 0 THEN 'fail' ELSE 'pass' END, '{}', now() - make_interval(secs => (730000 - g) * (365.0 * 86400 / 730000))
      FROM generate_series(1, 730000) g`));
  await timed('e8: VACUUM ANALYZE eval_runs', () => db.query('VACUUM ANALYZE eval_runs'));
  out['D10x'] = { runs: 730_000, versionsList: await readBench('D E8 version list with lastEvals, 730,000 runs (10×)', '/api/projects/e8/agents/w'),
    versionDetail: await readBench('D E8 version detail with lastEvals, 730,000 runs (10×)', '/api/projects/e8/agents/w/versions/50') };
}

out['targets'] = targets;
process.stdout.write(`${JSON.stringify(out)}\n`);
await app.close();
await pool.end();
await db.end();
process.exitCode = targets.every((t) => t.met) ? 0 : 1;
