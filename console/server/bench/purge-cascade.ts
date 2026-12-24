/** Purge cascade probe (stage 9.2; owner ruling on the last delete). In an existing full-seed bench database
 *  (`BENCH_DB_URL`, never dropped): a project with N spans (+ N/10 usage) is seeded and ANALYZEd (an install has
 *  statistics that include it), queued, swept clean with the real batch function, and then the project row is deleted
 *  — the released ON DELETE CASCADE — with no vacuum since the sweeps, and timed. With `--vacuum`, a `VACUUM (ANALYZE)`
 *  of spans, usage and content runs before that delete instead (what autovacuum does).
 *
 *    BENCH_DB_URL=postgres://… node --import tsx bench/purge-cascade.ts <spans> [--vacuum] */

import { Client } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { purgeProjectBatch } from '../src/jobs/project-purge.ts';

const url = process.env['BENCH_DB_URL'];
if (!url) { console.error('set BENCH_DB_URL'); process.exit(2); }
const N = Number(process.argv[2] ?? 200_000);
const vacuum = process.argv.includes('--vacuum');
const id = `pc${N}${vacuum ? 'v' : ''}_${Date.now() % 100_000}`;
const s = new Client({ connectionString: url });
await s.connect();
const pool = createPool(url, { max: 2 });
try {
  await s.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [id]);
  for (let off = 0; off < N; off += 1_000_000) {
    const n = Math.min(1_000_000, N - off);
    await s.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), 'span', 'op', 'ok', now(), now(), '{"source":"otlp"}'
        FROM generate_series($2::bigint + 1, $2::bigint + $3) g`, [id, off, n]);
    await s.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT $1, lpad(to_hex(g), 16, '0'), lpad(to_hex(g / 16), 32, '0'), lpad(to_hex(g - g % 16 + 1), 16, '0'), 'm', 1, 0, 0, 1, 0.1, true, now()
        FROM generate_series($2::bigint + 1, $2::bigint + $3) g WHERE g % 10 = 0`, [id, off, n]);
  }
  await s.query('ANALYZE spans; ANALYZE usage; ANALYZE content');
  await s.query(`UPDATE projects SET deleting_at = now() WHERE id = $1`, [id]);
  await s.query(`INSERT INTO project_purge (project_id) VALUES ($1)`, [id]);
  const per: number[] = [];
  let swept = 0;
  for (;;) {
    const st = (await s.query(`SELECT cursor_table, sweep, sweep_deleted::int AS d, sweep_dirty FROM project_purge WHERE project_id = $1`, [id])).rows[0];
    if (st.cursor_table === 3 && st.d === 0 && !st.sweep_dirty) break; // the next batch would delete the project row
    const t0 = performance.now();
    const b = await purgeProjectBatch(pool);
    per.push(performance.now() - t0);
    swept += b?.rows ?? 0;
    if (b?.done) throw new Error('deleted before the probe point');
  }
  if (vacuum) { const v0 = performance.now(); await s.query('VACUUM (ANALYZE) spans, usage, content'); per.push(-(performance.now() - v0)); }
  const dead = (await s.query(`SELECT relname, n_dead_tup::int AS dead FROM pg_stat_user_tables WHERE relname IN ('spans', 'usage', 'content') ORDER BY 1`)).rows;
  // the project row's delete, timed (the released cascade does the rest)
  const c0 = performance.now();
  await s.query(`DELETE FROM projects WHERE id = $1`, [id]);
  const cascadeMs = performance.now() - c0;
  const sorted = per.filter((x) => x >= 0).sort((a, b) => a - b);
  console.log(JSON.stringify({ spans: N, usage: N / 10, vacuum, swept, batches: sorted.length, batchMax: Math.round(sorted.at(-1) ?? 0), vacuumMs: vacuum ? Math.round(-per.at(-1)!) : null, deadBeforeDelete: dead, cascadeMs: Math.round(cascadeMs * 10) / 10 }));
} finally {
  await pool.end();
  await s.end();
}
