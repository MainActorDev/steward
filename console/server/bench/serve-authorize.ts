/** The 9.3 authorize bench (phase-9 plan §6.4, D13; stage 9.3). §14 has no authorize row, so the target is the owner's:
 *  **p99 ≤ 50 ms uncached on the full seed** (callers of `steward serve` wait on this path). Run once on Node 24.24:
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/serve-authorize.ts [--seed small|full] [--requests 500]
 *        [--concurrency 10]
 *
 *  A new `b93_bench_<stamp>` database (left for the operator to drop): the A2 year seed (`full`: 10 projects, ~1.54 M
 *  spans) plus one project `big` with the 5.2 budget bench's month of usage (93,000 rows this month, 10 % of them
 *  OTLP spend, `budgeted = false`) and limits set, and 2,000 more keys across the projects. The real app on a port,
 *  real sockets (`fetch`), logins off, jobs off. Every leg asks `POST /v1/serve/authorize` with `big`'s ingest key:
 *  - COLD: the first `concurrency` × 5 requests right after the app starts (fresh pool, no warm-up), active keys;
 *  - WARM, per answer (`active` = a live serve key of `big`, its budget read included; `inactive` = a serve key of
 *    another project, the same lookup and compare, no budget read) at concurrency 1 and `concurrency`.
 *  Every request reaches the server and the database: the server keeps no cache (a revoke applies at once). The
 *  caller-side cache of the contract README (60 s / 5 s, keyed by SHA-256) is a local map hit in `steward serve` with no
 *  Console call, so it is stated, not measured here. Gate: p99 ≤ 50 ms in every leg; every answer the expected one.
 *  Also printed: `EXPLAIN (ANALYZE, BUFFERS)` of the key lookup and of `SPEND_SQL` for `big` (plan nodes, buffers,
 *  times), and the load average. Prints one JSON line; exit code 1 when a gate fails. */

import { loadavg } from 'node:os';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { buildApp } from '../src/app.ts';
import { SPEND_SQL } from '../src/budget/spend.ts';
import { DEFAULT_REDACT, type Config } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';
import { seedSql } from './a2.ts';

const { values } = parseArgs({ options: {
  seed: { type: 'string', default: 'full' }, requests: { type: 'string', default: '500' }, concurrency: { type: 'string', default: '10' },
} });
const REQ = Number(values.requests), CONC = Number(values.concurrency);
const TARGET_P99_MS = 50;
const admin = process.env['STEWARD_TEST_PG'];
if (!admin) { process.stderr.write('STEWARD_TEST_PG is required\n'); process.exit(2); }

const q = (xs: number[], p: number): number => { if (xs.length === 0) return 0; const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]! * 100) / 100; };
const stats = (xs: number[]) => ({ n: xs.length, p50: q(xs, 50), p95: q(xs, 95), p99: q(xs, 99), max: q(xs, 100) });

const name = `b93_bench_${Date.now()}`;
{ const c = new Client({ connectionString: admin }); await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end(); }
const u = new URL(admin); u.pathname = `/${name}`;
const url = u.toString();

// seed on its own connection: the pool's 10 s statement_timeout would cancel it
const t0 = performance.now();
{
  const migPool = createPool(url);
  await migrate(migPool);
  await migPool.end();
  const s = new Client({ connectionString: url });
  await s.connect();
  await s.query(seedSql(values.seed as 'small' | 'full'));
  await s.query(`INSERT INTO projects (id, name, budget_soft_usd, budget_hard_usd) VALUES ('big', 'Big', 1000000, 2000000)`);
  await s.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at, budgeted)
    SELECT 'big', 'u' || g, 't', 'r' || (g % 500), 'm', 1000, 0, 0, 100, CASE WHEN g % 20 <> 0 THEN 0.0123456 END, g % 20 <> 0, now(),
           least(now(), (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + (g % 1000) * interval '1 minute'), g % 10 <> 0
      FROM generate_series(1, 93000) g`);
  // 2,000 more keys of every scope across the projects (the lookup is by primary key; this keeps the table realistic)
  const projects = (await s.query<{ id: string }>('SELECT id FROM projects ORDER BY id')).rows.map((r) => r.id);
  for (let i = 0; i < 2000; i++) {
    const g = generateKey();
    await s.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, revoked_at) VALUES ($1, $2, $3, 'k', $4, 'bench', $5)`,
      [g.keyId, projects[i % projects.length], secretHash(g.secret), ['ingest', 'evals', 'serve'][i % 3], i % 7 === 0 ? new Date() : null]);
  }
  await s.query('VACUUM ANALYZE');
  await s.end();
}
const seedMs = Math.round(performance.now() - t0);

const pool = createPool(url);
const key = async (projectId: string, scope: 'ingest' | 'serve'): Promise<{ key: string; keyId: string }> => {
  const g = generateKey();
  await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'bench', $4, 'bench')`, [g.keyId, projectId, secretHash(g.secret), scope]);
  return { key: g.key, keyId: g.keyId };
};
const caller = await key('big', 'ingest');
const serveBig = await key('big', 'serve');
const other = (await pool.query<{ id: string }>(`SELECT id FROM projects WHERE id <> 'big' ORDER BY id LIMIT 1`)).rows[0]!.id;
const serveOther = await key(other, 'serve');
const counts = (await pool.query(`SELECT (SELECT count(*) FROM spans)::bigint AS spans, (SELECT count(*) FROM usage)::bigint AS usage,
  (SELECT count(*) FROM usage WHERE project_id = 'big')::int AS usage_big, (SELECT count(*) FROM project_keys)::int AS keys`)).rows[0];

const config: Config = { databaseUrl: url, host: '127.0.0.1', port: 0, logins: false, logLevel: 'silent', publicUrl: 'http://127.0.0.1:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: true, jobs: false, diskBudgetGb: null, redact: DEFAULT_REDACT };
const app = buildApp({ config, pool, ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1e9 }) });
await app.listen({ host: '127.0.0.1', port: 0 });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

let wrong = 0;
const ask = async (checked: string, expectActive: boolean): Promise<number> => {
  const s = performance.now();
  const r = await fetch(`${base}/v1/serve/authorize`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${caller.key}` }, body: JSON.stringify({ key: checked }) });
  const body = await r.json() as { active?: boolean; budget?: unknown };
  const ms = performance.now() - s;
  if (r.status !== 200 || body.active !== expectActive || (expectActive && !body.budget)) wrong += 1;
  return ms;
};
const leg = async (checked: string, active: boolean, n: number, conc: number): Promise<number[]> => {
  const out: number[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: conc }, async () => { while (next < n) { next += 1; out.push(await ask(checked, active)); } }));
  return out;
};

const legs: Record<string, ReturnType<typeof stats>> = {};
legs['cold_active_c' + CONC] = stats(await leg(serveBig.key, true, CONC * 5, CONC));
for (const [label, k, active] of [['active', serveBig.key, true], ['inactive', serveOther.key, false]] as const) {
  await leg(k, active, 50, 1); // warm-up
  legs[`warm_${label}_c1`] = stats(await leg(k, active, REQ, 1));
  legs[`warm_${label}_c${CONC}`] = stats(await leg(k, active, REQ, CONC));
}

// EXPLAIN on the seeded database, the statements as the route runs them
const explain = async (sql: string, params: unknown[]): Promise<{ planningMs: number; executionMs: number; nodes: string[]; sharedHit: number; sharedRead: number }> => {
  const r = await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params);
  const plan = (r.rows[0]['QUERY PLAN'] as Array<Record<string, unknown>>)[0]!;
  const nodes: string[] = [];
  let hit = 0, read = 0;
  const walk = (n: Record<string, unknown>): void => {
    nodes.push(`${n['Node Type']}${n['Index Name'] ? ` (${n['Index Name']})` : ''}${n['Relation Name'] ? ` on ${n['Relation Name']}` : ''}`);
    hit += Number(n['Shared Hit Blocks'] ?? 0); read += Number(n['Shared Read Blocks'] ?? 0);
    for (const c of (n['Plans'] as Array<Record<string, unknown>> | undefined) ?? []) walk(c);
  };
  walk(plan['Plan'] as Record<string, unknown>);
  return { planningMs: Number(plan['Planning Time']), executionMs: Number(plan['Execution Time']), nodes, sharedHit: hit, sharedRead: read };
};
const explains = {
  keyLookup: await explain('SELECT project_id, secret_sha256, scope, revoked_at FROM project_keys WHERE id = $1', [serveBig.keyId]),
  spendBig: await explain(SPEND_SQL, ['big', null]),
};

const worst = Math.max(...Object.values(legs).map((l) => l.p99));
const out = {
  seed: values.seed, seedMs, rows: counts, requestsPerLeg: REQ, concurrency: CONC, targetP99Ms: TARGET_P99_MS, legs, wrongAnswers: wrong, explains,
  callerCache: 'not measured: a cached answer is a local map hit in steward serve, no Console call (contract README)',
  load: loadavg().map((x) => Math.round(x * 100) / 100), node: process.version, database: name,
};
process.stdout.write(`${JSON.stringify(out)}\n`);
await app.close();
await pool.end();
process.exitCode = wrong === 0 && worst <= TARGET_P99_MS ? 0 : 1;
