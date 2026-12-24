// r4-b (R1): the two daily OTLP caps with and without a per-project FLOOR that the install-wide cap cannot take.
// Caps (D11 r3): per project 20,000/day, install 50,000/day. r4 floor: the first 2,000 spans/day of each project are
// never refused by the install cap (the per-project cap still applies). Admission runs in the batch transaction under
// the project's `otlp:` advisory lock (D17), reading today's otlp_daily rows (draft 0010 r3). No install-wide lock:
// the install check can overshoot, measured here.
// Scenario per variant: 3 noisy projects, 4 concurrent workers each, 512-span batches until each is fully refused
// 3 times; then the quiet project sends one 100-span batch, then 4 more 512-span batches.
// Usage: STEWARD_REPO=<checkout> PGURL=postgres://p9_owner@127.0.0.1:55432/p9_p8 node r4-b-floor.mjs
import { createRequire } from 'node:module';
const require = createRequire(`${process.env.STEWARD_REPO}/console/server/package.json`);
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.PGURL, max: 14 });
const PER = 20_000, TOTAL = 50_000;
const NOISY = ['p9n1', 'p9n2', 'p9n3'], QUIET = 'p9q1';
for (const p of [...NOISY, QUIET]) await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1) ON CONFLICT DO NOTHING`, [p]);

async function admit(project, n, floor) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('otlp:' || $1::text, 0))`, [project]);
    const own = Number((await c.query(`SELECT coalesce((SELECT spans FROM otlp_daily WHERE project_id = $1 AND day = current_date), 0) AS n`, [project])).rows[0].n);
    const all = Number((await c.query(`SELECT coalesce(sum(spans), 0) AS n FROM otlp_daily WHERE day = current_date`)).rows[0].n);
    const perLeft = Math.max(0, PER - own);
    const installLeft = Math.max(0, TOTAL - all);
    const floorLeft = Math.max(0, floor - own);
    const ok = Math.min(n, perLeft, Math.max(installLeft, floorLeft));
    const byInstall = Math.min(n, perLeft) - ok; // refused because of the install cap (not the project's own cap)
    await c.query(`INSERT INTO otlp_daily (project_id, day, spans, rejected) VALUES ($1, current_date, $2, $3)
      ON CONFLICT (project_id, day) DO UPDATE SET spans = otlp_daily.spans + excluded.spans, rejected = otlp_daily.rejected + excluded.rejected`, [project, ok, n - ok]);
    await c.query('COMMIT');
    return { ok, refused: n - ok, byInstall };
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
}
for (const floor of [0, 2_000]) {
  await pool.query(`DELETE FROM otlp_daily WHERE project_id = ANY($1)`, [[...NOISY, QUIET]]);
  const installHits = {};
  await Promise.all(NOISY.flatMap((p) => Array.from({ length: 4 }, async () => {
    let fullRefusals = 0;
    while (fullRefusals < 3) { const r = await admit(p, 512, floor); if (r.byInstall) installHits[p] = (installHits[p] ?? 0) + r.byInstall; if (r.ok === 0) fullRefusals++; }
  })));
  const first = await admit(QUIET, 100, floor);
  let later = 0; for (let i = 0; i < 4; i++) later += (await admit(QUIET, 512, floor)).ok;
  const rows = (await pool.query(`SELECT project_id, spans, rejected FROM otlp_daily WHERE day = current_date AND project_id = ANY($1) ORDER BY 1`, [[...NOISY, QUIET]])).rows;
  const total = rows.reduce((s, r) => s + Number(r.spans), 0);
  console.log(`floor ${floor}: noisy accepted ${rows.filter((r) => r.project_id !== QUIET).map((r) => `${r.project_id}=${r.spans}`).join(' ')}; ` +
    `quiet 100-span batch accepted ${first.ok}/100, then ${later}/2048 more; install total ${total} (cap ${TOTAL}, overshoot ${Math.max(0, total - TOTAL - (floor ? floor : 0))} beyond cap+quiet floor); ` +
    `spans refused by the install cap per noisy project ${JSON.stringify(installHits)}`);
}
await pool.query(`DELETE FROM otlp_daily WHERE project_id = ANY($1)`, [[...NOISY, QUIET]]);
console.log('node', process.version);
await pool.end();
