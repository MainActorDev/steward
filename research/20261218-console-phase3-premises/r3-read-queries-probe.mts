// Phase 3 plan r3 read-path probe (fixes H1, L1, M1, M2 of the r2 independent review), on the seeded database
// (seed.sql + index-0004-candidates.sql). A model of the 3.1 queries, not the routes. One client, so the
// correctness cases can run inside transactions that are rolled back.
// Usage: node --import tsx r3-read-queries-probe.mts <pg url> [outdir]
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
const require = createRequire(process.env.REPO_PKG ?? `${process.cwd()}/package.json`);
const pg = require('pg') as typeof import('pg');

const url = process.argv[2]!;
const outDir = process.argv[3] ?? 'out';
mkdirSync(outDir, { recursive: true });
const db = new pg.Client({ connectionString: url });
await db.connect();
const q = (sql: string, params: unknown[] = []) => db.query(sql, params);

// r2 rule (P2/P3) and the r3 rule (H1): a run is a child only when its parent span is stored and is a run or tool span
const TOP_R2 = `(s.parent_span_id IS NULL OR (SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id) = 'workflow')`;
const TOP_R3 = `coalesce((SELECT w.kind FROM spans w WHERE w.project_id = s.project_id AND w.span_id = s.parent_span_id), 'none') NOT IN ('run', 'tool')`;
const STATUS = `CASE WHEN s.status = 'open' THEN CASE WHEN s.received_at >= $2::timestamptz - interval '24 hours' THEN 'running' ELSE 'abandoned' END ELSE s.status END`;
const COLS = `s.span_id, s.trace_id, s.parent_span_id, s.name, ${STATUS} AS status, s.error_code, s.agent_id, s.agent_version, s.session_id,
  s.started_at, s.ended_at, s.received_at, (s.attrs->>'hops')::int AS hops, (extract(epoch FROM s.started_at) * 1000000)::int8 AS t_us`;
const FINISHED = `NOT (s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours')`;
const T = `(timestamptz 'epoch' + $3::int8 * interval '1 microsecond')`;

const now = (await q(`SELECT max(received_at) + interval '1 minute' AS now FROM spans`)).rows[0].now as Date;
const pct = (xs: number[], p: number): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!; };
let report = `# r3 read-queries probe\nPostgreSQL: ${(await q('SELECT version()')).rows[0].version}\nnow = ${now.toISOString()}\n`;
let plans = '';

async function time(name: string, sql: string, params: unknown[]): Promise<void> {
  const ex = await q(`EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ${sql}`, params);
  const planText = ex.rows.map((r) => r['QUERY PLAN']).join('\n');
  plans += `\n## ${name}\n\n\`\`\`sql\n${sql}\n\`\`\`\n\n\`\`\`\n${planText}\n\`\`\`\n`;
  for (let i = 0; i < 5; i++) await q(sql, params);
  const ts: number[] = []; let rows = 0;
  for (let i = 0; i < 40; i++) { const t0 = performance.now(); const r = await q(sql, params); ts.push(performance.now() - t0); rows = r.rowCount ?? 0; }
  const top = planText.split('\n').filter((l) => /Index|Seq Scan|Bitmap/.test(l)).map((l) => l.trim().replace(/\s+\(cost.*$/, '').replace(/^->\s*/, '').slice(0, 100)).slice(0, 3).join('; ');
  const removed = planText.split('\n').filter((l) => /Rows Removed by Filter/.test(l)).map((l) => l.trim().replace('Rows Removed by Filter: ', '')).join('+') || '0';
  report += `| ${name} | ${rows} | ${pct(ts, 50).toFixed(2)} | ${pct(ts, 95).toFixed(2)} | ${Math.max(...ts).toFixed(2)} | ${removed} | ${top} |\n`;
}

// ---- 1) runs page with the r3 rule (H1) and the bounded keyset (L1)
report += `\n## 1) Runs page, r3 top-level rule (H1) and bounded keyset (L1); p50/p95/max ms over 40 warm runs\n\n| query | rows | p50 | p95 | max | rows removed by filter | plan (top nodes) |\n|---|---:|---:|---:|---:|---:|---|\n`;
for (const [p, tag] of [['p00', 'heavy'], ['p05', 'typical']] as const) {
  const deep = (await q(`SELECT (extract(epoch FROM started_at) * 1000000)::int8::text AS t, span_id FROM spans s
     WHERE project_id = $1 AND kind = 'run' AND ${TOP_R3} ORDER BY started_at DESC, span_id LIMIT 1 OFFSET 2000`, [p])).rows[0];
  await time(`X1 page 1, r3 rule (${tag})`, `SELECT ${COLS} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP_R3} AND ${FINISHED}
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`, [p, now]);
  await time(`X1 older after 2,000 runs, r2 OR-form keyset (${tag})`, `SELECT ${COLS} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP_R3} AND ${FINISHED}
    AND (s.started_at < ${T} OR (s.started_at = ${T} AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`, [p, now, deep.t, deep.span_id]);
  await time(`X1 older after 2,000 runs, bounded keyset (${tag})`, `SELECT ${COLS} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP_R3} AND ${FINISHED}
    AND s.started_at <= ${T} AND (s.started_at < ${T} OR (s.started_at = ${T} AND s.span_id > $4))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`, [p, now, deep.t, deep.span_id]);
  await time(`X1 newer from the 2,000th run, bounded keyset (${tag})`, `SELECT ${COLS} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP_R3} AND ${FINISHED}
    AND s.started_at >= ${T} AND (s.started_at > ${T} OR (s.started_at = ${T} AND s.span_id < $4))
    ORDER BY s.started_at ASC, s.span_id DESC LIMIT 51`, [p, now, deep.t, deep.span_id]);
  await time(`X1 status error,abandoned, r3 rule (${tag})`, `SELECT ${COLS} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP_R3} AND ${FINISHED}
    AND (s.status = ANY($3) OR ('abandoned' = ANY($3) AND s.status = 'open' AND s.received_at < $2::timestamptz - interval '24 hours'))
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`, [p, now, ['error', 'abandoned']]);
  await time(`X1 q no match, r3 rule (${tag})`, `SELECT ${COLS} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP_R3} AND ${FINISHED}
    AND (strpos(lower(s.span_id), lower($3)) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower($3)) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower($3)) > 0)
    ORDER BY s.started_at DESC, s.span_id ASC LIMIT 51`, [p, now, 'zzzz']);
  await time(`X2 running now, r3 rule (${tag})`, `SELECT ${COLS} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND ${TOP_R3}
    AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours' ORDER BY s.started_at DESC, s.span_id LIMIT 51`, [p, now]);
}

// ---- 2) H1 correctness: which runs each rule lists
report += `\n## 2) H1: which runs each rule lists (inserted into p05 inside a rolled-back transaction)\n\n| case | r2 rule lists | r3 rule lists | expected (r3) |\n|---|---:|---:|---:|\n`;
await q('BEGIN');
const tool = (await q(`SELECT span_id, trace_id, run_id FROM spans WHERE project_id = 'p05' AND kind = 'tool' LIMIT 1`)).rows[0];
const wf = (await q(`SELECT span_id, trace_id FROM spans WHERE project_id = 'p05' AND kind = 'workflow' LIMIT 1`)).rows[0];
const parentRun = (await q(`SELECT span_id, trace_id FROM spans WHERE project_id = 'p05' AND kind = 'run' AND parent_span_id IS NULL LIMIT 1`)).rows[0];
const ins = (id: string, trace: string, parent: string | null) => q(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, received_at, attrs)
  VALUES ('p05', $1, $2, $3, $1, 'run', 'agent.run', 'ok', $4::timestamptz - interval '2 minutes', $4::timestamptz - interval '1 minute', $4::timestamptz - interval '2 minutes', '{}')`, [id, trace, parent, now]);
const cases: [string, string, string, string | null, number][] = [
  ['no parent (a plain top-level run)', 'r3case000000001', 'r3trace0000000000000000000000001', null, 1],
  ['parent is the app\'s own span, never sent (TraceContext)', 'r3case000000002', 'r3trace0000000000000000000000002', 'appspan000000002', 1],
  ['parent tool span lost (dropped by the exporter), same trace as a stored run', 'r3case000000003', parentRun.trace_id, 'losttool00000003', 1],
  ['child of a stored tool span (spawned sub-agent)', 'r3case000000004', tool.trace_id, tool.span_id, 0],
  ['child of a stored run span (SDK default for a child started outside a tool)', 'r3case000000005', parentRun.trace_id, parentRun.span_id, 0],
  ['stage of a stored workflow span', 'r3case000000006', wf?.trace_id ?? 'r3trace0000000000000000000000006', wf?.span_id ?? 'nowf000000000006', 1],
];
for (const [, id, trace, parent] of cases) await ins(id, trace, parent);
for (const [label, id, , , expected] of cases) {
  const r2 = (await q(`SELECT count(*)::int AS n FROM spans s WHERE s.project_id = 'p05' AND s.kind = 'run' AND s.span_id = $1 AND ${TOP_R2}`, [id])).rows[0].n;
  const r3 = (await q(`SELECT count(*)::int AS n FROM spans s WHERE s.project_id = 'p05' AND s.kind = 'run' AND s.span_id = $1 AND ${TOP_R3}`, [id])).rows[0].n;
  report += `| ${label} | ${r2} | ${r3} | ${expected} ${r3 === expected ? 'PASS' : 'FAIL'} |\n`;
}
// the lost parent arrives later: the run folds into its parent (no longer listed)
await q(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at, received_at, attrs)
  VALUES ('p05', 'losttool00000003', $1, $2, $2, 'tool', 'tool', 'ok', $3::timestamptz - interval '3 minutes', $3::timestamptz - interval '1 minute', $3, '{}')`, [parentRun.trace_id, parentRun.span_id, now]);
const after = (await q(`SELECT count(*)::int AS n FROM spans s WHERE s.project_id = 'p05' AND s.kind = 'run' AND s.span_id = 'r3case000000003' AND ${TOP_R3}`)).rows[0].n;
report += `| lost parent tool span arrives later → the run folds into its parent | — | ${after} | 0 ${after === 0 ? 'PASS' : 'FAIL'} |\n`;
await q('ROLLBACK');

// ---- 3) M2: trace read scoped to the run's subtree in a trace shared by many runs
report += `\n## 3) M2: trace read in a trace shared by many runs (rolled-back transaction)\n\n`;
await q('BEGIN');
await q(`UPDATE spans SET trace_id = 'shared0000000000000000000000000' WHERE project_id = 'p00'
   AND trace_id IN (SELECT trace_id FROM spans WHERE project_id = 'p00' AND kind = 'run' AND parent_span_id IS NULL ORDER BY started_at DESC LIMIT 300)`);
await q('ANALYZE spans');
const shared = (await q(`SELECT count(*)::int AS spans, count(*) FILTER (WHERE kind = 'run')::int AS runs FROM spans WHERE project_id = 'p00' AND trace_id = 'shared0000000000000000000000000'`)).rows[0];
const newest = (await q(`SELECT span_id FROM spans WHERE project_id = 'p00' AND trace_id = 'shared0000000000000000000000000' AND kind = 'run' AND parent_span_id IS NULL ORDER BY started_at DESC LIMIT 1`)).rows[0].span_id as string;
const truth = (await q(`SELECT count(*)::int AS n FROM spans WHERE project_id = 'p00' AND trace_id = 'shared0000000000000000000000000' AND run_id IN (
  WITH RECURSIVE sub(id) AS (SELECT $1::text UNION SELECT c.span_id FROM spans c JOIN spans p ON p.project_id = c.project_id AND p.span_id = c.parent_span_id JOIN sub ON p.run_id = sub.id
    WHERE c.project_id = 'p00' AND c.kind = 'run') SELECT id FROM sub)`, [newest])).rows[0].n;
const r2first = (await q(`SELECT count(*)::int AS n FROM (SELECT run_id FROM spans WHERE project_id = 'p00' AND trace_id = 'shared0000000000000000000000000' ORDER BY started_at, span_id LIMIT 5001) x WHERE run_id = $1`, [newest])).rows[0].n;
// r3 step 1: run spans of the trace with their parent's run id; step 2 (TypeScript): the subtree; step 3: its spans
const RUNS_OF_TRACE = `SELECT r.span_id, p.run_id AS parent_run_id FROM spans r LEFT JOIN spans p ON p.project_id = r.project_id AND p.span_id = r.parent_span_id
  WHERE r.project_id = $1 AND r.trace_id = $2 AND r.kind = 'run'`;
const runRows = (await q(RUNS_OF_TRACE, ['p00', 'shared0000000000000000000000000'])).rows as { span_id: string; parent_run_id: string | null }[];
const kids = new Map<string, string[]>();
for (const r of runRows) if (r.parent_run_id && r.parent_run_id !== r.span_id) kids.set(r.parent_run_id, [...(kids.get(r.parent_run_id) ?? []), r.span_id]);
const ids: string[] = []; const stack = [newest];
while (stack.length) { const id = stack.pop()!; ids.push(id); stack.push(...(kids.get(id) ?? [])); }
const SUBTREE_SPANS = `SELECT * FROM spans WHERE project_id = $1 AND trace_id = $2 AND run_id = ANY($3::text[]) ORDER BY started_at, span_id LIMIT 5001`;
const r3rows = (await q(SUBTREE_SPANS, ['p00', 'shared0000000000000000000000000', ids])).rowCount;
report += `Shared trace: ${shared.spans} spans, ${shared.runs} runs. Newest top-level run's subtree: ${truth} spans (${ids.length} run ids).\n\n`;
report += `| read | spans of the requested run returned | expected |\n|---|---:|---:|\n| r2: first 5,001 spans of the trace, cut in TypeScript | ${r2first} | ${truth} ${r2first === truth ? 'PASS' : 'FAIL'} |\n| r3: run spans → subtree ids → spans of those runs | ${r3rows} | ${truth} ${r3rows === truth ? 'PASS' : 'FAIL'} |\n\n`;
report += `| query | rows | p50 | p95 | max | rows removed by filter | plan (top nodes) |\n|---|---:|---:|---:|---:|---:|---|\n`;
await time('M2 step 1: run spans of the shared trace + parent run id', RUNS_OF_TRACE, ['p00', 'shared0000000000000000000000000']);
await time('M2 step 3: spans of the subtree run ids (shared trace)', SUBTREE_SPANS, ['p00', 'shared0000000000000000000000000', ids]);
await q('ROLLBACK');
await q('ANALYZE spans');

// ---- 4) M1: errors counted once, at the span that failed
report += `\n## 4) M1: errors page, each failure counted once at the span that failed\n\n`;
const FAILED_SPANS = `SELECT kind, CASE WHEN kind = 'tool' THEN coalesce(attrs->>'tool', name) WHEN kind = 'model' THEN coalesce(attrs->'served'->>'model', attrs->>'requestedModel', name) ELSE name END AS name,
    error_code, count(*)::int AS count, count(DISTINCT run_id)::int AS runs, min(received_at) AS first_seen, max(received_at) AS last_seen, (array_agg(span_id ORDER BY received_at DESC))[1] AS sample_span
  FROM spans WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('model', 'tool') AND status IN ('error', 'denied')
  GROUP BY 1, 2, 3 ORDER BY count DESC LIMIT 101`;
const FAILED_RUNS = `SELECT span_id, trace_id, error_code, name, received_at FROM spans
  WHERE project_id = $1 AND received_at >= $2::timestamptz - $3::interval AND kind IN ('run', 'workflow') AND status = 'error'`;
const FAILED_IN_TRACES = `SELECT s.span_id, s.run_id, s.kind, s.error_code, p.run_id AS parent_run_id FROM spans s
  LEFT JOIN spans p ON s.kind = 'run' AND p.project_id = s.project_id AND p.span_id = s.parent_span_id
  WHERE s.project_id = $1 AND s.trace_id = ANY($2::text[]) AND (s.kind = 'run' OR s.status IN ('error', 'denied'))`;
for (const win of ['24 hours', '30 days']) {
  const runs = (await q(FAILED_RUNS, ['p00', now, win])).rows as { span_id: string; trace_id: string; error_code: string | null }[];
  const traces = [...new Set(runs.map((r) => r.trace_id))];
  const t0 = performance.now();
  const inTraces = (await q(FAILED_IN_TRACES, ['p00', traces])).rows as { span_id: string; run_id: string; kind: string; error_code: string | null; parent_run_id: string | null }[];
  const ms = performance.now() - t0;
  const kids = new Map<string, string[]>();
  for (const s of inTraces) if (s.kind === 'run' && s.parent_run_id && s.parent_run_id !== s.span_id) kids.set(s.parent_run_id, [...(kids.get(s.parent_run_id) ?? []), s.span_id]);
  const failedByRun = new Map<string, Set<string>>();
  for (const s of inTraces) if (s.kind !== 'run' && s.error_code) failedByRun.set(s.run_id, (failedByRun.get(s.run_id) ?? new Set()).add(s.error_code));
  const failedRunCodes = new Map(inTraces.filter((s) => s.kind === 'run').map((s) => [s.span_id, s.error_code]));
  let kept = 0, folded = 0;
  for (const r of runs) {
    const sub: string[] = []; const st = [r.span_id];
    while (st.length) { const id = st.pop()!; sub.push(id); st.push(...(kids.get(id) ?? [])); }
    const carried = sub.some((id) => (failedByRun.get(id)?.has(r.error_code ?? '') ?? false) || (id !== r.span_id && failedRunCodes.get(id) === r.error_code));
    if (carried) folded++; else kept++;
  }
  report += `- window ${win} (heavy): ${runs.length} failed runs/workflows; ${folded} carry the same code on a span of their subtree (counted at that span, not again), ${kept} get a run-level row; spans of their ${traces.length} traces read in ${ms.toFixed(2)} ms.\n`;
}
report += `\n| query | rows | p50 | p95 | max | rows removed by filter | plan (top nodes) |\n|---|---:|---:|---:|---:|---:|---|\n`;
await time('M1 failed model/tool spans grouped, 24 h (heavy)', FAILED_SPANS, ['p00', now, '24 hours']);
await time('M1 failed model/tool spans grouped, 30 d (heavy)', FAILED_SPANS, ['p00', now, '30 days']);
await time('M1 failed runs/workflows, 24 h (heavy)', FAILED_RUNS, ['p00', now, '24 hours']);

writeFileSync(`${outDir}/r3-read-queries.md`, report);
writeFileSync(`${outDir}/r3-read-queries.plans.md`, plans);
console.log(report);
await db.end();
