// p10 (r4; diff-check finding W1): per-webhook event selection made real. Extends the reviewer's r4 probe
// (`review-replays/r4-events-budget/probe.mts`). Real migrations 0001–0006 on a fresh p6_ database, plus the r4 column:
//   events text[] NOT NULL DEFAULT '{budget}' CHECK (cardinality(events) >= 1 AND events <@ '{budget,approval}')
// Then, for webhooks with events {budget}, {approval}, {budget,approval}:
//   released  = the UNCHANGED phase-5 alert writer (`evaluateAlerts`, budget/alerts.ts) — the break "ignores events";
//   r4        = a copy of budget/alerts.ts with the one planned edit: the webhook join gains `AND 'budget' = ANY(w.events)`.
// Also: the r4 CHECK refuses '{}' and '{other}' (23514), and the column default gives an existing webhook '{budget}'.
// The repo is not edited: the copy lives in a temporary directory.
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(repo + 'console/server/package.json');
const { Pool, Client } = require('pg');
const released = await import(pathToFileURL(repo + 'console/server/src/budget/alerts.ts').href);
// the r4 writer: a copy with the single planned edit
const dir = mkdtempSync(join(tmpdir(), 'p10-alerts-'));
copyFileSync(repo + 'console/server/src/budget/spend.ts', join(dir, 'spend.ts'));
const src = readFileSync(repo + 'console/server/src/budget/alerts.ts', 'utf8');
const ANCHOR = 'JOIN project_webhooks w ON w.project_id = a.project_id AND w.enabled';
if (src.split(ANCHOR).length !== 2) throw new Error('alert writer anchor not found exactly once');
writeFileSync(join(dir, 'alerts.ts'), src.replace(ANCHOR, `${ANCHOR} AND 'budget' = ANY(w.events)`));
const r4 = await import(pathToFileURL(join(dir, 'alerts.ts')).href);

const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres'; const DB = `p6_events_${Date.now().toString(36)}`;
const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const pool = new Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 4 });
const mig = repo + 'console/server/migrations/';
for (const f of readdirSync(mig).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) await pool.query(readFileSync(mig + f, 'utf8'));
// an existing (0.3.0) webhook, created BEFORE the column exists
await pool.query(`INSERT INTO projects (id, name) VALUES ('old', 'old')`);
await pool.query(`INSERT INTO project_webhooks (project_id, url_box, url_host, secret_box, key_id) VALUES ('old', 'box', 'hooks.example', 'box', 'k1')`);
// the r4 column, verbatim from plan §7
await pool.query(`ALTER TABLE project_webhooks ADD COLUMN events text[] NOT NULL DEFAULT '{budget}' CHECK (cardinality(events) >= 1 AND events <@ '{budget,approval}')`);
const out: Record<string, unknown> = { database: DB, existingWebhookAfterMigration: (await pool.query(`SELECT events FROM project_webhooks WHERE project_id = 'old'`)).rows[0].events };
const check: Record<string, string> = {};
for (const ev of ['{}', '{other}', '{budget,other}']) {
  await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1) ON CONFLICT DO NOTHING`, ['chk']);
  try { await pool.query(`INSERT INTO project_webhooks (project_id, url_box, url_host, secret_box, key_id, events) VALUES ('chk', 'box', 'h', 'box', 'k1', $1::text[])`, [ev]); check[ev] = 'accepted'; await pool.query(`DELETE FROM project_webhooks WHERE project_id = 'chk'`); }
  catch (e: any) { check[ev] = `refused ${e.code}`; }
}
out.checkOnEvents = check;
const spend = { period: '2026-12-01', periodStart: new Date('2026-12-01'), periodEnd: new Date('2027-01-01'), spentText: '12.00', softText: '10.00', hardText: null };
for (const [writer, fn] of [['released', released.evaluateAlerts], ['r4', r4.evaluateAlerts]] as const) {
  const rows: Record<string, unknown> = {};
  for (const ev of ['{budget}', '{approval}', '{budget,approval}']) {
    const pid = `${writer}_${ev.replace(/[{},]/g, '') || 'none'}`;
    await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [pid]);
    await pool.query(`INSERT INTO project_webhooks (project_id, url_box, url_host, secret_box, key_id, events) VALUES ($1, 'box', 'hooks.example', 'box', 'k1', $2::text[])`, [pid, ev]);
    const created = await fn(pool, pid, spend, new Date('2026-12-22T10:00:00Z'));
    const d = (await pool.query(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE project_id = $1`, [pid])).rows[0].n;
    rows[`events=${ev}`] = { alertsCreated: created.length, budgetDeliveriesQueued: d };
  }
  out[`writer_${writer}`] = rows;
}
console.log(JSON.stringify(out, null, 1)); await pool.end();
