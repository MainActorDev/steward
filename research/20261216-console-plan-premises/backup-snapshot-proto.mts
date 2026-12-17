// Prototype (a model of the seam): the backup job records per-table row counts IN THE SAME SNAPSHOT that
// pg_dump dumps (pg_export_snapshot + pg_dump --snapshot), so the weekly restore check can demand exact
// equality even though ingest keeps writing during the dump. Mutation `no-snapshot` counts outside the
// dump's snapshot (what a naive job would do) and must go red.
// Run from the steward worktree root: node --import tsx <this file> <pgport> <pg_bin_dir> [no-snapshot]
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const require = createRequire(process.cwd() + '/package.json');
const pg = require('pg');
const [PORT, BIN, MUT = 'none'] = [Number(process.argv[2]), process.argv[3]!, process.argv[4]];
const cfg = (database: string) => ({ host: '127.0.0.1', port: PORT, user: 'postgres', database });
const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(PORT), PGUSER: 'postgres' };
const admin = new pg.Client(cfg('postgres')); await admin.connect();
for (const d of ['bk_live', 'bk_restore']) { await admin.query(`DROP DATABASE IF EXISTS ${d}`); await admin.query(`CREATE DATABASE ${d}`); }
const live = new pg.Client(cfg('bk_live')); await live.connect();
await live.query(`CREATE TABLE spans(project_id text, span_id text, PRIMARY KEY (project_id, span_id)); CREATE TABLE usage(project_id text, span_id text, PRIMARY KEY (project_id, span_id));
  INSERT INTO spans SELECT 'p', md5(g::text) FROM generate_series(1, 200000) g; INSERT INTO usage SELECT 'p', md5(g::text) FROM generate_series(1, 50000) g;`);

// a writer that keeps ingesting while the backup runs
const writer = new pg.Client(cfg('bk_live')); await writer.connect();
let writing = true; let written = 0;
const loop = (async () => { while (writing) { await writer.query(`INSERT INTO spans SELECT 'p', md5(random()::text || clock_timestamp()::text) FROM generate_series(1, 200)`); written += 200; } })();

const snap = new pg.Client(cfg('bk_live')); await snap.connect();
await snap.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
const snapshotId = (await snap.query('SELECT pg_export_snapshot() AS s')).rows[0].s;
const countIn = async (c: any) => ({ spans: (await c.query('SELECT count(*)::int AS n FROM spans')).rows[0].n, usage: (await c.query('SELECT count(*)::int AS n FROM usage')).rows[0].n });
await new Promise((r) => setTimeout(r, 200)); // ingest moves on between the snapshot and the dump
const recorded = MUT === 'no-snapshot' ? await countIn(live) : await countIn(snap);
await run(`${BIN}/pg_dump`, ['--format=custom', '--no-owner', ...(MUT === 'no-snapshot' ? [] : [`--snapshot=${snapshotId}`]), '--file=/tmp/steward-bk-probe.dump'], { env: { ...env, PGDATABASE: 'bk_live' } });
await snap.query('COMMIT');
writing = false; await loop;
await run(`${BIN}/pg_restore`, ['--no-owner', '--exit-on-error', '--dbname=bk_restore', '/tmp/steward-bk-probe.dump'], { env });
const rc = new pg.Client(cfg('bk_restore')); await rc.connect();
const restored = await countIn(rc);
const ok = JSON.stringify(recorded) === JSON.stringify(restored);
console.log(`mutation=${MUT} rows written during the backup: ${written}; recorded ${JSON.stringify(recorded)} restored ${JSON.stringify(restored)}`);
console.log(`RESULT ${ok ? 'GREEN' : 'RED'} (restore check: counts recorded at dump time == restored counts: ${ok})`);
await Promise.all([rc.end(), live.end(), writer.end(), snap.end()]);
for (const d of ['bk_live', 'bk_restore']) await admin.query(`DROP DATABASE ${d}`);
await admin.end();
process.exitCode = ok ? 0 : 1;
