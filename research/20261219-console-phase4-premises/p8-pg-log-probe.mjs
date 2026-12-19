// Phase-4 r3 probe P8: what PostgreSQL 17's own server log quotes when an ingest statement fails, with the default
// logging settings and with the settings planned for the Compose Postgres (review H1: "PG log quotes content").
// Run: node p8-pg-log-probe.mjs <repo> <pg url as superuser> <path of that cluster's log file>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const [repo, url, logFile] = process.argv.slice(2);
const require = createRequire(`${repo}/console/server/package.json`);
const pg = require('pg');
const c = new pg.Client({ connectionString: url });
await c.connect();
await c.query(`CREATE TABLE IF NOT EXISTS p8 (k text PRIMARY KEY, t text, j jsonb, n integer CHECK (n < 10))`);
const settingsPlanned = { log_error_verbosity: 'terse', log_min_error_statement: 'panic', log_parameter_max_length_on_error: '0', log_parameter_max_length: '0', log_statement: 'none', log_min_duration_statement: '-1' };
const show = async () => Object.fromEntries(await Promise.all(Object.keys(settingsPlanned).map(async (k) => [k, (await c.query(`SHOW ${k}`)).rows[0][k]])));
async function round(tag) {
  const m = (s) => `MARK${tag}${s}`;
  const cases = {
    'NUL in a text parameter (22021)': () => c.query('INSERT INTO p8 (k, t) VALUES ($1, $2)', [m('a'), `${m('nul')}\u0000x`]),
    'NUL escape in a jsonb parameter (22P05)': () => c.query('INSERT INTO p8 (k, j) VALUES ($1, $2::jsonb)', [m('b'), JSON.stringify({ text: `${m('jnul')}\u0000x` })]),
    'lone surrogate in a jsonb parameter (22P02)': () => c.query('INSERT INTO p8 (k, j) VALUES ($1, $2::jsonb)', [m('c'), `{"text":"${m('jsur')} \\ud800 x"}`]),
    'CHECK violation on a row holding content (23514)': () => c.query('INSERT INTO p8 (k, t, n) VALUES ($1, $2, 99)', [m('d'), m('check')]),
    'unique violation, the key holds content (23505)': async () => { await c.query('INSERT INTO p8 (k) VALUES ($1) ON CONFLICT DO NOTHING', [m('uniq')]); await c.query('INSERT INTO p8 (k) VALUES ($1)', [m('uniq')]); },
    'content inlined in SQL text (not how the Console writes; control)': () => c.query(`SELECT 1/0 AS "${m('inline')}"`),
  };
  const codes = {};
  for (const [name, f] of Object.entries(cases)) { try { await f(); codes[name] = 'no error'; } catch (e) { codes[name] = `${e.code}${e.where ? ' where:' + JSON.stringify(e.where.slice(0, 50)) : ''}${e.detail ? ' detail:' + JSON.stringify(e.detail.slice(0, 50)) : ''}`; } }
  return codes;
}
const out = [];
out.push(`server: ${(await c.query('SHOW server_version')).rows[0].server_version}`);
out.push(`defaults: ${JSON.stringify(await show())}`);
const d = await round('DEF');
await new Promise((r) => setTimeout(r, 300));
for (const [k, v] of Object.entries(settingsPlanned)) await c.query(`SET ${k} = '${v}'`); // session-level for the probe; Compose sets them server-wide (-c)
out.push(`planned: ${JSON.stringify(await show())}`);
const h = await round('HARD');
await new Promise((r) => setTimeout(r, 500));
const lines = readFileSync(logFile, 'utf8').split('\n');
for (const [name] of Object.entries(d)) out.push(`case ${name}: client error ${d[name]}`);
const hit = (tag) => lines.filter((l) => l.includes(`MARK${tag}`));
const def = hit('DEF'); const hard = hit('HARD');
out.push(`log lines quoting a planted value, default settings: ${def.length}`);
for (const l of def) out.push(`  DEF  ${l.replace(/^.*?(LOG|ERROR|DETAIL|CONTEXT|STATEMENT):/, '$1:').slice(0, 140)}`);
out.push(`log lines quoting a planted value, planned settings: ${hard.length}`);
for (const l of hard) out.push(`  HARD ${l.replace(/^.*?(LOG|ERROR|DETAIL|CONTEXT|STATEMENT):/, '$1:').slice(0, 140)}`);
const hardErrors = lines.filter((l) => /ERROR:/.test(l)).slice(-6);
out.push('last ERROR lines (planned settings keep the error itself, without data):');
for (const l of hardErrors) out.push(`  ${l.replace(/^.*?ERROR:/, 'ERROR:').slice(0, 140)}`);
await c.end();
console.log(out.join('\n'));
