// p16 — review W16: can `migrate --down-to` see a running Console? Released 0.5.0 as a real server (jobs off) on the
// p11 database (back at 0008 after p11's down step). The detector runs as the command would (application_name
// 'steward-console migrate', its own pid excluded) and as a second, unrelated non-superuser role (p8_other).
// Then a stand-in for r4's 0.6.0 presence client (application_name 'steward-console presence' holding
// pg_advisory_lock_shared(PRESENCE_KEY) for the process lifetime). Node 24.24.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const SERVER = join(REPO, 'console/server');
const pg = createRequire(join(SERVER, 'package.json'))('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}; database ${process.env.DB}`);
const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
await admin.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p8_other') THEN CREATE ROLE p8_other LOGIN; END IF; END $$`);
const url = (role) => { const u = new URL(process.env.STEWARD_TEST_PG); u.username = role; u.pathname = '/' + process.env.DB; return u.toString(); };
const PORT = 7000 + Math.floor(Math.random() * 900);
const env = { HOME: process.env.HOME, PATH: process.env.PATH, DATABASE_URL: url('p8_owner'), STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_PORT: String(PORT), STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_SKIP_PRE_MIGRATION_DUMP: '1' };
const ch = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: SERVER, env, stdio: 'ignore' });
let up = false; for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${PORT}/readyz`)).ok; } catch {} if (!up) await new Promise((r) => setTimeout(r, 200)); }
out(`released 0.5.0 ready: ${up}`);
const PRESENCE_KEY = 0x5354_5052; // 'STPR' (r4 proposal; distinct from the released migration/jobs keys)
const detector = async (role) => {
  const c = new pg.Client({ connectionString: url(role), application_name: 'steward-console migrate' }); await c.connect();
  const rows = (await c.query(`SELECT pid, application_name AS app, client_addr::text AS addr, usename FROM pg_stat_activity WHERE datname = current_database() AND application_name LIKE 'steward-console%' AND application_name <> 'steward-console migrate' AND pid <> pg_backend_pid() ORDER BY pid`)).rows;
  const free = (await c.query('SELECT pg_try_advisory_lock($1) AS ok', [PRESENCE_KEY])).rows[0].ok;
  if (free) await c.query('SELECT pg_advisory_unlock($1)', [PRESENCE_KEY]);
  await c.end();
  return `${rows.length} session(s) ${JSON.stringify(rows.map((r) => `${r.app}@${r.addr ?? 'local'}(${r.usename})`))}; exclusive presence lock free: ${free}`;
};
const hit = async () => { for (const p of ['/api/projects', '/api/projects/evals-demo', '/api/audit']) await fetch(`http://127.0.0.1:${PORT}${p}`); };
await hit();
out(`\n1. right after requests: as p8_owner → ${await detector('p8_owner')}`);
out(`                         as p8_other → ${await detector('p8_other')}`);
await new Promise((r) => setTimeout(r, 12_000));
out(`2. after 12 s idle (pg Pool idleTimeoutMillis default 10 s): as p8_owner → ${await detector('p8_owner')}`);
const presence = new pg.Client({ connectionString: url('p8_owner'), application_name: 'steward-console presence' }); await presence.connect();
await presence.query('SELECT pg_advisory_lock_shared($1)', [PRESENCE_KEY]);
out(`3. with a 0.6.0-style presence client: as p8_owner → ${await detector('p8_owner')}`);
out(`                                       as p8_other → ${await detector('p8_other')}`);
ch.kill('SIGTERM'); await new Promise((r) => ch.on('exit', r));
await presence.end();
out(`4. server stopped, presence client closed: ${await detector('p8_owner')}`);
await admin.end();
