/** Ingest bench (plan §5.10 done-when 7; design Q1: ack p99 ≤ 500 ms for a 200-event batch).
 *
 *    STEWARD_TEST_PG=postgres://… node --import tsx bench/ingest.ts [batches=200] [batchSize=200]
 *
 *  Creates a throwaway database (a role that may CREATE DATABASE), migrates it, starts the real app on a free port, and
 *  posts `batches` batches of `batchSize` real Steward events (runLoop + MockProvider, schema v1) one after another, as
 *  one exporter does, over HTTP with a real key. Reports the ack latency (request sent → answer read) and checks every
 *  span was stored once. The database is dropped at the end.
 *
 *  Stage 9.2 options (environment): `BENCH_DB_URL` = an existing, migrated database to post into instead (e.g. the
 *  OTLP bench's full year seed; it is never dropped, and the spans count is this run's own); `BENCH_PURGE_TRIGGERS=off`
 *  disables the 0010 purge write-marking triggers for the run (re-enabled at the end), to measure what they cost. */

import { DEFAULT_REDACT } from '../src/config.ts';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import { createTelemetry, memorySink, MockProvider, runLoop, type LoopTool, type StewardEvent } from '@mainactordev/steward';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { generateKey, secretHash } from '../src/projects/keys.ts';

const [BATCHES, SIZE] = [Number(process.argv[2] ?? 200), Number(process.argv[3] ?? 200)];
const admin = process.env['STEWARD_TEST_PG'];
if (!admin) { console.error('set STEWARD_TEST_PG to a postgres:// URL of a role that may CREATE DATABASE'); process.exit(2); }

async function events(n: number): Promise<StewardEvent[]> {
  const sink = memorySink();
  const tool = (name: string) => ({ name, description: name, parameters: { type: 'object' }, execute: async () => 'x'.repeat(200) }) as unknown as LoopTool;
  const tools = [tool('search_files'), tool('read_file')];
  const hops = 6;
  for (let r = 0; sink.events.length < n; r++) {
    const script = [
      ...Array.from({ length: hops - 1 }, (_, h) => ({ kind: 'assistant', content: null,
        toolCalls: [0, 1].map((i) => ({ id: `c${h}_${i}`, type: 'function', function: { name: tools[i]!.name, arguments: '{"q":"abc"}' } })),
        usage: { promptTokens: 3000, completionTokens: 200, cacheReadTokens: 2000 } })),
      { kind: 'assistant', content: 'done', usage: { promptTokens: 3000, completionTokens: 400 } },
    ];
    await runLoop('s', 'u', {
      provider: new MockProvider(script as never), tools, budget: { maxHops: hops + 2 },
      telemetry: createTelemetry({ projectId: 'bench', observers: [sink.observe], prices: r % 5 === 4 ? {} : { 'mock-model': { inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3 } } } as never),
      trace: { sessionId: `sess_${r % 7}`, agent: { id: 'writer' } },
    } as never);
  }
  return sink.events.slice(0, n);
}

const pct = (xs: number[], p: number): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!; };

const reuse = process.env['BENCH_DB_URL'];
const name = `steward_bench_${randomBytes(4).toString('hex')}`;
const url = reuse ? new URL(reuse) : new URL(admin); if (!reuse) url.pathname = `/${name}`;
const root = new Client({ connectionString: admin });
await root.connect();
if (!reuse) await root.query(`CREATE DATABASE ${name}`);
const pool = createPool(url.toString());
const TRIGGERS: [string, string][] = [['spans', 'spans_purge_dirty_ins'], ['spans', 'spans_purge_dirty_upd'], ['usage', 'usage_purge_dirty_ins'], ['usage', 'usage_purge_dirty_upd'], ['content', 'content_purge_dirty_ins'], ['content', 'content_purge_dirty_upd']];
const triggersOff = process.env['BENCH_PURGE_TRIGGERS'] === 'off';
try {
  await migrate(pool);
  if (triggersOff) for (const [t, g] of TRIGGERS) await pool.query(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
  const g = generateKey();
  await pool.query(`INSERT INTO projects (id, name) VALUES ('bench', 'bench') ON CONFLICT DO NOTHING`);
  const spansBefore = Number((await pool.query(`SELECT count(*) AS n FROM spans WHERE project_id = 'bench'`)).rows[0].n);
  await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, 'bench', $2, 'bench', 'ingest', 'bench')`, [g.keyId, secretHash(g.secret)]);
  const t0 = performance.now();
  const ev = await events(BATCHES * SIZE);
  const genMs = performance.now() - t0;
  const app = buildApp({ config: { databaseUrl: url.toString(), host: '127.0.0.1', port: 0, logins: true, logLevel: 'warn', publicUrl: 'http://127.0.0.1', trustProxy: [], backupDir: null, backupKeep: 14, skipPreMigrationDump: false, jobs: false, diskBudgetGb: null, redact: DEFAULT_REDACT }, pool });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const endpoint = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/v1/events`;
  const acks: number[] = []; const bytes: number[] = [];
  let failed = 0;
  const wall0 = performance.now();
  for (let b = 0; b < BATCHES; b++) {
    const body = JSON.stringify({ events: ev.slice(b * SIZE, (b + 1) * SIZE), exporter: { dropped: 0, rejected: 0, sdkVersion: 'bench', instanceId: 'bench' } });
    bytes.push(Buffer.byteLength(body));
    const s = performance.now();
    const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${g.key}` }, body });
    const j = (await r.json()) as { rejected?: unknown[] };
    acks.push(performance.now() - s);
    if (r.status !== 200 || (j.rejected?.length ?? 1) !== 0) failed++;
    // the bucket allows 20 requests/s per key: pace like an exporter at its limit
    const wait = 50 - (performance.now() - s);
    if (wait > 0) await new Promise((res) => setTimeout(res, wait));
  }
  const wallMs = performance.now() - wall0;
  await app.close();
  const stored = (await pool.query(`SELECT ((SELECT count(*) FROM spans WHERE project_id = 'bench') - $1)::int AS spans`, [spansBefore])).rows[0];
  const wantSpans = new Set(ev.map((e) => e.spanId)).size;
  const round = (x: number) => Math.round(x * 10) / 10;
  const report = {
    node: process.version, server: (await pool.query('SHOW server_version')).rows[0].server_version,
    batches: BATCHES, batchSize: SIZE, events: ev.length, generateMs: Math.round(genMs),
    bodyBytes: { min: Math.min(...bytes), max: Math.max(...bytes) },
    ackMs: { p50: round(pct(acks, 50)), p95: round(pct(acks, 95)), p99: round(pct(acks, 99)), max: round(Math.max(...acks)), mean: round(acks.reduce((a, b) => a + b, 0) / acks.length) },
    eventsPerSecond: Math.round(ev.length / (acks.reduce((a, b) => a + b, 0) / 1000)), wallMs: Math.round(wallMs),
    failed, stored, expectedSpans: wantSpans, purgeTriggers: triggersOff ? 'off' : 'on', database: reuse ? 'existing' : 'fresh', q1: pct(acks, 99) <= 500 ? 'p99 ≤ 500 ms: met' : 'p99 ≤ 500 ms: MISSED',
  };
  console.log(JSON.stringify(report, null, 2));
  if (failed > 0 || stored.spans !== wantSpans) process.exitCode = 1;
} finally {
  if (triggersOff) for (const [t, g] of TRIGGERS) await pool.query(`ALTER TABLE ${t} ENABLE TRIGGER ${g}`).catch(() => undefined);
  await pool.end();
  if (!reuse) await root.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await root.end();
}
