/** The 5.2 budget bench (phase-5 plan §14, D3, D17): a scratch database with the A2 seed plus p4's usage shape (one
 *  project, 93,000 `usage` rows this month, limits set), then 10 concurrent exporters posting 200-event batches to
 *  that project through the real `/v1/events` route (in-process `inject`, the Console pool and statement timeout).
 *  Prints the ack p50/p99 (target: p99 ≤ 500 ms, the phase-4 ack target) and the budget query's p99 from the app's
 *  counters (logged, not gated: D17). Every ack must carry `budget`.
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/budget.ts [--seed small|full] [--batches 20]
 *
 *  Creates `p5bench_<stamp>` and leaves it for the operator to drop (children may not DROP DATABASE). */

import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { buildApp } from '../src/app.ts';
import { DEFAULT_REDACT, type Config } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';
import { batches, genEvents } from '../test/helpers/ingest.ts';
import { seedSql } from './a2.ts';

const { values } = parseArgs({ options: { seed: { type: 'string', default: 'small' }, batches: { type: 'string', default: '20' }, concurrency: { type: 'string', default: '10' } } });
const admin = process.env['STEWARD_TEST_PG'];
if (!admin) { process.stderr.write('STEWARD_TEST_PG is required\n'); process.exit(2); }
const name = `p5bench_${Date.now()}`;
const c = new Client({ connectionString: admin });
await c.connect();
await c.query(`CREATE DATABASE ${name}`);
await c.end();
const u = new URL(admin); u.pathname = `/${name}`;
const url = u.toString();
const pool = createPool(url);
await migrate(pool);
const seeder = new Client({ connectionString: url });
await seeder.connect();
const t0 = performance.now();
await seeder.query(seedSql(values.seed as 'small' | 'full'));
await seeder.query(`INSERT INTO projects (id, name, budget_soft_usd, budget_hard_usd) VALUES ('big', 'Big', 1000000, 2000000)`);
await seeder.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at)
  SELECT 'big', 'u' || g, 't', 'r' || (g % 500), 'm', 1000, 0, 0, 100, CASE WHEN g % 20 <> 0 THEN 0.0123456 END, g % 20 <> 0, now(),
         least(now(), (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + (g % 1000) * interval '1 minute')
    FROM generate_series(1, 93000) g`);
await seeder.query('ANALYZE');
await seeder.end();
const seedMs = Math.round(performance.now() - t0);
const g = generateKey();
await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, 'big', $2, 'bench', 'ingest', 'bench')`, [g.keyId, secretHash(g.secret)]);
const config: Config = { databaseUrl: url, host: '127.0.0.1', port: 0, logins: false, logLevel: 'silent', publicUrl: 'http://127.0.0.1:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: true, jobs: false, diskBudgetGb: null, redact: DEFAULT_REDACT };
const app = buildApp({ config, pool, ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1e9 }) });
await app.ready();
const conc = Number(values.concurrency);
const per = Number(values.batches);
const work = await Promise.all(Array.from({ length: conc }, async () => batches(await genEvents(Math.ceil(per * 200 / 9) + 1, 3, 'big'), 200).slice(0, per)));
const acks: number[] = [];
let missing = 0;
await Promise.all(work.map(async (bs) => {
  for (const b of bs) {
    const s = performance.now();
    const r = await app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${g.key}` }, payload: JSON.stringify({ events: b }) });
    acks.push(performance.now() - s);
    if (r.statusCode !== 200 || !r.json().budget) missing += 1;
  }
}));
acks.sort((a, b) => a - b);
const q = (p: number): number => Math.round(acks[Math.min(acks.length - 1, Math.ceil(p * acks.length) - 1)]! * 10) / 10;
const usageRows = Number((await pool.query(`SELECT count(*) AS n FROM usage WHERE project_id = 'big'`)).rows[0].n);
const out = {
  seed: values.seed, seedMs, usageRowsBig: usageRows, concurrency: conc, batches: acks.length, eventsPerBatch: 200,
  ackP50Ms: q(0.5), ackP99Ms: q(0.99), ackMaxMs: Math.round(acks.at(-1)! * 10) / 10, acksWithoutBudget: missing,
  budgetQuery: app.budgetMetrics.summary(), node: process.version, database: name, run: randomBytes(3).toString('hex'),
};
process.stdout.write(`${JSON.stringify(out)}\n`);
await app.close();
await pool.end();
process.exitCode = missing === 0 && out.ackP99Ms <= 500 ? 0 : 1;
