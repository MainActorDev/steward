// rv-p12r3 (reviewer; p10r3 prototype reused up to its scenarios)
// p10r3 — the r3 verdict (D5, D26 as fixed for review W1 and W3), prototype on the real schema (0001–0008 + draft r3)
// with 0008 rows. Baseline = the suite's newest run with verdict 'pass' on the gate's `baseline.ref` (default
// refs/heads/main), on the version the alias points at NOW, for the run's own agent id; found before this run is
// inserted. Resolution errors (no agent id, unknown agent, unknown alias) fail with "gate cannot resolve its baseline";
// `onMissingBaseline` covers only "no passing run yet". Includes the review's rv-p12 scenarios (A–D) and the CLI's
// git.ref-from-CI-env function. Node 24.24 and 24.12.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}`);

/** the CLI's ref: results file > STEWARD_EVAL_GIT_REF > GitHub > GitLab; null when none */
function refFromEnv(env) {
  if (env.STEWARD_EVAL_GIT_REF) return env.STEWARD_EVAL_GIT_REF;
  if (env.GITHUB_REF) return env.GITHUB_REF; // push: refs/heads/<b>; pull_request: refs/pull/<n>/merge; tag: refs/tags/<t>
  if (env.GITLAB_CI) {
    if (env.CI_MERGE_REQUEST_IID) return `refs/merge-requests/${env.CI_MERGE_REQUEST_IID}/head`;
    if (env.CI_COMMIT_TAG) return `refs/tags/${env.CI_COMMIT_TAG}`;
    if (env.CI_COMMIT_BRANCH) return `refs/heads/${env.CI_COMMIT_BRANCH}`;
  }
  return null;
}
out('\nCI env → git.ref:');
for (const [k, e] of Object.entries({
  'GitHub push to main': { GITHUB_REF: 'refs/heads/main' }, 'GitHub pull_request #12': { GITHUB_REF: 'refs/pull/12/merge' },
  'GitLab branch pipeline': { GITLAB_CI: 'true', CI_COMMIT_BRANCH: 'main' }, 'GitLab merge request !7': { GITLAB_CI: 'true', CI_MERGE_REQUEST_IID: '7', CI_COMMIT_BRANCH: 'feature' },
  'GitLab tag': { GITLAB_CI: 'true', CI_COMMIT_TAG: 'v1.2.0' }, 'generic override wins': { STEWARD_EVAL_GIT_REF: 'refs/heads/trunk', GITHUB_REF: 'refs/pull/3/merge' }, 'no CI env': {},
})) out(`  ${k.padEnd(28)} → ${refFromEnv(e)}`);

const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `rv8_p12r3_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
await admin.query(`CREATE DATABASE ${db} OWNER p8_owner`);
const u = new URL(process.env.STEWARD_TEST_PG); u.username = 'p8_owner'; u.pathname = '/' + db;
const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
const MIG = join(REPO, 'console/server/migrations');
for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) await c.query(readFileSync(join(MIG, f), 'utf8'));
await c.query(readFileSync(new URL('./draft-0009-r3.sql', import.meta.url), 'utf8'));
await c.query(`INSERT INTO projects (id, name) VALUES ('pa', 'pa')`);
await c.query(`INSERT INTO agents (project_id, agent_id, next_version) VALUES ('pa', 'writer', 10)`);
for (const v of [7, 8]) await c.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ('pa', 'writer', $1, '{}', $2, 2, 't')`, [v, createHash('sha256').update(String(v)).digest('hex')]);
await c.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, etag, updated_by_label) VALUES ('pa', 'writer', 'prod', 7, $1, 't')`, ['0'.repeat(32)]);

const r3 = (n) => Math.round(n * 1000) / 1000;
async function resolveBaseline(suite, gate, agentId) {
  const b = gate.baseline; const ref = b.ref ?? 'refs/heads/main';
  if (!agentId) return { error: 'the run has no agent id' };
  if (!(await c.query(`SELECT 1 FROM agents WHERE project_id = 'pa' AND agent_id = $1`, [agentId])).rows[0]) return { error: `agent ${agentId} not found` };
  const al = (await c.query(`SELECT version FROM agent_aliases WHERE project_id = 'pa' AND agent_id = $1 AND alias = $2`, [agentId, b.alias])).rows[0];
  if (!al) return { error: `alias ${b.alias} not found on agent ${agentId}` };
  const row = (await c.query(`SELECT id, cases, passed FROM eval_runs WHERE project_id = 'pa' AND suite = $1 AND agent_id = $2 AND agent_version = $3 AND git_ref = $4 AND verdict = 'pass' ORDER BY received_at DESC, id DESC LIMIT 1`, [suite, agentId, String(al.version), ref])).rows[0];
  if (!row) return { missing: `no passing run of ${suite} on ${ref} for ${b.alias} (v${al.version})` };
  const passing = new Set((await c.query(`SELECT case_id FROM eval_results WHERE project_id = 'pa' AND run_id = $1 AND pass`, [row.id])).rows.map((r) => r.case_id));
  return { base: { id: row.id, version: al.version, ref, rate: row.passed / row.cases, passing } };
}
function verdict(gate, cases, res) {
  if (!gate) return { verdict: 'none', reasons: [] };
  const reasons = []; const rate = cases.filter((x) => x.pass).length / cases.length;
  if (gate.minPassRate !== undefined && rate < gate.minPassRate) reasons.push(`pass rate ${r3(rate)} < ${gate.minPassRate}`);
  if (gate.baseline) {
    if (res.error) reasons.push(`gate cannot resolve its baseline: ${res.error}`);
    else if (res.missing) { if ((gate.onMissingBaseline ?? 'pass') === 'fail') reasons.push(`no baseline: ${res.missing}`); }
    else {
      const { base } = res; const drop = base.rate - rate;
      if (drop > (gate.baseline.maxPassRateDrop ?? 0) + 1e-9) reasons.push(`pass rate ${r3(rate)} is ${r3(drop)} below ${gate.baseline.alias} (v${base.version}) on ${base.ref}, run ${base.id.slice(0, 8)} (${r3(base.rate)})`);
      if (gate.baseline.noNewFailures) {
        const newly = cases.filter((x) => !x.pass && base.passing.has(x.id)).map((x) => x.id);
        if (newly.length) reasons.push(`${newly.length} ${newly.length === 1 ? 'case passes' : 'cases pass'} on ${base.ref} and ${newly.length === 1 ? 'fails' : 'fail'} here: ${newly.slice(0, 20).join(', ')}${newly.length > 20 ? ` and ${newly.length - 20} more` : ''}`);
      }
    }
  }
  return { verdict: reasons.length ? 'fail' : 'pass', reasons };
}
async function post(suite, { agentId = 'writer', version, ref, failing = [] }, gate) {
  const cases = Array.from({ length: 10 }, (_, i) => ({ id: `c${i + 1}`, pass: !failing.includes(`c${i + 1}`) }));
  await c.query('BEGIN');
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1, 0))`, ['pa']);
  await c.query(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag) VALUES ('pa', $1, $2::jsonb, md5(coalesce($2::jsonb::text, 'null'))) ON CONFLICT (project_id, suite) DO UPDATE SET gate = EXCLUDED.gate, gate_etag = EXCLUDED.gate_etag`, [suite, gate]);
  const res = gate?.baseline ? await resolveBaseline(suite, gate, agentId) : {};
  const v = verdict(gate, cases, res);
  const id = (await c.query(`INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, agent_id, agent_version, git_ref, cases, passed, verdict, verdict_detail, baseline_run_id, received_at)
    VALUES ('pa', $1, $2, $3, $4, $5, $6, 10, $7, $8, $9, $10, clock_timestamp()) RETURNING id`,
    [suite, randomUUID(), '0'.repeat(64), agentId, version == null ? null : String(version), ref, cases.filter((x) => x.pass).length, v.verdict, { gate, reasons: v.reasons }, res.base?.id ?? null])).rows[0].id;
  await c.query(`INSERT INTO eval_results (project_id, run_id, case_id, pass) SELECT 'pa', $1, x.id, x.pass FROM unnest($2::text[], $3::bool[]) x(id, pass)`, [id, cases.map((x) => x.id), cases.map((x) => x.pass)]);
  await c.query('COMMIT');
  return { id: id.slice(0, 8), ...v, baseline: res.base ? `${res.base.id.slice(0, 8)} (v${res.base.version}, ${res.base.ref})` : res.error ? 'unresolvable' : `none${res.missing ? ` — ${res.missing}` : ''}` };
}

// rv-p12r3 part 2 (reviewer): the review's rv-p12 broken-PR case against r3's rule, plus a GitHub pull_request_target
// PR (the usual way a public repo gives fork PRs the secret an eval post needs): GITHUB_REF is the BASE branch there.
const MAIN = 'refs/heads/main';
const G = { minPassRate: 0.5, baseline: { alias: 'prod', ref: MAIN, maxPassRateDrop: 0, noNewFailures: true }, onMissingBaseline: 'pass' };
const show = (tag, label, r) => { out(`  ${tag}. ${label}\n    → ${r.verdict} [run ${r.id}] | baseline ${r.baseline}${r.reasons.length ? '\n      - ' + r.reasons.join('\n      - ') : ''}`); return r; };
out('\nrv-p12 (broken PRs on prod\'s version), r3 rule, suite q1:');
show('A', 'main nightly v7, all pass', await post('q1', { version: 7, ref: refFromEnv({ GITHUB_REF: MAIN }) }, G));
show('B', 'PR-1 breaks c4, c5', await post('q1', { version: 7, ref: refFromEnv({ GITHUB_REF: 'refs/pull/1/merge' }), failing: ['c4', 'c5'] }, G));
show('C', 'PR-2 breaks c4, c5, c6', await post('q1', { version: 7, ref: refFromEnv({ GITHUB_REF: 'refs/pull/2/merge' }), failing: ['c4', 'c5', 'c6'] }, G));
show('D', 'PR-3 breaks c4, c5, c6 (passed on r2)', await post('q1', { version: 7, ref: refFromEnv({ GITHUB_REF: 'refs/pull/3/merge' }), failing: ['c4', 'c5', 'c6'] }, G));

const PRT = { GITHUB_EVENT_NAME: 'pull_request_target', GITHUB_REF: MAIN, GITHUB_HEAD_REF: 'fork-feature', GITHUB_BASE_REF: 'main' };
out(`\npull_request_target env → git.ref: ${refFromEnv(PRT)}`);
out('suite q2: main fails c4 (known), a fork PR via pull_request_target fixes c4 and is never merged:');
show('P', 'main nightly v7, c4 fails', await post('q2', { version: 7, ref: refFromEnv({ GITHUB_REF: MAIN }), failing: ['c4'] }, G));
show('Q', 'fork PR (pull_request_target) v7, all pass', await post('q2', { version: 7, ref: refFromEnv(PRT) }, G));
show('R', 'main nightly v7, same code as P (c4 fails)', await post('q2', { version: 7, ref: refFromEnv({ GITHUB_REF: MAIN }), failing: ['c4'] }, G));
show('S', 'an unrelated PR v7, c4 fails as on main', await post('q2', { version: 7, ref: refFromEnv({ GITHUB_REF: 'refs/pull/9/merge' }), failing: ['c4'] }, G));
out(`database ${db} left for the owner's cleanup`);
await c.end(); await admin.end();
