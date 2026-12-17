// Probes for two Phase 1 seams (models, not the seams):
//  (a) Fastify 5 (the repo's installed version): default body limit -> 413 + the error code the ingest
//      route maps to problem JSON; bodyLimit is checked on the raw body; trustProxy limited to a CIDR.
//  (b) backup -> restore check: pg_dump -Fc of a seeded DB, pg_restore into a scratch DB, row counts equal.
// Run from the steward worktree root: node --import tsx <this file> <pgport> <pg_bin_dir>
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
const run = promisify(execFile);
const require = createRequire(process.cwd() + '/package.json');
const Fastify = require('fastify');
const pg = require('pg');
const PORT = Number(process.argv[2]); const BIN = process.argv[3];
const out: string[] = []; const log = (s: string) => { out.push(s); console.log(s); };

// (a) Fastify
const app = Fastify({ logger: false, trustProxy: '172.16.0.0/12' });
app.post('/v1/events', async (req: any) => ({ ip: req.ip, n: req.body.events.length }));
app.setErrorHandler((err: any, _req: any, reply: any) => reply.code(err.statusCode ?? 500).type('application/problem+json').send({ type: 'about:blank', title: err.code, status: err.statusCode }));
await app.ready();
const ev = (n: number, pad: number) => JSON.stringify({ events: Array.from({ length: n }, () => ({ pad: 'x'.repeat(pad) })) });
const small = await app.inject({ method: 'POST', url: '/v1/events', payload: ev(10, 10), headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, remoteAddress: '172.18.0.5' });
const spoof = await app.inject({ method: 'POST', url: '/v1/events', payload: ev(10, 10), headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, remoteAddress: '198.51.100.7' });
const big = await app.inject({ method: 'POST', url: '/v1/events', payload: ev(200, 6_000), headers: { 'content-type': 'application/json' } });
const gz = await app.inject({ method: 'POST', url: '/v1/events', payload: ev(1, 1), headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' } });
log(`fastify ${app.version}: small ${small.statusCode} ${small.body}`);
log(`fastify: X-Forwarded-For from outside the trusted CIDR ignored -> ${spoof.body}`);
log(`fastify: ${ev(200, 6_000).length} B body -> ${big.statusCode} ${big.body}`);
log(`fastify: content-encoding gzip without a decoder -> ${gz.statusCode} ${gz.body}`);
await app.close();

// (b) backup + restore check
const admin = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' }); await admin.connect();
const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(PORT), PGUSER: 'postgres' };
const ver = (await run(`${BIN}/pg_dump`, ['--version'])).stdout.trim();
const t0 = performance.now();
await run(`${BIN}/pg_dump`, ['--format=custom', '--no-owner', '--file=/tmp/steward-console-probe.dump'], { env: { ...env, PGDATABASE: 'ingest_a' } });
const dumpMs = performance.now() - t0;
await admin.query('DROP DATABASE IF EXISTS restore_check'); await admin.query('CREATE DATABASE restore_check');
const t1 = performance.now();
await run(`${BIN}/pg_restore`, ['--no-owner', '--exit-on-error', '--dbname=restore_check', '/tmp/steward-console-probe.dump'], { env });
const restoreMs = performance.now() - t1;
const countAll = async (db: string) => { const c = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: db }); await c.connect();
  const tabs = (await c.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"`)).rows.map((r: any) => r.tablename);
  const m: Record<string, number> = {}; for (const t of tabs) m[t] = (await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n; await c.end(); return m; };
const src = await countAll('ingest_a'); const dst = await countAll('restore_check');
log(`${ver}; server ${(await admin.query('SHOW server_version')).rows[0].server_version}; dump ${dumpMs.toFixed(0)} ms, restore ${restoreMs.toFixed(0)} ms`);
log(`restore check counts equal: ${JSON.stringify(src) === JSON.stringify(dst)} ${JSON.stringify(dst)}`);
await admin.query('DROP DATABASE restore_check'); await admin.end();
