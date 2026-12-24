// p10r4 — r4 (review W15): the CLI's ref rule infers a ref from GitHub only for push / schedule / workflow_dispatch
// (GITHUB_REF), records refs/pull/<n>/merge for pull_request AND pull_request_target (n from GITHUB_EVENT_PATH's
// pull_request.number; GITHUB_REF is the BASE branch under pull_request_target), and records NO ref for
// workflow_run, issue_comment and any other event unless STEWARD_EVAL_GIT_REF is set. GitLab: the MR ref for
// merge_request_event, the branch/tag for push / schedule / web, none otherwise. A run with no ref never becomes a
// baseline (the baseline query requires git_ref = the gate's ref). The rest is p10r3 unchanged (A–N), plus the
// reviewer's rv-p12r3 q2 sequence (P–S) and two no-ref events (T, U). Node 24.24 and 24.12.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}`);

/** the CLI's ref: results file > STEWARD_EVAL_GIT_REF > GitHub > GitLab; null when none */
const GH_BRANCH_EVENTS = new Set(['push', 'schedule', 'workflow_dispatch']);
const GL_BRANCH_SOURCES = new Set(['push', 'schedule', 'web']);
/** the CLI's ref (r4): results file > STEWARD_EVAL_GIT_REF > GitHub by event > GitLab by pipeline source; else null */
function refFromEnv(env, readFile = (p) => readFileSync(p, 'utf8')) {
  if (env.STEWARD_EVAL_GIT_REF) return env.STEWARD_EVAL_GIT_REF;
  if (env.GITHUB_ACTIONS === 'true') {
    const ev = env.GITHUB_EVENT_NAME ?? '';
    if (GH_BRANCH_EVENTS.has(ev)) return env.GITHUB_REF || null;
    if (ev === 'pull_request' || ev === 'pull_request_target') {
      try { const n = JSON.parse(readFile(env.GITHUB_EVENT_PATH)).pull_request?.number; return Number.isInteger(n) && n > 0 ? `refs/pull/${n}/merge` : null; } catch { return null; }
    }
    return null; // workflow_run, issue_comment, merge_group, release, unknown: no ref unless STEWARD_EVAL_GIT_REF
  }
  if (env.GITLAB_CI === 'true') {
    if (env.CI_PIPELINE_SOURCE === 'merge_request_event' && env.CI_MERGE_REQUEST_IID) return `refs/merge-requests/${env.CI_MERGE_REQUEST_IID}/head`;
    if (GL_BRANCH_SOURCES.has(env.CI_PIPELINE_SOURCE ?? '')) {
      if (env.CI_COMMIT_TAG) return `refs/tags/${env.CI_COMMIT_TAG}`;
      if (env.CI_COMMIT_BRANCH) return `refs/heads/${env.CI_COMMIT_BRANCH}`;
    }
    return null;
  }
  return null;
}
const evDir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'p8p10r4-'));
const evFile = (o) => { const p = join(evDir, `${randomUUID()}.json`); writeFileSync(p, JSON.stringify(o)); return p; };
const GH = (name, ref, ev) => ({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: name, GITHUB_REF: ref, ...(ev ? { GITHUB_EVENT_PATH: evFile(ev) } : {}) });
const ENVS = {
  'GitHub push to main': GH('push', 'refs/heads/main'),
  'GitHub schedule (nightly)': GH('schedule', 'refs/heads/main'),
  'GitHub workflow_dispatch': GH('workflow_dispatch', 'refs/heads/main'),
  'GitHub pull_request #12': GH('pull_request', 'refs/pull/12/merge', { pull_request: { number: 12 } }),
  'GitHub pull_request_target #9 (fork)': GH('pull_request_target', 'refs/heads/main', { pull_request: { number: 9 } }),
  'GitHub pull_request_target, no event file': { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request_target', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_PATH: join(evDir, 'missing.json') },
  'GitHub workflow_run': GH('workflow_run', 'refs/heads/main'),
  'GitHub issue_comment': GH('issue_comment', 'refs/heads/main'),
  'GitHub merge_group': GH('merge_group', 'refs/heads/gh-readonly-queue/main/pr-5-abc'),
  'GitHub unknown event': GH('repository_dispatch', 'refs/heads/main'),
  'GitHub issue_comment + override': { ...GH('issue_comment', 'refs/heads/main'), STEWARD_EVAL_GIT_REF: 'refs/pull/4/merge' },
  'GitLab push pipeline': { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'push', CI_COMMIT_BRANCH: 'main' },
  'GitLab schedule': { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'schedule', CI_COMMIT_BRANCH: 'main' },
  'GitLab merge request !7': { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'merge_request_event', CI_MERGE_REQUEST_IID: '7' },
  'GitLab tag push': { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'push', CI_COMMIT_TAG: 'v1.2.0' },
  'GitLab trigger (unknown source)': { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'trigger', CI_COMMIT_BRANCH: 'main' },
  'no CI env': {},
};
out('\nCI env → git.ref (r4):');
for (const [k, e] of Object.entries(ENVS)) out(`  ${k.padEnd(42)} → ${refFromEnv(e)}`);

const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const db = `p8_p10r4_${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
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
const ids = {};
const show = (tag, label, r) => { ids[tag] = r.id; out(`  ${tag}. ${label}\n    → ${r.verdict} [run ${r.id}] | baseline ${r.baseline}${r.reasons.length ? '\n      - ' + r.reasons.join('\n      - ') : ''}`); return r; };
const G = { minPassRate: 0.5, baseline: { alias: 'prod', ref: 'refs/heads/main', maxPassRateDrop: 0, noNewFailures: true }, onMissingBaseline: 'pass' };
const MAIN = 'refs/heads/main';
out('\nsuite r1 (the review\'s rv-p12 setting): gate minPassRate 0.5, no regression vs prod on refs/heads/main; prod = v7');
const res = [];
res.push(['A', 'main', show('A', 'main nightly on v7, all pass (first run)', await post('r1', { version: 7, ref: MAIN }, G))]);
res.push(['B', 'pr', show('B', 'PR-1 (refs/pull/1/merge) on v7 breaks c4, c5', await post('r1', { version: 7, ref: 'refs/pull/1/merge', failing: ['c4', 'c5'] }, G))]);
res.push(['C', 'pr', show('C', 'PR-2 on v7 breaks c4, c5, c6', await post('r1', { version: 7, ref: 'refs/pull/2/merge', failing: ['c4', 'c5', 'c6'] }, G))]);
res.push(['D', 'pr', show('D', 'PR-3 on v7 breaks c4, c5, c6 (rv-p12 passed this one)', await post('r1', { version: 7, ref: 'refs/pull/3/merge', failing: ['c4', 'c5', 'c6'] }, G))]);
res.push(['E', 'main', show('E', 'main nightly on v7, c4 fails (a regression merged)', await post('r1', { version: 7, ref: MAIN, failing: ['c4'] }, G))]);
res.push(['F', 'pr', show('F', 'PR-4 on v7, all pass (baseline stays A: E failed)', await post('r1', { version: 7, ref: MAIN.replace('heads/main', 'pull/4/merge') }, G))]);
res.push(['G', 'main', show('G', 'main nightly on v7, all pass again → the new baseline', await post('r1', { version: 7, ref: MAIN }, G))]);
res.push(['H', 'pr', show('H', 'PR-5 on v7 breaks c9 (baseline G)', await post('r1', { version: 7, ref: 'refs/pull/5/merge', failing: ['c9'] }, G))]);
await c.query(`UPDATE agent_aliases SET version = 8 WHERE project_id = 'pa' AND agent_id = 'writer' AND alias = 'prod'`);
out('  (prod moved 7 → 8)');
show('I', 'PR-6 on v8, all pass: no passing main run on v8 yet → onMissingBaseline pass', await post('r1', { version: 8, ref: 'refs/pull/6/merge' }, G));
show('J', 'run with no agent id under a baseline rule', await post('r1', { agentId: null, version: null, ref: MAIN }, G));
show('K', 'agent id with a typo ("writr")', await post('r1', { agentId: 'writr', version: 8, ref: MAIN }, G));
show('L', 'gate names alias "canary" that does not exist', await post('r1', { version: 8, ref: MAIN }, { ...G, baseline: { ...G.baseline, alias: 'canary' } }));
show('M', 'suite r2, no passing main run, onMissingBaseline fail', await post('r2', { version: 8, ref: 'refs/pull/7/merge' }, { ...G, onMissingBaseline: 'fail' }));
show('N', 'suite r3, no gate', await post('r3', { version: 8, ref: MAIN, failing: ['c1'] }, null));
out('\nsuite q2 (the reviewer\'s rv-p12r3 q2 setting, refs from refFromEnv): gate as above; prod = v8');
const Q = (name) => refFromEnv(ENVS[name]);
show('P', `main push, c4 fails (ref ${Q('GitHub push to main')})`, await post('q2', { version: 8, ref: Q('GitHub push to main'), failing: ['c4'] }, G));
show('Q', `fork PR via pull_request_target, all pass (ref ${Q('GitHub pull_request_target #9 (fork)')})`, await post('q2', { version: 8, ref: Q('GitHub pull_request_target #9 (fork)'), failing: [] }, G));
show('R', 'main schedule, same code as P (c4 fails): baseline must still be P, not Q', await post('q2', { version: 8, ref: Q('GitHub schedule (nightly)'), failing: ['c4'] }, G));
show('S', 'unrelated PR (pull_request #12), c4 fails', await post('q2', { version: 8, ref: Q('GitHub pull_request #12'), failing: ['c4'] }, G));
show('T', `issue_comment-triggered run, all pass (ref ${Q('GitHub issue_comment')})`, await post('q2', { version: 8, ref: Q('GitHub issue_comment'), failing: [] }, G));
show('U', `workflow_run-triggered run, all pass (ref ${Q('GitHub workflow_run')})`, await post('q2', { version: 8, ref: Q('GitHub workflow_run'), failing: [] }, G));
show('V', 'main push again, c4 fails: baseline still P (T, U carry no ref)', await post('q2', { version: 8, ref: Q('GitHub push to main'), failing: ['c4'] }, G));
const asBase = (await c.query(`SELECT count(*) n FROM eval_runs r WHERE project_id = 'pa' AND suite = 'q2' AND (git_ref IS NULL OR git_ref NOT LIKE 'refs/heads/%') AND EXISTS (SELECT 1 FROM eval_runs x WHERE x.project_id = 'pa' AND x.baseline_run_id = r.id)`)).rows[0].n;
out(`\nq2: runs used as a baseline that were not on refs/heads/* (fork PR, no-ref events): ${asBase} (rv-p12r3 on r3: Q became the baseline)`);
const prBad = res.filter(([, kind, r]) => kind === 'pr' && r.verdict === 'pass' && /c[0-9]/.test('') ).length;
const passedWhileBreakingMain = res.filter(([tag, , r]) => ['B', 'C', 'D', 'H'].includes(tag) && r.verdict === 'pass').length;
out(`\nPR runs that passed the no-regression gate while failing cases the main baseline passes: ${passedWhileBreakingMain} (rv-p12 on r2: 1)`);
const stored = (await c.query(`SELECT verdict FROM eval_runs WHERE project_id = 'pa' AND id::text LIKE $1 || '%'`, [ids.D])).rows[0];
out(`run D stored verdict: ${stored.verdict}`);
out(`database ${db} left for the owner's cleanup`);
await c.end(); await admin.end();
