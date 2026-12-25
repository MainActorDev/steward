/** The 9.2 OTLP bench (phase-9 plan §14, r3 V9/R7). Run once on Node 24.24:
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/otlp.ts [--seed small|full] [--writers 4] [--batches 10]
 *        [--event-writers 2] [--reads 50] [--purge-spans 0]
 *
 *  The A2 year seed (`--seed full`: 10 projects, ~1.54 M spans) in a new `b92_bench_<stamp>` database (left for the
 *  operator to drop), the real app on a port, real sockets:
 *  - COLD (the first OTLP batches on the fresh database, reported separately) and WARM: `writers` exporters each post
 *    `batches` batches of 512 spans (32 traces × 16 spans; each trace's root arrives one batch LATER than its
 *    children — out-of-order roots), rotating JSON, protobuf, JSON+gzip, protobuf+gzip. Logged per leg: ack
 *    p50/p99/max, spans/s, and the `otlp:` lock wait / hold per batch (p50/p99/max, from the route's debug line).
 *    Gated: ack p99 ≤ 500 ms (the ingest target) in the WARM leg; the COLD leg and the lock-wait p99 are reported
 *    against the same target (r4 R7: r3-q2 measured a cold lock-wait p99 of 963 ms under 4 flooding writers).
 *  - during WARM, `event-writers` Steward apps post the same runs through `/v1/events` and Steward's own OTLP
 *    exporter into one project (re-sends of the same ids). Gated: no `40P01` and no 5xx anywhere.
 *  - reads: an OTLP trace of 50 spans and one of 5,000 spans; the runs list and both trace pages, `reads` times each
 *    after 5 warm-ups. Gated: p95 ≤ 300 ms (the A2 read target).
 *  - `--purge-spans N` (> 0): a project with N spans + N/10 usage rows purged by the D19 loop's batch function.
 *    Logged: batches, per-batch p50/p99/max, total. Gated: every batch ≤ 1 s. A 10× project-year is
 *    36,500,000 spans (plan §8); the run's N is printed with the result.
 *  Prints one JSON line; exit code 1 when a gate fails. */

import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { create, toBinary } from '@bufbuild/protobuf';
import { otlpBody, toOtlpSpan } from '@mainactordev/steward';
import { buildApp } from '../src/app.ts';
import { DEFAULT_REDACT, type Config } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { purgeProjectBatch } from '../src/jobs/project-purge.ts';
import { setPrice } from '../src/prices/store.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';
import { ExportTraceServiceRequestSchema } from '../src/otlp/proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';
import { batches as eventBatches, genEvents } from '../test/helpers/ingest.ts';
import { seedSql } from './a2.ts';

const { values } = parseArgs({ options: {
  seed: { type: 'string', default: 'small' }, writers: { type: 'string', default: '4' }, batches: { type: 'string', default: '10' },
  'event-writers': { type: 'string', default: '2' }, reads: { type: 'string', default: '50' }, 'purge-spans': { type: 'string', default: '0' },
  // diagnosis: auto_explain of statements slower than N ms into the server log (0 = off); VACUUM ANALYZE after the seed
  'explain-ms': { type: 'string', default: '0' }, 'log-statements': { type: 'boolean', default: false }, 'vacuum-analyze': { type: 'boolean', default: false },
} });
const WRITERS = Number(values.writers), BATCHES = Number(values.batches), EVW = Number(values['event-writers']), READS = Number(values.reads), PURGE = Number(values['purge-spans']);
const admin = process.env['STEWARD_TEST_PG'];
if (!admin) { process.stderr.write('STEWARD_TEST_PG is required\n'); process.exit(2); }

const q = (xs: number[], p: number): number => { if (xs.length === 0) return 0; const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]! * 10) / 10; };
const stats = (xs: number[]) => ({ n: xs.length, p50: q(xs, 50), p95: q(xs, 95), p99: q(xs, 99), max: q(xs, 100) });
const hex = (n: bigint | number, w: number): string => BigInt(n).toString(16).padStart(w, '0');
const bytes = (h: string): Uint8Array => Uint8Array.from(Buffer.from(h, 'hex'));

const name = `b92_bench_${Date.now()}`;
{ const c = new Client({ connectionString: admin }); await c.connect(); await c.query(`CREATE DATABASE ${name}`); await c.end(); }
const u = new URL(admin); u.pathname = `/${name}`;
const url = u.toString();
const pool = createPool(url, { max: 20 });
await migrate(pool);
const seeder = new Client({ connectionString: url });
await seeder.connect();
const seedT0 = performance.now();
await seeder.query(seedSql(values.seed as 'small' | 'full'));
const keys: Record<string, string> = {};
for (const p of ['ot', 'dbl', 'rd']) {
  await seeder.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [p]);
  const g = generateKey();
  await seeder.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, $2, $3, 'bench', 'ingest', 'bench')`, [g.keyId, p, secretHash(g.secret)]);
  keys[p] = g.key;
}
await seeder.query('ANALYZE');
if (values['vacuum-analyze']) await seeder.query('VACUUM ANALYZE');
// diagnosis: every statement's duration into the server log (the per-statement split of the lock hold)
if (values['log-statements']) await seeder.query(`ALTER DATABASE ${name} SET log_min_duration_statement = 0`);
const EXPLAIN_MS = Number(values['explain-ms']);
if (EXPLAIN_MS > 0) {
  // superuser-only diagnosis on the bench database: every later session loads auto_explain (plans with timing and
  // buffers of statements over EXPLAIN_MS, nested statements too) into the server log
  for (const [k, v] of [['session_preload_libraries', 'auto_explain'], ['auto_explain.log_min_duration', `${EXPLAIN_MS}ms`], ['auto_explain.log_analyze', 'on'], ['auto_explain.log_buffers', 'on'], ['auto_explain.log_nested_statements', 'on']] as const) {
    await seeder.query(`ALTER DATABASE ${name} SET ${k} = '${v}'`);
  }
}
const seedMs = performance.now() - seedT0;
await setPrice(pool, 'gpt-4o-mini', { inputPerMTok: 0.15, outputPerMTok: 0.6 }, { userId: null, label: 'bench' });

const lines: string[] = [];
const config: Config = { databaseUrl: url, host: '127.0.0.1', port: 0, logins: false, logLevel: 'debug', publicUrl: 'http://localhost:7430', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: true, jobs: false, diskBudgetGb: null, redact: DEFAULT_REDACT,
  otlp: { enabled: true, maxBytes: 4 * 1024 * 1024, spansPerDay: 0, spansPerDayTotal: 0, spansPerDayFloor: 0 } };
const app = buildApp({ config, pool, ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1e9 }), logStream: { write: (l: string) => { lines.push(l); } } });
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

// ---------------------------------------------------------------------------------------------------- batch shapes
type S = { trace: string; id: string; parent: string | null; name: string; model: boolean };
const nowNs = (): bigint => BigInt(Date.now()) * 1_000_000n;
function jsonOf(spans: S[]): string {
  const t1 = nowNs(), t0 = t1 - 2_000_000_000n;
  return JSON.stringify({ resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'bench-app' } }] }, scopeSpans: [{ scope: { name: 'bench' }, spans: spans.map((s) => ({
    traceId: s.trace, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: s.name, kind: 3, startTimeUnixNano: String(t0), endTimeUnixNano: String(t1),
    attributes: s.model ? [{ key: 'gen_ai.operation.name', value: { stringValue: 'chat' } }, { key: 'gen_ai.request.model', value: { stringValue: 'gpt-4o-mini' } },
      { key: 'gen_ai.usage.input_tokens', value: { intValue: 1200 } }, { key: 'gen_ai.usage.output_tokens', value: { intValue: 300 } }, { key: 'http.request.method', value: { stringValue: 'POST' } }]
      : [{ key: 'http.request.method', value: { stringValue: 'GET' } }, { key: 'server.address', value: { stringValue: 'api.example' } }],
  })) }] }] });
}
function protoOf(spans: S[]): Buffer {
  const t1 = nowNs(), t0 = t1 - 2_000_000_000n;
  const kv = (key: string, v: string | number) => ({ key, value: { value: typeof v === 'number' ? { case: 'intValue' as const, value: BigInt(v) } : { case: 'stringValue' as const, value: v } } });
  return Buffer.from(toBinary(ExportTraceServiceRequestSchema, create(ExportTraceServiceRequestSchema, { resourceSpans: [{ resource: { attributes: [kv('service.name', 'bench-app')] }, scopeSpans: [{ scope: { name: 'bench' }, spans: spans.map((s) => ({
    traceId: bytes(s.trace), spanId: bytes(s.id), parentSpanId: s.parent ? bytes(s.parent) : new Uint8Array(), name: s.name, kind: 3, startTimeUnixNano: t0, endTimeUnixNano: t1,
    attributes: s.model ? [kv('gen_ai.operation.name', 'chat'), kv('gen_ai.request.model', 'gpt-4o-mini'), kv('gen_ai.usage.input_tokens', 1200), kv('gen_ai.usage.output_tokens', 300)]
      : [kv('http.request.method', 'GET'), kv('server.address', 'api.example')],
  })) }] }] })));
}
const ENC = [
  { type: 'application/json', gzip: false }, { type: 'application/x-protobuf', gzip: false },
  { type: 'application/json', gzip: true }, { type: 'application/x-protobuf', gzip: true },
] as const;

/** one writer's batches: 32 traces × 16 spans; each batch carries its own children plus the previous batch's roots */
function writerBatches(writer: number, leg: string, n: number): S[][] {
  const salt = `${leg}${writer}`;
  const traceOf = (b: number, t: number) => hex(BigInt(`0x${Buffer.from(salt).toString('hex').slice(0, 8).padEnd(8, '0')}`) * 1_000_000n + BigInt(b * 100 + t + 1), 32);
  const idOf = (b: number, t: number, k: number) => hex(BigInt(`0x${randomBytes(4).toString('hex')}`) * 65_536n + BigInt(b * 1_024 + t * 32 + k + 1), 16);
  const out: S[][] = [];
  let pendingRoots: S[] = [];
  for (let b = 0; b <= n; b++) {
    const batch: S[] = [...pendingRoots];
    pendingRoots = [];
    if (b < n) for (let t = 0; t < 32; t++) {
      const trace = traceOf(b, t);
      const root = idOf(b, t, 0);
      pendingRoots.push({ trace, id: root, parent: null, name: 'POST /chat', model: false });
      const need = b === 0 ? 16 : 15; // keep 512 per batch once roots ride along
      for (let k = 1; k < need; k++) batch.push({ trace, id: idOf(b, t, k), parent: root, name: k % 3 === 0 ? 'chat gpt-4o-mini' : 'GET /stock', model: k % 3 === 0 });
    }
    if (batch.length > 0) out.push(batch);
  }
  return out;
}

async function post(key: string, spans: S[], i: number): Promise<{ ms: number; status: number }> {
  const e = ENC[i % ENC.length]!;
  const raw = e.type === 'application/json' ? Buffer.from(jsonOf(spans)) : protoOf(spans);
  const body = e.gzip ? gzipSync(raw) : raw;
  const t0 = performance.now();
  const r = await fetch(`${base}/otlp/v1/traces`, { method: 'POST', body, headers: { 'content-type': e.type, ...(e.gzip ? { 'content-encoding': 'gzip' } : {}), authorization: `Bearer ${key}` } });
  await r.arrayBuffer();
  return { ms: performance.now() - t0, status: r.status };
}

const lockStats = (from: number) => {
  const wait: number[] = [], hold: number[] = [];
  for (const l of lines.slice(from)) if (l.includes('otlpLockWaitMs')) { const j = JSON.parse(l) as { otlpLockWaitMs: number; otlpLockHoldMs: number }; wait.push(j.otlpLockWaitMs); hold.push(j.otlpLockHoldMs); }
  return { wait: stats(wait), hold: stats(hold) };
};

/** samples of what the database is doing while a leg runs (every 250 ms): non-idle backends by wait event, and vacuums */
function sampler() {
  const s = new Client({ connectionString: admin });
  const waits: Record<string, number> = {};
  const vacuums: Record<string, number> = {};
  let n = 0;
  let on = true;
  const run = (async () => {
    await s.connect();
    while (on) {
      const a = await s.query<{ k: string }>(`SELECT coalesce(wait_event_type || ':' || wait_event, 'cpu') || ' | ' || CASE WHEN backend_type = 'autovacuum worker' THEN 'autovacuum' WHEN query LIKE 'COMMIT%' THEN 'COMMIT' ELSE left(regexp_replace(query, '[[:space:]]+', ' ', 'g'), 48) END AS k
        FROM pg_stat_activity WHERE datname = $1 AND state <> 'idle' AND pid <> pg_backend_pid()`, [name]);
      for (const r of a.rows) waits[r.k] = (waits[r.k] ?? 0) + 1;
      const v = await s.query<{ k: string }>(`SELECT relid::regclass::text || ' ' || phase AS k FROM pg_stat_progress_vacuum WHERE datname = $1`, [name]);
      for (const r of v.rows) vacuums[r.k] = (vacuums[r.k] ?? 0) + 1;
      n += 1;
      await new Promise((r) => setTimeout(r, 250));
    }
    await s.end();
  })();
  return { stop: async () => { on = false; await run; return { samples: n, waits: Object.fromEntries(Object.entries(waits).sort((a, b) => b[1] - a[1]).slice(0, 12)), vacuums }; } };
}

async function ingestLeg(leg: string, alsoEvents: boolean) {
  const smp = sampler();
  const startedAt = new Date().toISOString();
  const from = lines.length;
  const acks: number[] = [];
  const statuses: Record<number, number> = {};
  let spans = 0;
  const t0 = performance.now();
  const otlpWriters = Array.from({ length: WRITERS }, (_, w) => (async () => {
    const bs = writerBatches(w, leg, BATCHES);
    for (let i = 0; i < bs.length; i++) { const r = await post(keys['ot']!, bs[i]!, i + w); acks.push(r.ms); statuses[r.status] = (statuses[r.status] ?? 0) + 1; spans += bs[i]!.length; }
  })());
  const ev = { acks: [] as number[], statuses: {} as Record<number, number>, otlpStatuses: {} as Record<number, number> };
  const eventWriters = alsoEvents ? Array.from({ length: EVW }, () => (async () => {
    const events = await genEvents(20, 4, 'dbl');
    const otlp = events.map((e) => toOtlpSpan(e)).filter((s) => s !== null).map((span) => ({ projectId: 'dbl', span }));
    for (let round = 0; round < 3; round++) {
      await Promise.all([
        (async () => { for (const b of eventBatches(events)) { const t = performance.now(); const r = await fetch(`${base}/v1/events`, { method: 'POST', body: JSON.stringify({ events: b }), headers: { 'content-type': 'application/json', authorization: `Bearer ${keys['dbl']}` } }); await r.arrayBuffer(); ev.acks.push(performance.now() - t); ev.statuses[r.status] = (ev.statuses[r.status] ?? 0) + 1; } })(),
        (async () => { for (let i = 0; i < otlp.length; i += 200) { const r = await fetch(`${base}/otlp/v1/traces`, { method: 'POST', body: JSON.stringify(otlpBody(otlp.slice(i, i + 200) as never, '0.15.0')), headers: { 'content-type': 'application/json', authorization: `Bearer ${keys['dbl']}` } }); await r.arrayBuffer(); ev.otlpStatuses[r.status] = (ev.otlpStatuses[r.status] ?? 0) + 1; } })(),
      ]);
    }
  })()) : [];
  await Promise.all([...otlpWriters, ...eventWriters]);
  const db = await smp.stop();
  const secs = (performance.now() - t0) / 1000;
  const deadlocks = lines.slice(from).filter((l) => l.includes('40P01')).length;
  const errors5xx = lines.slice(from).filter((l) => /"statusCode":5\d\d/.test(l)).length;
  return { leg, requests: acks.length, spans, spansPerSec: Math.round(spans / secs), ack: stats(acks), statuses, lock: lockStats(from), ...(alsoEvents ? { doubled: { eventsAck: stats(ev.acks), eventsStatuses: ev.statuses, otlpStatuses: ev.otlpStatuses } } : {}), deadlocks, errors5xx, db, startedAt, endedAt: new Date().toISOString() };
}

const cold = await ingestLeg('cold', false);
const warm = await ingestLeg('warm', true);
const orphans = Number((await pool.query(`SELECT count(*) AS n FROM spans WHERE project_id = 'ot' AND run_id LIKE 'otlp:%'`)).rows[0].n);

// -------------------------------------------------------------------------------------------------------- reads
async function trace(n: number, salt: number): Promise<string> {
  const trace = hex(BigInt(salt) * 1_000_000_007n, 32);
  const root = hex(BigInt(salt) * 1_000_003n, 16);
  const all: S[] = [{ trace, id: root, parent: null, name: 'POST /batch', model: false }];
  for (let k = 1; k < n; k++) all.push({ trace, id: hex(BigInt(salt) * 1_000_003n + BigInt(k), 16), parent: k < 50 ? root : hex(BigInt(salt) * 1_000_003n + BigInt(1 + (k % 49)), 16), name: k % 3 === 0 ? 'chat gpt-4o-mini' : 'GET /x', model: k % 3 === 0 });
  for (let i = 0; i < all.length; i += 500) { const r = await post(keys['rd']!, all.slice(i, i + 500), 0); if (r.status !== 200) throw new Error(`trace seed ${r.status}`); }
  return root;
}
const small = await trace(50, 11);
const big = await trace(5_000, 13);
async function readMs(path: string): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < 5 + READS; i++) {
    const t0 = performance.now();
    const r = await fetch(`${base}${path}`);
    await r.arrayBuffer();
    if (r.status !== 200) throw new Error(`${path} → ${r.status}`);
    if (i >= 5) out.push(performance.now() - t0);
  }
  return out;
}
const reads = {
  runsList: stats(await readMs('/api/projects/rd/runs')),
  trace50: stats(await readMs(`/api/projects/rd/runs/${small}/trace`)),
  trace5000: stats(await readMs(`/api/projects/rd/runs/${big}/trace`)),
  runsListSeededProject: stats(await readMs('/api/projects/bench-00/runs')),
};

// -------------------------------------------------------------------------------------------------------- purge
let purge: Record<string, unknown> | null = null;
if (PURGE > 0) {
  const s = new Client({ connectionString: url });
  await s.connect();
  await s.query(`INSERT INTO projects (id, name, deleting_at) VALUES ('pg', 'pg', now())`);
  const t0 = performance.now();
  for (let off = 0; off < PURGE; off += 1_000_000) {
    const n = Math.min(1_000_000, PURGE - off);
    await s.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs)
      SELECT 'pg', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), CASE WHEN g % 16 = 1 THEN 'run' ELSE 'span' END, 'op', 'ok',
             now() - (g % 365) * interval '1 day', now() - (g % 365) * interval '1 day', '{"source":"otlp","service.name":"bench-app"}'
        FROM generate_series($1::bigint + 1, $1::bigint + $2) g`, [off, n]);
    await s.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted)
      SELECT 'pg', lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), 'gpt-4o-mini', 1200, 0, 0, 300, 0.00036, true, now(), false
        FROM generate_series($1::bigint + 1, $1::bigint + $2) g WHERE g % 10 = 0`, [off, n]);
  }
  await s.query(`INSERT INTO project_purge (project_id) VALUES ('pg')`);
  await s.query('ANALYZE spans; ANALYZE usage');
  await s.end();
  const seedPurgeMs = performance.now() - t0;
  const per: number[] = [];
  const t1 = performance.now();
  // a big purge waits after its clean sweep for a vacuum of spans, usage and content (9.2 owner ruling): the bench
  // stands in for autovacuum with one `VACUUM (ANALYZE)` then, as a real install's autovacuum would run it; its time is
  // reported apart (it is not a purge batch), and so is the last batch (the project row and its cascade)
  let vacuumMs: number | null = null;
  let lastMs = 0;
  const phases: Record<string, number[]> = {};
  for (;;) {
    const b0 = performance.now();
    const b = await purgeProjectBatch(pool);
    const ms = performance.now() - b0;
    per.push(ms);
    if (b) (phases[b.phase] ??= []).push(ms);
    if (b?.phase === 'waiting-vacuum' && vacuumMs === null) {
      const v = new Client({ connectionString: url });
      await v.connect();
      const v0 = performance.now();
      await v.query('VACUUM (ANALYZE) spans, usage, content');
      vacuumMs = Math.round(performance.now() - v0);
      await v.end();
    }
    if (b === null || b.done) { lastMs = ms; break; }
  }
  purge = { spans: PURGE, usage: Math.floor(PURGE / 10), seedMs: Math.round(seedPurgeMs), batches: per.length, batch: stats(per), totalMs: Math.round(performance.now() - t1),
    vacuumStandInMs: vacuumMs, lastBatchMs: Math.round(lastMs * 10) / 10, byPhase: Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, stats(v)])) };
}

await app.close();
await pool.end();

const gates = {
  warmAckP99Le500: warm.ack.p99 <= 500,
  noDeadlock: cold.deadlocks + warm.deadlocks === 0,
  no5xx: cold.errors5xx + warm.errors5xx === 0 && Object.keys(cold.statuses).every((s) => s === '200') && Object.keys(warm.statuses).every((s) => s === '200')
    && Object.keys(warm.doubled?.eventsStatuses ?? {}).every((s) => s === '200') && Object.keys(warm.doubled?.otlpStatuses ?? {}).every((s) => s === '200'),
  noOrphans: orphans === 0,
  readsP95Le300: Object.values(reads).every((r) => r.p95 <= 300),
  purgeBatchLe1s: purge === null || (purge['batch'] as { max: number }).max <= 1_000,
};
const reported = { coldAckP99Le500: cold.ack.p99 <= 500, coldLockWaitP99Le500: cold.lock.wait.p99 <= 500, warmLockWaitP99Le500: warm.lock.wait.p99 <= 500 };
process.stdout.write(`${JSON.stringify({ node: process.version, database: name, seed: values.seed, seedMs: Math.round(seedMs), writers: WRITERS, batchesPerWriter: BATCHES, cold, warm, orphans, reads, purge, gates, reported })}\n`);
process.exit(Object.values(gates).every(Boolean) ? 0 : 1);
