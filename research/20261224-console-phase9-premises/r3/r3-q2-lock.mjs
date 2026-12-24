// r3-q2: the `otlp:` per-project advisory lock (D2/D17) under contention, and deadlocks between the OTLP writer and the
// released /v1/events writer running at the same time on overlapping traces. Released schema 0001-0009 + draft 0010,
// table owner p9_owner (not superuser). Statements: the released upsertSpans/insertUsage shapes (ingest/write.ts:71-101)
// for the native writer; the plan's D17 order for the OTLP writer.
// Workload per variant (W seconds): 4 OTLP workers, 512 spans per batch (16 traces x 32 spans, roots sent last in a
// later batch half the time, so placeholders + re-points happen), and 4 native workers re-sending the SAME span ids of the
// Steward-scope traces (the "app sends both exporters" case), 64 spans per batch.
// Variants: A = plan (Steward-scope spans take run_id from steward.run.id, never a placeholder);
//           B = break (Steward-scope spans also get placeholders, so native rows get re-pointed);
//           C = A without the advisory lock (throughput baseline; correctness not checked here).
// Usage: STEWARD_REPO=<checkout> PGURL=postgres://p9_owner@127.0.0.1:55432/p9_p8 W=12 node r3-q2-lock.mjs
import { createRequire } from 'node:module';
const require = createRequire(`${process.env.STEWARD_REPO}/console/server/package.json`);
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.PGURL, max: 10 });
const W = Number(process.env.W ?? 12) * 1000;
const P = 'p9q';
await pool.query(`INSERT INTO projects (id, name) VALUES ($1, 'p9 q') ON CONFLICT DO NOTHING`, [P]);
const hex = (n, i) => i.toString(16).padStart(n, '0');
const pct = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
let traceSeq = 1;

async function otlpBatch(variant, stats) {
  // 16 traces: 8 Steward-scope (ids shared with native), 8 plain OTLP (placeholders until the root arrives)
  const spans = [];
  for (let t = 0; t < 16; t++) {
    const tr = traceSeq++; const steward = t < 8; const traceId = hex(32, tr); const root = hex(16, tr * 64);
    const sendRoot = Math.random() < 0.5;
    for (let k = sendRoot ? 0 : 1; k < 32; k++) spans.push({ traceId, spanId: hex(16, tr * 64 + k), parent: k === 0 ? null : root, root, steward });
    if (steward) stats.sharedTraces.push(tr);
    if (!sendRoot) stats.lateRoots.push({ traceId, root });
  }
  spans.sort((a, b) => (a.spanId < b.spanId ? -1 : 1));
  const c = await pool.connect();
  const t0 = performance.now(); let t1 = t0;
  try {
    await c.query('BEGIN');
    await c.query('SET LOCAL log_parameter_max_length_on_error = 0');
    if (variant !== 'C') await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('otlp:' || $1::text, 0))`, [P]);
    t1 = performance.now();
    await c.query(`INSERT INTO otlp_daily (project_id, day, spans) VALUES ($1, current_date, $2) ON CONFLICT (project_id, day) DO UPDATE SET spans = otlp_daily.spans + excluded.spans`, [P, spans.length]);
    const runOf = (s) => (s.parent === null ? s.spanId : (s.steward && variant !== 'B') ? s.root : `otlp:${s.traceId}`);
    await c.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs)
      SELECT $1, s, t, p, r, CASE WHEN p IS NULL THEN 'run' ELSE 'span' END, 'x', 'ok', now(), now(), '{"source":"otlp"}'
        FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS x(s, t, p, r) ON CONFLICT (project_id, span_id) DO NOTHING`,
      [P, spans.map((s) => s.spanId), spans.map((s) => s.traceId), spans.map((s) => s.parent), spans.map((s) => runOf(s))]);
    const roots = spans.filter((s) => s.parent === null);
    for (const r of roots) {
      await c.query(`UPDATE spans SET run_id = $3 WHERE project_id = $1 AND trace_id = $2 AND run_id = 'otlp:' || $2`, [P, r.traceId, r.spanId]);
      await c.query(`UPDATE usage SET run_id = $3 WHERE project_id = $1 AND trace_id = $2 AND run_id = 'otlp:' || $2`, [P, r.traceId, r.spanId]);
      await c.query(`UPDATE content SET run_id = $3 WHERE project_id = $1 AND run_id = 'otlp:' || $2`, [P, r.traceId, r.spanId]);
    }
    const model = spans.filter((_, i) => i % 10 === 0);
    await c.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT $1, s, t, r, 'gpt-x', 100, 0, 0, 50, 0.001, true, now() FROM unnest($2::text[], $3::text[], $4::text[]) AS x(s, t, r) ON CONFLICT (project_id, span_id) DO NOTHING`,
      [P, model.map((s) => s.spanId), model.map((s) => s.traceId), model.map((s) => runOf(s))]);
    await c.query('COMMIT');
    stats.otlp++; stats.hold.push(performance.now() - t1); stats.wait.push(t1 - t0);
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); stats.errors[e.code ?? e.message] = (stats.errors[e.code ?? e.message] ?? 0) + 1; }
  finally { c.release(); }
}
async function lateRootBatch(stats) { // the roots that were held back, sent alone (out-of-order delivery)
  const take = stats.lateRoots.splice(0, 16); if (!take.length) return;
  const c = await pool.connect();
  try {
    await c.query('BEGIN'); await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('otlp:' || $1::text, 0))`, [P]);
    for (const r of take.sort((a, b) => (a.root < b.root ? -1 : 1))) {
      await c.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs) VALUES ($1, $2, $3, $2, 'run', 'x', 'ok', now(), now(), '{"source":"otlp"}') ON CONFLICT DO NOTHING`, [P, r.root, r.traceId]);
      await c.query(`UPDATE spans SET run_id = $3 WHERE project_id = $1 AND trace_id = $2 AND run_id = 'otlp:' || $2`, [P, r.traceId, r.root]);
      await c.query(`UPDATE usage SET run_id = $3 WHERE project_id = $1 AND trace_id = $2 AND run_id = 'otlp:' || $2`, [P, r.traceId, r.root]);
    }
    await c.query('COMMIT'); stats.roots++;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); stats.errors[e.code ?? e.message] = (stats.errors[e.code ?? e.message] ?? 0) + 1; }
  finally { c.release(); }
}
async function nativeBatch(stats) { // the released writer, re-sending 2 of the shared (Steward-scope) traces
  const pick = stats.sharedTraces.slice(-16).sort(() => Math.random() - 0.5).slice(0, 2);
  if (!pick.length) return;
  const rows = [];
  for (const tr of pick) for (let k = 0; k < 32; k++) rows.push({ traceId: hex(32, tr), spanId: hex(16, tr * 64 + k), parent: k === 0 ? null : hex(16, tr * 64), run: hex(16, tr * 64) });
  rows.sort((a, b) => (a.spanId < b.spanId ? -1 : 1));
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, attrs)
      SELECT $1, s, t, p, r, CASE WHEN p IS NULL THEN 'run' ELSE 'model' END, 'native', 'ok', now(), now(), '{}'
        FROM unnest($2::text[], $3::text[], $4::text[], $5::text[]) AS x(s, t, p, r)
      ON CONFLICT (project_id, span_id) DO UPDATE SET trace_id = excluded.trace_id, parent_span_id = excluded.parent_span_id, run_id = excluded.run_id,
        kind = excluded.kind, name = excluded.name, status = excluded.status, ended_at = excluded.ended_at, attrs = excluded.attrs WHERE excluded.ended_at IS NOT NULL`,
      [P, rows.map((r) => r.spanId), rows.map((r) => r.traceId), rows.map((r) => r.parent), rows.map((r) => r.run)]);
    const model = rows.filter((_, i) => i % 10 === 0);
    await c.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      SELECT $1, s, t, r, 'gpt-x', 100, 0, 0, 50, 0.001, true, now() FROM unnest($2::text[], $3::text[], $4::text[]) AS x(s, t, r) ON CONFLICT (project_id, span_id) DO NOTHING`,
      [P, model.map((r) => r.spanId), model.map((r) => r.traceId), model.map((r) => r.run)]);
    await c.query('COMMIT'); stats.native++;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); stats.errors[e.code ?? e.message] = (stats.errors[e.code ?? e.message] ?? 0) + 1; }
  finally { c.release(); }
}
for (const variant of (process.env.ORDER ?? 'ABC').split('')) {
  await pool.query(`DELETE FROM usage WHERE project_id = $1`, [P]); await pool.query(`DELETE FROM spans WHERE project_id = $1`, [P]);
  const stats = { otlp: 0, native: 0, roots: 0, hold: [], wait: [], errors: {}, sharedTraces: [], lateRoots: [] };
  const end = Date.now() + W;
  const loop = async (f) => { while (Date.now() < end) await f(); };
  await Promise.all([
    ...Array.from({ length: 4 }, () => loop(() => otlpBatch(variant, stats))),
    loop(async () => { await lateRootBatch(stats); await new Promise((r) => setTimeout(r, 20)); }),
    ...Array.from({ length: 4 }, () => loop(() => nativeBatch(stats))),
  ]);
  const orphans = (await pool.query(`SELECT count(*) FROM spans WHERE project_id = $1 AND run_id LIKE 'otlp:%' AND trace_id IN (SELECT trace_id FROM spans WHERE project_id = $1 AND parent_span_id IS NULL)`, [P])).rows[0].count;
  const label = { A: 'A plan (lock; Steward-scope uses steward.run.id)', B: 'B break (Steward-scope spans get placeholders)', C: 'C no advisory lock (throughput only)' }[variant];
  console.log(`${label}: ${W / 1000}s, OTLP batches ${stats.otlp} (${(stats.otlp * 512 / (W / 1000)).toFixed(0)} spans/s), late-root batches ${stats.roots}, native batches ${stats.native}; ` +
    `lock wait p50 ${pct(stats.wait, 0.5).toFixed(1)} ms p99 ${pct(stats.wait, 0.99).toFixed(1)} ms; hold p50 ${pct(stats.hold, 0.5).toFixed(1)} ms p99 ${pct(stats.hold, 0.99).toFixed(1)} ms; ` +
    `errors ${JSON.stringify(stats.errors)}; children under a placeholder although their root is stored: ${orphans}`);
}
await pool.query(`DELETE FROM usage WHERE project_id = $1`, [P]); await pool.query(`DELETE FROM spans WHERE project_id = $1`, [P]);
await pool.query(`DELETE FROM otlp_daily WHERE project_id = $1`, [P]);
console.log('node', process.version);
await pool.end();
