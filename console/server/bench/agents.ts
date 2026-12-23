/** The 7.2 agents bench (phase-7 plan §14): the A2 seed plus one agent with **1,000 versions** (and 200 agents × 20
 *  aliases, the D15 caps), the real app listening on a port, **1,000 conditional alias reads per second for 10 s** over
 *  real sockets (`GET /v1/agents/:agentId/aliases/:alias` with `If-None-Match`, so each is the 304 path), while 10
 *  concurrent exporters post 200-event batches through `/v1/events`. Ingest runs once alone first (the baseline) and
 *  then under the reads. Prints one JSON line:
 *  - 304 p50/p99/max and the count of each status (logged);
 *  - ingest ack p50/p99 alone and under the reads (gated: p99 under the reads ≤ 500 ms, the phase-4 ack target);
 *  - safety (gated): every read answered 304, no `DB_BUSY`, no ack other than 200.
 *  The per-key bucket is opened (as the approvals bench does): the bench measures the route and the database, not the
 *  20/s per-key limit a real loader never reaches (one read per minute per app).
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/agents.ts [--seed small|full] [--batches 20] [--rate 1000] [--seconds 10]
 *
 *  Creates `b72_bench_<stamp>` and leaves it for the operator to drop (children may not DROP DATABASE). */

import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { buildApp } from '../src/app.ts';
import { aliasEtag } from '../src/agents/store.ts';
import { DEFAULT_REDACT, type Config } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';
import { batches, genEvents } from '../test/helpers/ingest.ts';
import { seedSql } from './a2.ts';

const { values } = parseArgs({ options: {
  seed: { type: 'string', default: 'small' }, batches: { type: 'string', default: '20' }, concurrency: { type: 'string', default: '10' },
  rate: { type: 'string', default: '1000' }, seconds: { type: 'string', default: '10' },
} });
const admin = process.env['STEWARD_TEST_PG'];
if (!admin) { process.stderr.write('STEWARD_TEST_PG is required\n'); process.exit(2); }
const name = `b72_bench_${Date.now()}`;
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
await seeder.query(seedSql(values.seed as 'small' | 'full'));
const keys: Record<string, string> = {};
for (const p of ['ag', 'ingest']) {
  await seeder.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [p]);
  const g = generateKey();
  await seeder.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'bench', 'ingest', 'bench')`, [g.keyId, p, secretHash(g.secret)]);
  keys[p] = g.key;
}
// 200 agents (the D15 cap); `a0` has 1,000 versions, the rest one each; 19 aliases per agent + `prod` on a0 → v1000
await seeder.query(`INSERT INTO agents (project_id, agent_id, next_version) SELECT 'ag', 'a' || g, CASE WHEN g = 0 THEN 1001 ELSE 2 END FROM generate_series(0, 199) g`);
await seeder.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
  SELECT 'ag', 'a0', v, jsonb_build_object('systemPrompt', repeat('You answer support questions. ', 100) || v, 'model', 'm', 'tools', '["search"]'::jsonb, 'params', '{}'::jsonb),
         encode(sha256(('v' || v)::bytea), 'hex'), 3100, 'bench' FROM generate_series(1, 1000) v`);
await seeder.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label)
  SELECT 'ag', 'a' || g, 1, '{}'::jsonb, encode(sha256(g::text::bytea), 'hex'), 2, 'bench' FROM generate_series(1, 199) g`);
await seeder.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label)
  SELECT 'ag', 'a' || g, 'al' || n, 1, substr(md5(g || '/' || n), 1, 32), 'bench' FROM generate_series(0, 199) g, generate_series(0, 18) n`);
const sha1000 = createHash('sha256').update('v1000').digest('hex');
const etag = aliasEtag(1000, sha1000);
await seeder.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('ag', 'a0', 'prod', 1000, $1, 'bench')`, [etag]);
await seeder.query('ANALYZE');
await seeder.end();

const config: Config = { databaseUrl: url, host: '127.0.0.1', port: 0, logins: false, logLevel: 'silent', publicUrl: 'http://localhost:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: true, jobs: false, diskBudgetGb: null, redact: DEFAULT_REDACT };
const app = buildApp({ config, pool, ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1e9 }) });
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
const readUrl = `${base}/v1/agents/a0/aliases/prod`;

// one warm-up 200 to check the ETag the reads will send
const warm = await fetch(readUrl, { headers: { authorization: `Bearer ${keys['ag']}` } });
if (warm.status !== 200 || warm.headers.get('etag') !== `"${etag}"`) { process.stderr.write(`warm-up read: ${warm.status} ${warm.headers.get('etag')}\n`); process.exit(1); }
await warm.arrayBuffer();

const q = (xs: number[], p: number): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! * 10) / 10;
};

const conc = Number(values.concurrency);
const per = Number(values.batches);
const work = await Promise.all(Array.from({ length: conc }, async () => batches(await genEvents(Math.ceil(per * 200 / 9) + 1, 3, 'ingest'), 200).slice(0, per)));
let notOk = 0;
let dbBusy = 0;
/** the exporters post their batches `rounds` times, or until `until()` is false after the first round */
async function ingest(until: () => boolean): Promise<number[]> {
  const acks: number[] = [];
  await Promise.all(work.map(async (bs) => {
    for (let round = 0; round === 0 || until(); round++) {
      for (const b of bs) {
        const s = performance.now();
        const r = await app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${keys['ingest']}` }, payload: JSON.stringify({ events: b }) });
        acks.push(performance.now() - s);
        if (r.statusCode !== 200) { notOk += 1; if (r.statusCode === 503) dbBusy += 1; }
      }
    }
  }));
  return acks;
}

// baseline: ingest alone
const baseAcks = await ingest(() => false);

// the reads: `rate` per second in 10 ticks per second, for `seconds`, each with If-None-Match
const rate = Number(values.rate);
const seconds = Number(values.seconds);
const perTick = Math.round(rate / 10);
const readMs: number[] = [];
const statuses: Record<string, number> = {};
let sent = 0;
const inflight: Promise<void>[] = [];
let readsDone = false;
const t0 = performance.now();
const reads = (async () => {
  for (let tick = 0; tick < seconds * 10; tick++) {
    const due = t0 + tick * 100;
    while (performance.now() < due) await new Promise((r) => setTimeout(r, Math.max(1, due - performance.now())));
    for (let i = 0; i < perTick; i++) {
      sent += 1;
      const s = performance.now();
      inflight.push(fetch(readUrl, { headers: { authorization: `Bearer ${keys['ag']}`, 'if-none-match': `"${etag}"` } }).then(async (r) => {
        await r.arrayBuffer();
        readMs.push(performance.now() - s);
        statuses[r.status] = (statuses[r.status] ?? 0) + 1;
        if (r.status === 503) dbBusy += 1;
      }, () => { statuses['error'] = (statuses['error'] ?? 0) + 1; }));
    }
  }
  await Promise.all(inflight);
  readsDone = true;
})();
const loadAcks = await ingest(() => !readsDone);
await reads;
const readWallMs = Math.round(performance.now() - t0);

const out = {
  seed: values.seed, versionsOnAgent: 1000, aliasRows: 3801, rate, seconds, sent, readWallMs, statuses,
  read304P50Ms: q(readMs, 0.5), read304P99Ms: q(readMs, 0.99), read304MaxMs: q(readMs, 1),
  concurrency: conc, eventsPerBatch: 200,
  ackAloneBatches: baseAcks.length, ackAloneP50Ms: q(baseAcks, 0.5), ackAloneP99Ms: q(baseAcks, 0.99),
  ackUnderReadsBatches: loadAcks.length, ackUnderReadsP50Ms: q(loadAcks, 0.5), ackUnderReadsP99Ms: q(loadAcks, 0.99),
  notOk, dbBusy, node: process.version, database: name, run: randomBytes(3).toString('hex'),
};
process.stdout.write(`${JSON.stringify(out)}\n`);
await app.close();
await pool.end();
const safe = notOk === 0 && dbBusy === 0 && (statuses['304'] ?? 0) === sent;
process.exitCode = safe && (out.ackUnderReadsP99Ms ?? Infinity) <= 500 ? 0 : 1;
