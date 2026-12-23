// p10 — a PROTOTYPE of the 8.2 verdict (D5, D6): gate rules evaluated by code on recorded rows, the baseline found by
// resolving the gate's alias to its CURRENT version (0008 `agent_aliases`) and taking the suite's newest run on that
// version BEFORE this run is inserted. Real schema 0001–0008 + draft r2, owner role. Node 24.24 and 24.12.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}`);
const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `rv8_p10_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + db;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const MIG = join(REPO, 'console/server/migrations');
for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) await c.query(readFileSync(join(MIG, f), 'utf8'));
await c.query(readFileSync(new URL('./draft-0009-r2.sql', import.meta.url), 'utf8'));
await c.query(`INSERT INTO projects (id, name) VALUES ('pa', 'pa')`);
await c.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pa', 'writer', 10)`);
for (const v of [7, 8, 9]) await c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pa', 'writer', $1, '{}', $2, 2, 't')`, [v, createHash('sha256').update(String(v)).digest('hex')]);
await c.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pa', 'writer', 'prod', 7, $1, 't')`, ['0'.repeat(32)]);
const moveAlias = (v) => c.query(`UPDATE agent_aliases SET version = $1 WHERE project_id = 'pa' AND agent_id = 'writer' AND alias = 'prod'`, [v]);

/** pure: the D5 rules over this run's cases and the baseline's (null = none found) */
function verdict(gate, cases, base, meta) {
  if (!gate) return { verdict: 'none', reasons: [] };
  const reasons = [];
  const rate = cases.filter((x) => x.pass).length / cases.length;
  const r3 = (n) => Math.round(n * 1000) / 1000;
  if (gate.minPassRate !== undefined && rate < gate.minPassRate) reasons.push(`pass rate ${r3(rate)} < ${gate.minPassRate}`);
  for (const [name, min] of Object.entries(gate.minScores ?? {})) {
    const xs = cases.map((x) => x.scores?.[name]).filter((v) => typeof v === 'number');
    const mean = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    if (mean === null) reasons.push(`score ${name}: no case reports it`); else if (mean < min) reasons.push(`score ${name} mean ${r3(mean)} < ${min}`);
  }
  if (gate.baseline) {
    if (!base) { if ((gate.onMissingBaseline ?? 'pass') === 'fail') reasons.push(`no baseline: ${meta.missing}`); }
    else {
      const drop = base.rate - rate;
      if (drop > (gate.baseline.maxPassRateDrop ?? 0) + 1e-9) reasons.push(`pass rate ${r3(rate)} is ${r3(drop)} below ${gate.baseline.alias} (v${base.version}) run ${base.id.slice(0, 8)} (${r3(base.rate)})`);
      if (gate.baseline.noNewFailures) {
        const newly = cases.filter((x) => !x.pass && base.passing.has(x.id)).map((x) => x.id);
        if (newly.length) reasons.push(`${newly.length} cases pass on ${gate.baseline.alias} (v${base.version}) and fail here: ${newly.slice(0, 20).join(', ')}`);
      }
    }
  }
  return { verdict: reasons.length ? 'fail' : 'pass', reasons };
}

async function post(suite, version, failing, gate) {
  const cases = Array.from({ length: 10 }, (_, i) => ({ id: `c${i + 1}`, pass: !failing.includes(`c${i + 1}`), scores: { exact: failing.includes(`c${i + 1}`) ? 0 : 1 } }));
  await c.query('BEGIN');
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1, 0))`, ['pa']);
  await c.query(`INSERT INTO eval_suites (project_id, suite, gate) VALUES ('pa', $1, $2) ON CONFLICT (project_id, suite) DO UPDATE SET gate = EXCLUDED.gate`, [suite, gate]);
  let base = null, missing = null;
  if (gate?.baseline) {
    const al = (await c.query(`SELECT version FROM agent_aliases WHERE project_id = 'pa' AND agent_id = 'writer' AND alias = $1`, [gate.baseline.alias])).rows[0];
    if (!al) missing = `alias ${gate.baseline.alias} not found`;
    else {
      const b = (await c.query(`SELECT id, cases, passed FROM eval_runs WHERE project_id = 'pa' AND suite = $1 AND agent_id = 'writer' AND agent_version = $2 ORDER BY received_at DESC, id DESC LIMIT 1`, [suite, String(al.version)])).rows[0];
      if (!b) missing = `no run of ${suite} on ${gate.baseline.alias} (v${al.version})`;
      else base = { id: b.id, version: al.version, rate: b.passed / b.cases, passing: new Set((await c.query(`SELECT case_id FROM eval_results WHERE project_id = 'pa' AND run_id = $1 AND pass`, [b.id])).rows.map((r) => r.case_id)) };
    }
  }
  const v = verdict(gate, cases, base, { missing });
  const id = (await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, agent_id, agent_version, cases, passed, verdict, verdict_detail, baseline_run_id, received_at)
    VALUES ('pa', $1, $2, $3, 'writer', $4, 10, $5, $6, $7, $8, clock_timestamp()) RETURNING id`,
    [suite, randomUUID(), '0'.repeat(64), String(version), cases.filter((x) => x.pass).length, v.verdict, { gate, baseline: base && { runId: base.id, version: base.version }, reasons: v.reasons }, base?.id ?? null])).rows[0].id;
  await c.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass, scores) SELECT 'pa', $1, x.id, x.pass, x.s FROM unnest($2::text[], $3::bool[], $4::jsonb[]) x(id, pass, s)`, [id, cases.map((x) => x.id), cases.map((x) => x.pass), cases.map((x) => JSON.stringify(x.scores))]);
  await c.query('COMMIT');
  return { id: id.slice(0, 8), ...v, baseline: base ? `${base.id.slice(0, 8)} (v${base.version})` : `none${missing ? ` — ${missing}` : ''}` };
}
const G = { minPassRate: 0.85, baseline: { alias: 'prod', maxPassRateDrop: 0, noNewFailures: true }, onMissingBaseline: 'pass' };
const show = (label, r) => out(`  ${label}\n    → ${r.verdict} | baseline ${r.baseline}${r.reasons.length ? '\n      - ' + r.reasons.join('\n      - ') : ''}`);
out('\nsuite s1, gate: minPassRate 0.85, no regression vs prod (drop 0, noNewFailures), onMissingBaseline pass');
show('1. v7 (prod = v7), no earlier run, c4 fails', await post('s1', 7, ['c4'], G));
show('2. v7 again, c4 fails (same as baseline)', await post('s1', 7, ['c4'], G));
show('3. v8, c4 + c9 fail', await post('s1', 8, ['c4', 'c9'], G));
show('4. v8, c9 fails, c4 fixed (rate equal to baseline)', await post('s1', 8, ['c9'], G));
await moveAlias(8);
out('  (prod moved 7 → 8)');
show('5. v9, c4 fails (baseline is now v8\'s newest run = 4.)', await post('s1', 9, ['c4'], G));
await moveAlias(9);
out('  (prod moved 8 → 9)');
show('6. v9, no failures (baseline = run 5., its own version, posted BEFORE this run)', await post('s1', 9, [], G));
show('7. suite s2 (no runs), onMissingBaseline pass', await post('s2', 9, [], G));
show('8. suite s3 (no runs), onMissingBaseline fail', await post('s3', 9, [], { ...G, onMissingBaseline: 'fail' }));
show('9. gate alias "canary" that does not exist, onMissingBaseline fail', await post('s1', 9, [], { minPassRate: 0.5, baseline: { alias: 'canary' }, onMissingBaseline: 'fail' }));
show('10. minScores exact 0.95, 1 of 10 cases fails (mean 0.9)', await post('s4', 9, ['c2'], { minScores: { exact: 0.95 } }));
show('11. no gate on the suite', await post('s5', 9, ['c1', 'c2', 'c3'], null));
const stored = (await c.query(`SELECT verdict, verdict_detail->'reasons' r FROM eval_runs WHERE project_id = 'pa' AND suite = 's1' ORDER BY received_at LIMIT 1 OFFSET 2`)).rows[0];
await c.query(`UPDATE eval_suites SET gate = NULL WHERE project_id = 'pa' AND suite = 's1'`);
const after = (await c.query(`SELECT verdict, verdict_detail->'reasons' r FROM eval_runs WHERE project_id = 'pa' AND suite = 's1' ORDER BY received_at LIMIT 1 OFFSET 2`)).rows[0];
out(`\nrun 3.'s stored verdict after the gate is cleared: ${after.verdict} (before ${stored.verdict}); reasons unchanged: ${JSON.stringify(after.r) === JSON.stringify(stored.r)}`);
out(`database ${db} left for the owner's cleanup`);
await c.end(); await admin.end();
