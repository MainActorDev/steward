// p6: the planned serve run store at 10× the assumed volume (10,000 runs/day, 40 events/run), on SQLite and Postgres.
// Seeds 30 days of runs (300,000) and ONE day of events (400,000; the 7-day total is extrapolated ×7).
// Measures bytes per row, the hot reads (a caller's runs newest-first keyset page; re-join replay after a seq),
// their plans, and the purge delete. Usage: node --import tsx p6-store-seed.mts <pgUrl>
import Database from 'better-sqlite3';
import pg from 'pg';
import { mkdtempSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const PG = process.argv[2]!;
const RUNS = 300_000, EVENT_RUNS = 10_000, EV_PER_RUN = 40, CALLERS = 50, DAY = 86_400_000, now = Date.now();
const out: Record<string, unknown> = { node: process.version, runs: RUNS, events: EVENT_RUNS * EV_PER_RUN };
const answer = 'a'.repeat(600); const delta = JSON.stringify({ delta: 'x'.repeat(180) });
const runRow = (i: number) => [`run_${String(i).padStart(26, '0')}`, `sess_${String(i % 100_000).padStart(26, '0')}`, 'support', '7', `key:${(i % CALLERS).toString(16).padStart(16, '0')}`, i % 20 === 0 ? 'failed' : 'succeeded', 'stream', 120, answer, null, null, '{"input":1200,"cacheRead":0,"cacheWrite":0,"output":300}', 0.0042, 1, now - Math.floor((i / RUNS) * 30 * DAY), now - Math.floor((i / RUNS) * 30 * DAY) + 5, now - Math.floor((i / RUNS) * 30 * DAY) + 9000];
const DDL = (big: string, txt: string) => [
  `CREATE TABLE steward_serve_runs (id ${txt} PRIMARY KEY, session_id ${txt} NOT NULL, agent ${txt} NOT NULL, agent_version ${txt}, caller ${txt} NOT NULL, status ${txt} NOT NULL, mode ${txt} NOT NULL, input_bytes integer NOT NULL, answer ${txt}, error_code ${txt}, error_message ${txt}, usage_json ${txt}, cost_usd double precision, priced integer NOT NULL, created_at ${big} NOT NULL, started_at ${big}, ended_at ${big})`,
  `CREATE INDEX steward_serve_runs_caller ON steward_serve_runs (caller, created_at DESC, id DESC)`,
  `CREATE INDEX steward_serve_runs_created ON steward_serve_runs (created_at)`,
  `CREATE TABLE steward_serve_run_events (run_id ${txt} NOT NULL, seq integer NOT NULL, type ${txt} NOT NULL, data_json ${txt} NOT NULL, at ${big} NOT NULL, PRIMARY KEY (run_id, seq))`,
  `CREATE INDEX steward_serve_run_events_at ON steward_serve_run_events (at)`,
];
const LIST = (p: (n: number) => string) => `SELECT id, status, created_at FROM steward_serve_runs WHERE caller = ${p(1)} AND (created_at, id) < (${p(2)}, ${p(3)}) ORDER BY created_at DESC, id DESC LIMIT 50`;
const REPLAY = (p: (n: number) => string) => `SELECT seq, type, data_json FROM steward_serve_run_events WHERE run_id = ${p(1)} AND seq > ${p(2)} ORDER BY seq`;
const time = async (f: () => unknown | Promise<unknown>, n = 50) => { const t: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); await f(); t.push(performance.now() - a); } t.sort((x, y) => x - y); return { p50: +t[n >> 1]!.toFixed(3), p95: +t[Math.floor(n * 0.95)]!.toFixed(3) }; };
const deep = [`key:${(7).toString(16).padStart(16, '0')}`, now - 15 * DAY, 'run_~'] as const; // a page half-way back
const evRun = (j: number) => `run_${String(j).padStart(26, '0')}`;

// SQLite
{
  const dir = mkdtempSync(join(process.cwd(), 'p6-sqlite-')); const file = join(dir, 'serve.db');
  const db = new Database(file); db.pragma('journal_mode = WAL'); db.pragma('synchronous = NORMAL');
  for (const s of DDL('integer', 'text')) db.exec(s);
  const ins = db.prepare(`INSERT INTO steward_serve_runs VALUES (${Array(17).fill('?').join(',')})`);
  const insE = db.prepare('INSERT INTO steward_serve_run_events VALUES (?,?,?,?,?)');
  let t = performance.now();
  db.transaction(() => { for (let i = 0; i < RUNS; i++) ins.run(...runRow(i)); })();
  db.transaction(() => { for (let j = 0; j < EVENT_RUNS; j++) for (let s = 0; s < EV_PER_RUN; s++) insE.run(evRun(j), s, s === 0 ? 'run.start' : 'text.delta', delta, now - (j % 1000)); })();
  const seedMs = performance.now() - t; db.exec('ANALYZE');
  db.pragma('wal_checkpoint(TRUNCATE)');
  const size = statSync(file).size;
  const p = () => '?';
  const list = db.prepare(LIST(p)); const replay = db.prepare(REPLAY(p));
  const sqlite: Record<string, unknown> = { seedMs: Math.round(seedMs), fileMiB: +(size / 1048576).toFixed(1) };
  sqlite.list = await time(() => list.all(...deep)); sqlite.listRows = list.all(...deep).length;
  sqlite.replay = await time(() => replay.all(evRun(1234), 20)); sqlite.replayRows = replay.all(evRun(1234), 20).length;
  sqlite.planList = db.prepare('EXPLAIN QUERY PLAN ' + LIST(p)).all(...deep).map((r: any) => r.detail);
  sqlite.planReplay = db.prepare('EXPLAIN QUERY PLAN ' + REPLAY(p)).all(evRun(1234), 20).map((r: any) => r.detail);
  // bytes per row via dbstat when available
  try { sqlite.bytes = db.prepare(`SELECT name, sum(pgsize) AS bytes FROM dbstat GROUP BY name`).all(); } catch (e) { sqlite.bytes = 'dbstat not compiled in'; }
  t = performance.now(); const del = db.prepare('DELETE FROM steward_serve_runs WHERE created_at < ?').run(now - 23 * DAY); sqlite.purgeRuns = { deleted: del.changes, ms: Math.round(performance.now() - t) };
  t = performance.now(); let dn = 0; for (;;) { const r = db.prepare('DELETE FROM steward_serve_run_events WHERE rowid IN (SELECT rowid FROM steward_serve_run_events WHERE at < ? LIMIT 5000)').run(now - 500); dn += r.changes; if (r.changes === 0) break; } sqlite.purgeEventsBatched = { deleted: dn, ms: Math.round(performance.now() - t) };
  db.close(); rmSync(dir, { recursive: true, force: true });
  out.sqlite = sqlite;
}
// Postgres
{
  const c = new pg.Client({ connectionString: PG }); await c.connect();
  for (const s of DDL('bigint', 'text')) await c.query(s);
  let t = performance.now();
  for (let i = 0; i < RUNS; i += 5000) {
    const rows = Array.from({ length: Math.min(5000, RUNS - i) }, (_, k) => runRow(i + k));
    const cols = Array.from({ length: 17 }, (_, ci) => rows.map((r) => r[ci]));
    await c.query(`INSERT INTO steward_serve_runs SELECT * FROM unnest($1::text[],$2::text[],$3::text[],$4::text[],$5::text[],$6::text[],$7::text[],$8::int[],$9::text[],$10::text[],$11::text[],$12::text[],$13::float8[],$14::int[],$15::bigint[],$16::bigint[],$17::bigint[])`, cols);
  }
  for (let j = 0; j < EVENT_RUNS; j += 250) {
    const r: [string[], number[], string[], string[], number[]] = [[], [], [], [], []];
    for (let jj = j; jj < j + 250; jj++) for (let s = 0; s < EV_PER_RUN; s++) { r[0].push(evRun(jj)); r[1].push(s); r[2].push(s === 0 ? 'run.start' : 'text.delta'); r[3].push(delta); r[4].push(now - (jj % 1000)); }
    await c.query('INSERT INTO steward_serve_run_events SELECT * FROM unnest($1::text[],$2::int[],$3::text[],$4::text[],$5::bigint[])', r);
  }
  const seedMs = performance.now() - t; await c.query('ANALYZE');
  const p = (n: number) => `$${n}`;
  const pgr: Record<string, unknown> = { seedMs: Math.round(seedMs) };
  pgr.sizes = (await c.query(`SELECT relname, pg_total_relation_size(oid) AS total, pg_relation_size(oid) AS heap, (SELECT reltuples::bigint FROM pg_class x WHERE x.oid = c.oid) AS rows FROM pg_class c WHERE relname LIKE 'steward_serve_run%' AND relkind IN ('r','i') ORDER BY relname`)).rows;
  pgr.list = await time(() => c.query(LIST(p), [...deep])); pgr.listRows = (await c.query(LIST(p), [...deep])).rowCount;
  pgr.replay = await time(() => c.query(REPLAY(p), [evRun(1234), 20])); pgr.replayRows = (await c.query(REPLAY(p), [evRun(1234), 20])).rowCount;
  pgr.explainList = (await c.query('EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) ' + LIST(p), [...deep])).rows.map((r) => r['QUERY PLAN']);
  pgr.explainReplay = (await c.query('EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) ' + REPLAY(p), [evRun(1234), 20])).rows.map((r) => r['QUERY PLAN']);
  t = performance.now(); const d1 = await c.query('DELETE FROM steward_serve_runs WHERE created_at < $1', [now - 23 * DAY]); pgr.purgeRuns = { deleted: d1.rowCount, ms: Math.round(performance.now() - t) };
  t = performance.now(); let dn = 0; for (;;) { const r = await c.query('DELETE FROM steward_serve_run_events WHERE ctid IN (SELECT ctid FROM steward_serve_run_events WHERE at < $1 LIMIT 5000)', [now - 500]); dn += r.rowCount ?? 0; if (!r.rowCount) break; } pgr.purgeEventsBatched = { deleted: dn, ms: Math.round(performance.now() - t) };
  await c.end();
  out.postgres = pgr;
}
console.log(JSON.stringify(out, null, 1));
