// p9 (r3; review V4 b, V2): on the REAL schema (migrations 0001–0006 applied in order to a fresh rv6_ database) plus a
// draft `approvals` table (plan §7), with 400,000 spans and 8,000 decided approvals:
//  a. the cost of showing "approved, too late: not run" by JOINING the tool span on every history page, vs reading an
//     `outcome` column written by a one-row report call (`DELETE /v1/approvals/:id?reason=too_late`, modelled as its UPDATE);
//  b. what the join loses: a project keeping spans 7 days (`retention_spans_days`) loses the label on older history;
//  c. V2's retention rule: args kept for min(30, the project's content retention) days, or 30 when content is off.
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const require = createRequire(repo + 'console/server/package.json');
const { Pool, Client } = require('pg');
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres'; const DB = `rv6_join_${Date.now().toString(36)}`;
const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`CREATE DATABASE ${DB}`); await a.end();
const pool = new Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 4 });
const mig = repo + 'console/server/migrations/';
for (const f of readdirSync(mig).filter((x) => /^\d{4}_.*\.sql$/.test(x)).sort()) await pool.query(readFileSync(mig + f, 'utf8'));
await pool.query(`CREATE TABLE approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  span_id text NOT NULL, run_id text NOT NULL, tool text NOT NULL, args text NOT NULL, state text NOT NULL, outcome text,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, decided_at timestamptz, decider_label text, UNIQUE (project_id, span_id));
  CREATE INDEX approvals_decided ON approvals (project_id, decided_at DESC, id DESC) WHERE decided_at IS NOT NULL;`);
await pool.query(`INSERT INTO projects (id, name, retention_spans_days, retention_content_days) VALUES ('p1', 'p1', 7, 7)`); // content ≤ spans (projects_content_within_spans)
const t0 = Date.now();
await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, error_code, started_at, ended_at)
  SELECT 'p1', 's' || g, 't' || (g / 10), 'r' || (g / 10), CASE WHEN g % 2 = 0 THEN 'tool' ELSE 'model' END, 'x',
         CASE WHEN g % 100 = 0 THEN 'denied' ELSE 'ok' END, CASE WHEN g % 100 = 0 THEN 'APPROVAL_TOO_LATE' END,
         now() - make_interval(secs => g * 6.48), now() - make_interval(secs => g * 6.48) FROM generate_series(1, 400000) g`);
await pool.query(`INSERT INTO approvals (project_id, span_id, run_id, tool, args, state, outcome, expires_at, decided_at, decider_label)
  SELECT 'p1', 's' || (g * 50), 'r' || (g * 5), 'send_email', '{}', 'approved', CASE WHEN g % 2 = 0 THEN 'too_late' END,
         now() - make_interval(secs => g * 50 * 6.48) + interval '10 min', now() - make_interval(secs => g * 50 * 6.48), 'admin'
  FROM generate_series(1, 8000) g`);
await pool.query('ANALYZE');
const seedMs = Date.now() - t0;
const JOIN = `SELECT a.id, a.state, s.status, s.error_code FROM approvals a LEFT JOIN spans s ON s.project_id = a.project_id AND s.span_id = a.span_id
  WHERE a.project_id = 'p1' AND a.decided_at IS NOT NULL ORDER BY a.decided_at DESC, a.id DESC LIMIT 50 OFFSET $1`;
const PLAIN = `SELECT a.id, a.state, a.outcome FROM approvals a WHERE a.project_id = 'p1' AND a.decided_at IS NOT NULL ORDER BY a.decided_at DESC, a.id DESC LIMIT 50 OFFSET $1`;
const med = (xs: number[]) => { const s = [...xs].sort((x, y) => x - y); return { p50: +s[Math.floor(s.length / 2)].toFixed(3), p95: +s[Math.floor(s.length * 0.95)].toFixed(3) }; };
const execMs = async (sql: string, off: number) => { const r = await pool.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql.replace('$1', String(off))}`); return r.rows[0]['QUERY PLAN'][0]['Execution Time'] as number; };
const res: Record<string, unknown> = { database: DB, seed: { spans: 400000, approvals: 8000, seedMs } };
const j0: number[] = [], p0: number[] = [], jd: number[] = [], pd: number[] = [];
for (let i = 0; i < 20; i++) { j0.push(await execMs(JOIN, 0)); p0.push(await execMs(PLAIN, 0)); jd.push(await execMs(JOIN, 6000)); pd.push(await execMs(PLAIN, 6000)); }
res['a_history_page_exec_ms'] = { firstPage: { join: med(j0), plainOutcomeColumn: med(p0) }, offset6000: { join: med(jd), plainOutcomeColumn: med(pd) } };
const u: number[] = []; const ids = (await pool.query(`SELECT id FROM approvals ORDER BY random() LIMIT 100`)).rows.map((r: any) => r.id);
for (const id of ids) { const s = performance.now(); await pool.query(`UPDATE approvals SET outcome = 'too_late' WHERE id = $1 AND project_id = 'p1' AND state IN ('approved', 'edited') AND outcome IS NULL`, [id]); u.push(performance.now() - s); }
res['a_report_call_update_roundtrip_ms'] = med(u);
// b. the join after the project's own span retention (7 days) ran: rows whose tool span is gone
await pool.query(`DELETE FROM spans s USING projects p WHERE p.id = s.project_id AND s.received_at < now() - make_interval(days => p.retention_spans_days)`); // received_at = now() for all seeded rows: use started_at instead
const del = await pool.query(`DELETE FROM spans s USING projects p WHERE p.id = s.project_id AND s.started_at < now() - make_interval(days => p.retention_spans_days)`);
const lost = (await pool.query(`SELECT count(*) FILTER (WHERE s.span_id IS NULL)::int AS no_span, count(*)::int AS total,
  count(*) FILTER (WHERE a.outcome = 'too_late')::int AS outcome_rows, count(*) FILTER (WHERE a.outcome = 'too_late' AND s.span_id IS NULL)::int AS too_late_label_lost_by_join
  FROM approvals a LEFT JOIN spans s ON s.project_id = a.project_id AND s.span_id = a.span_id WHERE a.decided_at > now() - interval '30 days'`)).rows[0];
res['b_after_7_day_span_retention'] = { spansDeleted: del.rowCount, ...lost };
// c. V2 retention rule on the real projects table
await pool.query(`INSERT INTO projects (id, name, content_enabled, retention_content_days) VALUES ('c7', 'c7', true, 7), ('c60', 'c60', true, 60), ('off7', 'off7', false, 7)`);
for (const pid of ['c7', 'c60', 'off7']) for (const d of [8, 29, 31])
  await pool.query(`INSERT INTO approvals (project_id, span_id, run_id, tool, args, state, expires_at, decided_at) VALUES ($1, $2, 'r', 't', '{}', 'approved', now() - make_interval(days => $3) + interval '10 min', now() - make_interval(days => $3))`, [pid, `${pid}-${d}`, d]);
const gone = await pool.query(`DELETE FROM approvals WHERE ctid IN (SELECT a.ctid FROM approvals a JOIN projects p ON p.id = a.project_id
  WHERE a.project_id IN ('c7', 'c60', 'off7') AND coalesce(a.decided_at, a.expires_at) < now() - make_interval(days => CASE WHEN p.content_enabled THEN least(30, p.retention_content_days) ELSE 30 END) LIMIT 1000) RETURNING span_id`);
res['c_retention_min_content_30'] = { deleted: gone.rows.map((r: any) => r.span_id).sort(), kept: (await pool.query(`SELECT span_id FROM approvals WHERE project_id IN ('c7', 'c60', 'off7') ORDER BY 1`)).rows.map((r: any) => r.span_id) };
console.log(JSON.stringify(res, null, 1));
await pool.end();
