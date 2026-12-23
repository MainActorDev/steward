// r4 (review, r3 diff check): with the r3 0007 column `project_webhooks.events text[] DEFAULT '{budget}'` (OQ2 = c),
// does the UNCHANGED phase-5 alert writer (`evaluateAlerts`, budget/alerts.ts) still queue a budget-alert delivery for a
// webhook whose admin unticked "Budget alerts" (events = '{approval}')? Real migrations 0001–0006 on a fresh rv6_ database.
// Run from the repo root: timeout 90 <node>/node --import tsx research/20261222-console-phase6-premises/review-replays/r4-events-budget/probe.mts
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const require = createRequire(repo + 'console/server/package.json');
const { Pool, Client } = require('pg');
const { evaluateAlerts } = await import(repo + 'console/server/src/budget/alerts.ts');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres'; const DB = `rv6_events_${Date.now().toString(36)}`;
const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const pool = new Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 4 });
const mig = repo + 'console/server/migrations/';
for (const f of readdirSync(mig).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) await pool.query(readFileSync(mig + f, 'utf8'));
// the plan's r3 column, verbatim from §7
await pool.query(`ALTER TABLE project_webhooks ADD COLUMN events text[] NOT NULL DEFAULT '{budget}' CHECK (events <@ '{budget,approval}')`);
const out: Record<string, unknown> = { database: DB };
for (const [id, events] of [['pb', '{budget}'], ['pa', '{approval}'], ['pn', '{}']] as const) {
  await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [id]);
  await pool.query(`INSERT INTO project_webhooks (project_id, url_box, url_host, secret_box, key_id, events) VALUES ($1, 'box', 'hooks.example', 'box', 'k1', $2::text[])`, [id, events]);
  const spend = { period: '2026-12-01', periodStart: new Date('2026-12-01'), periodEnd: new Date('2027-01-01'), spentText: '12.00', softText: '10.00', hardText: null };
  const created = await evaluateAlerts(pool, id, spend, new Date('2026-12-22T10:00:00Z'));
  const d = (await pool.query(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE project_id = $1`, [id])).rows[0].n;
  out[`events=${events}`] = { alertsCreated: created.length, budgetDeliveriesQueued: d };
}
const emptyOk = (await pool.query(`SELECT count(*)::int AS n FROM project_webhooks WHERE events = '{}'`)).rows[0].n;
out.checkAcceptsEmptyEvents = emptyOk === 1;
console.log(JSON.stringify(out, null, 1)); await pool.end();
