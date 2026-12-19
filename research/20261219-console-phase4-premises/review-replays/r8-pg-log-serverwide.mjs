// Review replay R8 (diff check of plan r3, D18): PostgreSQL 17 started SERVER-WIDE with exactly the four flags the plan
// adds to the Compose `command` (p8 set them per session as a superuser). Same failing statements as p8, plus three
// type-conversion errors whose PRIMARY message quotes the input (terse verbosity keeps primary messages), run as a
// NON-superuser role like the Console's (which cannot SET these SUSET parameters back).
// Run: node r8-pg-log-serverwide.mjs <repo> <pg url as superuser> <path of that cluster's log file>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const [repo, url, logFile] = process.argv.slice(2);
const require = createRequire(`${repo}/console/server/package.json`);
const pg = require('pg');
const su = new pg.Client({ connectionString: url });
await su.connect();
await su.query(`DROP TABLE IF EXISTS r8; DROP ROLE IF EXISTS r8_app`);
await su.query(`CREATE ROLE r8_app LOGIN; CREATE TABLE r8 (k text PRIMARY KEY, t text, j jsonb, n integer CHECK (n < 10)); GRANT ALL ON r8 TO r8_app`);
const names = ['log_error_verbosity', 'log_min_error_statement', 'log_parameter_max_length', 'log_parameter_max_length_on_error'];
const show = async (c) => Object.fromEntries(await Promise.all(names.map(async (k) => [k, (await c.query(`SHOW ${k}`)).rows[0][k]])));
const app = new pg.Client({ connectionString: url.replace('postgres@', 'r8_app@') });
await app.connect();
const out = [`server-wide settings seen by the app role: ${JSON.stringify(await show(app))}`];
try { await app.query(`SET log_error_verbosity = 'verbose'`); out.push('app role can SET log_error_verbosity back: YES'); } catch (e) { out.push(`app role can SET log_error_verbosity back: no (${e.code})`); }
const m = (s) => `MARKSRV${s}`;
const cases = {
  'NUL in a text parameter (22021)': () => app.query('INSERT INTO r8 (k, t) VALUES ($1, $2)', [m('a'), `${m('nul')}\u0000x`]),
  'NUL escape in jsonb (22P05)': () => app.query('INSERT INTO r8 (k, j) VALUES ($1, $2::jsonb)', [m('b'), JSON.stringify({ text: `${m('jnul')}\u0000x` })]),
  'lone surrogate in jsonb (22P02)': () => app.query('INSERT INTO r8 (k, j) VALUES ($1, $2::jsonb)', [m('c'), `{"text":"${m('jsur')} \\ud800 x"}`]),
  'CHECK violation (23514)': () => app.query('INSERT INTO r8 (k, t, n) VALUES ($1, $2, 99)', [m('d'), m('check')]),
  'unique violation (23505)': async () => { await app.query('INSERT INTO r8 (k) VALUES ($1) ON CONFLICT DO NOTHING', [m('uniq')]); await app.query('INSERT INTO r8 (k) VALUES ($1)', [m('uniq')]); },
  'text cast to integer (22P02, primary message quotes input)': () => app.query('SELECT $1::int', [m('int')]),
  'text cast to uuid (22P02)': () => app.query('SELECT $1::uuid', [m('uuid')]),
  'text cast to timestamptz (22007)': () => app.query('SELECT $1::timestamptz', [m('ts')]),
};
for (const [name, f] of Object.entries(cases)) { try { await f(); out.push(`case ${name}: no error`); } catch (e) { out.push(`case ${name}: client error ${e.code}: ${e.message.slice(0, 80)}`); } }
await new Promise((r) => setTimeout(r, 500));
const lines = readFileSync(logFile, 'utf8').split('\n').filter((l) => l.includes('MARKSRV'));
out.push(`log lines quoting a planted value with the Compose flags server-wide: ${lines.length}`);
for (const l of lines) out.push(`  ${l.replace(/^.*?(LOG|ERROR|DETAIL|CONTEXT|STATEMENT):/, '$1:').slice(0, 120)}`);
await app.end();
await su.query(`DROP TABLE r8; DROP ROLE r8_app`);
await su.end();
console.log(out.join('\n'));
