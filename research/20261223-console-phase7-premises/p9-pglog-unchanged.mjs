// p9: what the PostgreSQL log receives when an agent_versions write fails (review V2), and the "unchanged" race (V8).
//  (a) r2 draft (CHECKs on config_bytes and note): the p1 oversize case, a long note and a NULL label → grep the PG log
//      for a planted marker (expect "Failing row contains" lines quoting it: the leak V2 found)
//  (b) r3 draft (no CHECK on content columns): the same oversize/long-note inserts are not refused by SQL (the route
//      refuses them before SQL); then every error the r3 route CAN still reach from SQL: PK 23505, FK 23503, the trigger
//      P0001 on UPDATE — grep the PG log for the marker (expect 0 lines)
//  (c) the settings that decide whether the PG log quotes bind parameters or the DETAIL, and whether the Console's
//      non-superuser role can change them for its session
//  (d) V8: 20 concurrent creates of the SAME config: the unchanged check after the counter lock (r3) vs before it (break)
// Env: STEWARD_REPO, PG_URL, PGLOG (the cluster's log file), DRAFT_R2, DRAFT_R3. Usage: node p9-pglog-unchanged.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const repo = process.env.STEWARD_REPO;
const require = createRequire(join(repo, 'console/server/package.json'));
const pg = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres';
const tag = `${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const MARK = `P7LEAK${Date.now().toString(36)}`;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const logSince = (off) => readFileSync(process.env.PGLOG, 'utf8').slice(off);
async function freshDb(name, draft) {
  const role = `p7_role_${name}`;
  const su = new pg.Client({ connectionString: BASE }); await su.connect();
  await su.query(`CREATE ROLE ${role} LOGIN CREATEDB NOSUPERUSER PASSWORD 'p7'`);
  await su.query(`CREATE DATABASE p7_${name} OWNER ${role}`); await su.end();
  const url = new URL(BASE); url.username = role; url.password = 'p7'; url.pathname = `/p7_${name}`;
  const c = new pg.Client({ connectionString: url.toString() }); await c.connect();
  const migDir = join(repo, 'console/server/migrations');
  for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) await c.query(readFileSync(join(migDir, f), 'utf8'));
  await c.query(readFileSync(draft, 'utf8'));
  await c.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
  await c.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pa', 'bot', 2)`);
  const cfg = JSON.stringify({ systemPrompt: 'base', model: 'm', tools: [], params: {} });
  await c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pa','bot',1,$1,$2,$3,'seed')`, [cfg, sha(cfg), Buffer.byteLength(cfg)]);
  return { c, url: url.toString(), db: `p7_${name}`, role };
}
const ins = (c, v, cfg, note, label = 'admin') => c.query(
  `INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, note, created_by_label) VALUES ('pa','bot',$1,$2,$3,$4,$5,$6)`,
  [v, cfg, sha(cfg), Buffer.byteLength(cfg), note, label]);
const tryIt = async (label, fn) => { try { await fn(); return `${label}: accepted by SQL`; } catch (e) { return `${label}: ${e.code}`; } };
const bigCfg = JSON.stringify({ systemPrompt: `${MARK} ` + 'x'.repeat(70000), model: 'm', tools: [], params: {} });
const longNote = `${MARK} ` + 'n'.repeat(600);

// (a) r2 draft
let off = statSync(process.env.PGLOG).size;
const A = await freshDb(`chk2_${tag}`, process.env.DRAFT_R2);
console.log(`database ${A.db}, role ${A.role} (non-superuser owner), marker ${MARK.slice(0, 6)}…`);
const ra = [await tryIt('a1 oversize config (p1 1c case)', () => ins(A.c, 2, bigCfg, null)),
  await tryIt('a2 note of 600 chars', () => ins(A.c, 2, JSON.stringify({ systemPrompt: `${MARK} short`, model: 'm', tools: [], params: {} }), longNote)),
  await tryIt('a3 NULL created_by_label', () => ins(A.c, 2, JSON.stringify({ systemPrompt: `${MARK} short`, model: 'm', tools: [], params: {} }), null, null))];
await new Promise((r) => setTimeout(r, 500));
let log = logSince(off).split('\n');
console.log(ra.join('\n'));
const leaky = (l) => l.includes(MARK.slice(0, 5));
console.log(`a PG log lines quoting the marker (even cut): ${log.filter(leaky).length}; kinds: ${JSON.stringify([...new Set(log.filter(leaky).map((l) => l.replace(/^.*? (DETAIL|STATEMENT|ERROR|CONTEXT):.*/, '$1')))])}`);
for (const l of log.filter(leaky)) console.log(`a sample: ${l.replace(/^.*? DETAIL:\s*/, 'DETAIL: ').slice(0, 170)}…`);

// (b) r3 draft
off = statSync(process.env.PGLOG).size;
const B = await freshDb(`chk3_${tag}`, process.env.DRAFT_R3);
console.log(`database ${B.db}, role ${B.role}`);
const big3 = JSON.stringify({ systemPrompt: `${MARK} ` + 'y'.repeat(70000), model: 'm', tools: [], params: {} });
const rb = [await tryIt('b1 oversize config (the route refuses it before SQL in r3)', () => ins(B.c, 2, big3, null)),
  await tryIt('b2 note of 600 chars (route refuses before SQL)', () => ins(B.c, 3, JSON.stringify({ systemPrompt: `${MARK} s3`, model: 'm', tools: [], params: {} }), longNote)),
  await tryIt('b3 duplicate version (PK)', () => ins(B.c, 2, JSON.stringify({ systemPrompt: `${MARK} dup`, model: 'm', tools: [], params: {} }), `${MARK} note`)),
  await tryIt('b4 unknown agent (FK)', () => B.c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, note, created_by_label) VALUES ('pa','ghost',1,$1,$2,5,$3,'x')`, [JSON.stringify({ systemPrompt: MARK }), sha('x'), `${MARK} n`])),
  await tryIt('b5 UPDATE (trigger)', () => B.c.query(`UPDATE agent_versions SET note = $1 WHERE project_id='pa' AND agent_id='bot' AND version = 2`, [`${MARK} upd`]))];
await new Promise((r) => setTimeout(r, 500));
log = logSince(off).split('\n');
console.log(rb.join('\n'));
const errs = log.filter((l) => / (ERROR|DETAIL|STATEMENT|CONTEXT):/.test(l)).map((l) => l.replace(/^.*? (ERROR|DETAIL|STATEMENT|CONTEXT):\s*/, '$1: ').slice(0, 150));
console.log(`b PG log lines quoting the marker (even cut): ${log.filter(leaky).length}`);
console.log(`b PG log error lines (first 150 chars each):\n  ${errs.join('\n  ')}`);

// (c) settings
const s = await B.c.query(`SELECT name, setting, context FROM pg_settings WHERE name IN ('log_parameter_max_length_on_error','log_parameter_max_length','log_error_verbosity','log_min_error_statement') ORDER BY name`);
console.log('c settings: ' + s.rows.map((r) => `${r.name}=${r.setting} (${r.context})`).join(', '));
for (const q of [`SET log_error_verbosity = terse`, `SET log_parameter_max_length_on_error = 64`, `SET log_min_error_statement = panic`]) {
  try { await B.c.query(q); console.log(`c role may run "${q}": yes`); await B.c.query('RESET ALL'); } catch (e) { console.log(`c role may run "${q}": no (${e.code})`); }
}
// c2: if an operator turns on bind-parameter logging on errors, a failing parameterised write quotes its values;
// a SET LOCAL ... = 0 in the write transaction (r3 §13 item 7) turns it off again for that transaction
for (const [label, local] of [['c2 operator sets log_parameter_max_length_on_error=64, no SET LOCAL', false], ['c3 same, write transaction runs SET LOCAL log_parameter_max_length_on_error = 0', true]]) {
  off = statSync(process.env.PGLOG).size;
  await B.c.query(`SET log_parameter_max_length_on_error = 64`);
  await B.c.query('BEGIN');
  if (local) await B.c.query(`SET LOCAL log_parameter_max_length_on_error = 0`);
  try { await ins(B.c, 2, JSON.stringify({ systemPrompt: `${MARK} param`, model: 'm', tools: [], params: {} }), `${MARK} p`); } catch (e) { void e; }
  await B.c.query('ROLLBACK'); await B.c.query('RESET ALL');
  await new Promise((r) => setTimeout(r, 400));
  const l2 = logSince(off).split('\n');
  console.log(`${label}: marker lines ${l2.filter(leaky).length}${l2.filter(leaky).length ? ' — ' + l2.find(leaky).replace(/^.*? (CONTEXT|DETAIL):\s*/, '$1: ').slice(0, 120) + '…' : ''}`);
}
await B.c.query(`UPDATE agents SET next_version = (SELECT max(version) + 1 FROM agent_versions WHERE project_id='pa' AND agent_id='bot') WHERE project_id='pa' AND agent_id='bot'`);

// (d) V8 unchanged race
const pool = new pg.Pool({ connectionString: B.url, max: 22 });
const same = JSON.stringify({ systemPrompt: 'same text', model: 'm', tools: [], params: {} });
async function create(checkAfterLock) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const newest = async () => (await c.query(`SELECT config_sha256 FROM agent_versions WHERE project_id='pa' AND agent_id='bot' ORDER BY version DESC LIMIT 1`)).rows[0]?.config_sha256;
    if (!checkAfterLock && (await newest()) === sha(same)) { await c.query('ROLLBACK'); return 'unchanged'; }
    const { rows: [r] } = await c.query(`UPDATE agents SET next_version = next_version + 1 WHERE project_id='pa' AND agent_id='bot' RETURNING next_version - 1 AS v`);
    if (checkAfterLock && (await newest()) === sha(same)) { await c.query('ROLLBACK'); return 'unchanged'; }
    await c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pa','bot',$1,$2,$3,$4,'x')`, [r.v, same, sha(same), Buffer.byteLength(same)]);
    await c.query('COMMIT'); return 'created';
  } catch (e) { await c.query('ROLLBACK'); return `error ${e.code}`; } finally { c.release(); }
}
for (const [label, after] of [['d1 r3: unchanged check after the counter lock', true], ['d2 break: check before the lock', false]]) {
  for (let round = 1; round <= 3; round++) {
    // a different config on top first, so the first identical create is allowed
    const other = JSON.stringify({ systemPrompt: `other ${label} ${round}`, model: 'm', tools: [], params: {} });
    const { rows: [r] } = await B.c.query(`UPDATE agents SET next_version = next_version + 1 WHERE project_id='pa' AND agent_id='bot' RETURNING next_version - 1 AS v`);
    await B.c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pa','bot',$1,$2,$3,$4,'x')`, [r.v, other, sha(other), Buffer.byteLength(other)]);
    const res = await Promise.all(Array.from({ length: 20 }, () => create(after)));
    const t = {}; for (const x of res) t[x] = (t[x] ?? 0) + 1;
    console.log(`${label}, round ${round}: ${JSON.stringify(t)}`);
  }
}
await pool.end(); await A.c.end(); await B.c.end();
