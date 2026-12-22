/** The 6.2 approvals bench (phase-6 plan §14, done-when 13): the A2 seed, the real app listening on a port, **200
 *  long-polls parked** over real sockets (4 projects × 50, the per-project cap) that re-poll like the SDK, **one decision
 *  per second** through the real decision route (each woken poll is replaced by a new one on a fresh row, so 200 stay
 *  open), and 10 concurrent exporters posting 20 batches of 200 events each through `/v1/events`. Prints:
 *  - ingest ack p50/p99 (gated: p99 ≤ 500 ms, the phase-4 ack target);
 *  - pool-wait p50/p99 (a probe takes and releases a client every 50 ms; logged);
 *  - decision → poll answer p50/p99 (logged; p2 model: 6–9 ms);
 *  - safety (gated): no `DB_BUSY`, no ack other than 200, every decided poll answered with its decision, no poll
 *    refused once the 200 were parked.
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/approvals.ts [--seed small|full] [--batches 20]
 *
 *  Creates `b62_bench_<stamp>` and leaves it for the operator to drop (children may not DROP DATABASE). */

import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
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
const name = `b62_bench_${Date.now()}`;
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
const PROJECTS = ['ap1', 'ap2', 'ap3', 'ap4'];
const keys: Record<string, string> = {};
for (const p of [...PROJECTS, 'ingest']) {
  await seeder.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [p]);
  const g = generateKey();
  await seeder.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'bench', 'ingest', 'bench')`, [g.keyId, p, secretHash(g.secret)]);
  keys[p] = g.key;
}
// 50 rows per project for the first 200 polls, plus spares to replace each decided one
const rows: Record<string, string[]> = {};
for (const p of PROJECTS) {
  rows[p] = (await seeder.query<{ id: string }>(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
    SELECT $1, lpad(to_hex(g), 16, '0'), 'bbbbbbbbbbbbbbbb', $2, 'send_email', '{"to":"a@example.com"}', '\\x00', 22, 0, false, now() + interval '30 minutes'
      FROM generate_series(1, 120) g RETURNING id`, [p, 'c'.repeat(32)])).rows.map((r) => r.id);
}
await seeder.query('ANALYZE');
await seeder.end();

const config: Config = { databaseUrl: url, host: '127.0.0.1', port: 0, logins: false, logLevel: 'silent', publicUrl: 'http://localhost:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: true, jobs: false, diskBudgetGb: null, redact: DEFAULT_REDACT };
const app = buildApp({ config, pool, ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1e9 }) });
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

let stop = false;
let refusedAfterPark = 0;
let parkedAll = false;
const decidedAt = new Map<string, number>();
const answerMs: number[] = [];
let wrongAnswers = 0;
/** one SDK-like poller: polls until the row is decided */
async function poller(p: string, id: string): Promise<void> {
  while (!stop) {
    let r: Response;
    try { r = await fetch(`${base}/v1/approvals/${id}?wait=25`, { headers: { authorization: `Bearer ${keys[p]}` } }); } catch { if (stop) return; continue; }
    if (stop) return;
    const b = await r.json().catch(() => null) as { state?: string } | null;
    if (r.status === 503) { if (parkedAll) refusedAfterPark += 1; await new Promise((res) => setTimeout(res, 2_000)); continue; }
    if (b?.state === 'pending') continue;
    const at = decidedAt.get(id);
    if (at !== undefined) answerMs.push(performance.now() - at);
    if (b?.state !== 'approved') wrongAnswers += 1;
    return;
  }
}
const pollers: Promise<void>[] = [];
const next: Record<string, number> = {};
for (const p of PROJECTS) {
  next[p] = 50;
  for (let i = 0; i < 50; i++) { pollers.push(poller(p, rows[p]![i]!)); if (i % 20 === 19) await new Promise((res) => setTimeout(res, 25)); }
}
const deadline = Date.now() + 10_000;
while (app.approvalWaiters.counts().open < 200 && Date.now() < deadline) await new Promise((res) => setTimeout(res, 20));
const parkedAtStart = app.approvalWaiters.counts().open;
parkedAll = true;

// pool-wait probe
const poolWait: number[] = [];
const probe = setInterval(() => { const s = performance.now(); void pool.connect().then((cl) => { poolWait.push(performance.now() - s); cl.release(); }, () => poolWait.push(10_000)); }, 50);

// one decision per second, round robin over the projects; the decided row's poller is replaced by one on a spare row
let decisions = 0;
let decisionErrors = 0;
let dbBusy = 0;
const decider = setInterval(() => {
  const p = PROJECTS[decisions % PROJECTS.length]!;
  const id = rows[p]![decisions >> 2]!;
  decisions += 1;
  decidedAt.set(id, performance.now());
  void app.inject({ method: 'POST', url: `/api/projects/${p}/approvals/${id}/decision`, headers: { host: new URL(base).host, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, payload: JSON.stringify({ decision: 'approve' }) })
    .then((r) => {
      if (r.statusCode === 503) dbBusy += 1;
      if (r.statusCode !== 200) decisionErrors += 1;
      // the decided poll's waiter is released before the decision answers, so the project has a free slot again
      const spare = rows[p]![next[p]!]!; next[p]! += 1;
      pollers.push(poller(p, spare));
    });
}, 1_000);

const conc = Number(values.concurrency);
const per = Number(values.batches);
const work = await Promise.all(Array.from({ length: conc }, async () => batches(await genEvents(Math.ceil(per * 200 / 9) + 1, 3, 'ingest'), 200).slice(0, per)));
const acks: number[] = [];
let notOk = 0;
const t0 = performance.now();
await Promise.all(work.map(async (bs) => {
  // the exporters keep posting (the same batches again: idempotent upserts, the same write path) until 15 decisions,
  // so every decision lands while ingest runs
  for (let round = 0; round === 0 || decisions < 15; round++) {
    for (const b of bs) {
      const s = performance.now();
      const r = await app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${keys['ingest']}` }, payload: JSON.stringify({ events: b }) });
      acks.push(performance.now() - s);
      if (r.statusCode !== 200) { notOk += 1; if (r.statusCode === 503) dbBusy += 1; }
    }
  }
}));
const ingestMs = Math.round(performance.now() - t0);
// keep deciding for at least 15 s overall so the decision numbers have samples
while (decisions < 15) await new Promise((res) => setTimeout(res, 200));
clearInterval(decider);
await new Promise((res) => setTimeout(res, 500));
clearInterval(probe);
const openAtEnd = app.approvalWaiters.counts().open;

const q = (xs: number[], p: number): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! * 10) / 10;
};
const out = {
  seed: values.seed, parkedAtStart, openAtEnd, concurrency: conc, batches: acks.length, eventsPerBatch: 200, ingestMs,
  ackP50Ms: q(acks, 0.5), ackP99Ms: q(acks, 0.99), ackMaxMs: q(acks, 1), notOk, dbBusy,
  poolWaitP50Ms: q(poolWait, 0.5), poolWaitP99Ms: q(poolWait, 0.99), poolWaitSamples: poolWait.length,
  decisions, decisionErrors, decisionToAnswerP50Ms: q(answerMs, 0.5), decisionToAnswerP99Ms: q(answerMs, 0.99), answered: answerMs.length, wrongAnswers, refusedAfterPark,
  node: process.version, database: name, run: randomBytes(3).toString('hex'),
};
process.stdout.write(`${JSON.stringify(out)}\n`);
stop = true;
await app.close();
await Promise.allSettled(pollers);
await pool.end();
const safe = notOk === 0 && dbBusy === 0 && decisionErrors === 0 && wrongAnswers === 0 && refusedAfterPark === 0 && parkedAtStart === 200 && answerMs.length === decisions;
process.exitCode = safe && (out.ackP99Ms ?? Infinity) <= 500 ? 0 : 1;
