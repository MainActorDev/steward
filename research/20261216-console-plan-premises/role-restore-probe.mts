// Probe (r2, review R4/R8/R16): the backup job and the restore check run as a NON-superuser role that
// only has CREATEDB and owns the Console database. Checks:
//   - the role is rolsuper = f, rolcreatedb = t, and COPY ... TO PROGRAM is refused (42501)
//   - counts taken in a REPEATABLE READ READ ONLY transaction + pg_export_snapshot + pg_dump --snapshot
//     equal the restored counts while a writer keeps inserting
//   - CREATE DATABASE steward_restore_check_<stamp>, pg_restore --no-owner, DROP DATABASE all work as the role
//   - a stale steward_restore_check_% database left by a crash is found and dropped by the role
// Mutations: no-createdb (role without CREATEDB) | read-committed (counting transaction left at READ COMMITTED)
// Run from the steward worktree root: node --import tsx <this file> <pgport> <pg_bin_dir> [mutation]
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const require = createRequire(process.cwd() + '/package.json');
const pg = require('pg');
const [PORT, BIN, MUT = 'none'] = [Number(process.argv[2]), process.argv[3]!, process.argv[4]];
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`); };
const ROLE = 'steward_console', PW = 'p@ss&word:/x';
const su = (database: string) => ({ host: '127.0.0.1', port: PORT, user: 'postgres', password: process.env.PROBE_SU_PASSWORD, database }); // scram over TCP
const as = (database: string) => ({ host: '127.0.0.1', port: PORT, user: ROLE, password: PW, database });
const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(PORT), PGUSER: ROLE, PGPASSWORD: PW };

// setup as the superuser (what the Compose init script does once)
const admin = new pg.Client(su('postgres')); await admin.connect();
for (const r of (await admin.query(`SELECT datname FROM pg_database WHERE datname = 'steward' OR datname LIKE 'steward_restore_check_%'`)).rows) await admin.query(`DROP DATABASE "${r.datname}"`);
await admin.query(`DROP ROLE IF EXISTS ${ROLE}`);
await admin.query(`CREATE ROLE ${ROLE} LOGIN ${MUT === 'no-createdb' ? 'NOCREATEDB' : 'CREATEDB'} NOSUPERUSER PASSWORD '${PW.replace(/'/g, "''")}'`);
await admin.query(`CREATE DATABASE steward OWNER ${ROLE}`);

const live = new pg.Client(as('steward')); await live.connect();
const who = (await live.query(`SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user`)).rows[0];
check('Console role is not a superuser and has CREATEDB', who.rolsuper === false && who.rolcreatedb === true, JSON.stringify(who));
const prog = await live.query(`COPY (SELECT 1) TO PROGRAM 'true'`).then(() => 'allowed', (e: any) => e.code);
check('COPY ... TO PROGRAM refused for the Console role', prog === '42501', `result ${prog}`);
await live.query(`CREATE TABLE spans(project_id text, span_id text, id uuid DEFAULT gen_random_uuid(), PRIMARY KEY (project_id, span_id));
  CREATE TABLE usage(project_id text, span_id text, PRIMARY KEY (project_id, span_id));
  INSERT INTO spans(project_id, span_id) SELECT 'p', md5(g::text) FROM generate_series(1, 200000) g;
  INSERT INTO usage SELECT 'p', md5(g::text) FROM generate_series(1, 50000) g;`);

// a stale scratch database from a crashed restore check, created by the role itself
await admin.query(`CREATE DATABASE steward_restore_check_20261201030000 OWNER ${ROLE}`).catch(() => {});

const writer = new pg.Client(as('steward')); await writer.connect();
let writing = true; let written = 0;
const loop = (async () => { while (writing) { await writer.query(`INSERT INTO spans(project_id, span_id) SELECT 'p', md5(random()::text || clock_timestamp()::text) FROM generate_series(1, 200)`); written += 200; } })();
const snap = new pg.Client(as('steward')); await snap.connect();
await snap.query(MUT === 'read-committed' ? 'BEGIN READ ONLY' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
const snapshotId = (await snap.query('SELECT pg_export_snapshot() AS s')).rows[0].s;
await new Promise((r) => setTimeout(r, 200));
const countIn = async (c: any) => ({ spans: (await c.query('SELECT count(*)::int AS n FROM spans')).rows[0].n, usage: (await c.query('SELECT count(*)::int AS n FROM usage')).rows[0].n });
const recorded = await countIn(snap);
await run(`${BIN}/pg_dump`, ['--format=custom', '--no-owner', `--snapshot=${snapshotId}`, '--file=/tmp/steward-role-probe.dump'], { env: { ...env, PGDATABASE: 'steward' } });
await snap.query('COMMIT');
writing = false; await loop;

// restore check as the role: prune stale scratch DBs, create, restore, compare, drop
const ctl = new pg.Client(as('postgres')); await ctl.connect();
const stale = (await ctl.query(`SELECT datname FROM pg_database WHERE datname LIKE 'steward\\_restore\\_check\\_%'`)).rows.map((r: any) => r.datname);
for (const d of stale) await ctl.query(`DROP DATABASE "${d}"`);
const left = (await ctl.query(`SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE 'steward\\_restore\\_check\\_%'`)).rows[0].n;
check('stale restore-check database dropped by the role', stale.length === 1 && left === 0, `found ${stale.join(',') || 'none'}; left ${left}`);
const scratch = 'steward_restore_check_20261217030000'; // digits only: an unquoted name is folded to lower case (r2 run 1 failed on a 'T...Z' stamp)
const created = await ctl.query(`CREATE DATABASE ${scratch}`).then(() => 'ok', (e: any) => `${e.code} ${e.message}`);
let restored: any = null;
if (created === 'ok') {
  await run(`${BIN}/pg_restore`, ['--no-owner', '--exit-on-error', `--dbname=${scratch}`, '/tmp/steward-role-probe.dump'], { env });
  const rc = new pg.Client(as(scratch)); await rc.connect(); restored = await countIn(rc); await rc.end();
  await ctl.query(`DROP DATABASE ${scratch}`);
}
check('restore check runs as the role (CREATE DATABASE, pg_restore, DROP)', created === 'ok', created);
check('counts recorded in the REPEATABLE READ snapshot == restored counts', restored !== null && JSON.stringify(recorded) === JSON.stringify(restored), `written meanwhile ${written}; recorded ${JSON.stringify(recorded)} restored ${JSON.stringify(restored)}`);

await Promise.all([live.end(), writer.end(), snap.end(), ctl.end()]);
for (const r of (await admin.query(`SELECT datname FROM pg_database WHERE datname = 'steward' OR datname LIKE 'steward_restore_check_%'`)).rows) await admin.query(`DROP DATABASE "${r.datname}"`);
await admin.query(`DROP ROLE ${ROLE}`); await admin.end();
const failed = results.filter((r) => !r.ok).length;
console.log(`mutation = ${MUT}`);
console.log(`RESULT ${failed === 0 ? 'GREEN' : 'RED'} (${results.length - failed}/${results.length} pass)`);
process.exitCode = failed === 0 ? 0 : 1;
