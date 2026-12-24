#!/usr/bin/env python3
"""Stage 8.2 break round: writes mutations.json (plan §13 stage-8.2 deliberate breaks + the chunk A–E additions).
Each entry: id, name, dw (the Done-when item it breaks), edits [{file, find, replace}] (each `find` must match once),
tests (the covering files), expect (the NAMED tests that must fail; red only when one of them is among the failures)."""
import json
from pathlib import Path

S = 'console/server/'
M = []


def m(i, name, dw, edits, tests, expect):
    M.append({'id': i, 'name': name, 'dw': dw, 'edits': [{'file': f, 'find': a, 'replace': b} for f, a, b in edits],
              'tests': tests, 'expect': expect})


STORE, V1, GATES, VERDICT = S + 'src/evals/store.ts', S + 'src/evals/routes-v1.ts', S + 'src/evals/gates.ts', S + 'src/evals/verdict.ts'
m('B02a', 'case cap off by one (1,001 accepted)', '2', [('src/console/eval-contract.ts', 'if (b.cases.length > EVAL_MAX_CASES)', 'if (b.cases.length > EVAL_MAX_CASES + 1)')],
  ['test/evals-validate.test.ts', 'test/evals-v1.test.ts'], ['case', 'cap', '1,000', '1000', 'p5'])
# r2: the first form (`evalsV1Routes(app, …)` inside the /v1 plugin) was an equivalent mutant — avvio parents a register
# call made while a plugin loads to that plugin, so the route kept the /v1 prefix and hooks; it stayed green for that reason
m('B02b', 'post route outside the /v1 scope (no key auth, no bucket)', '2', [(S + 'src/app.ts', "    evalsV1Routes(v1, { pool, publicUrl: config.publicUrl, ...(deps.evalHooks ? { hooks: deps.evalHooks } : {}) });\n  }, { prefix: '/v1' });", "  }, { prefix: '/v1' });\n  app.register(async (x) => { evalsV1Routes(x, { pool, publicUrl: config.publicUrl, ...(deps.evalHooks ? { hooks: deps.evalHooks } : {}) }); }, { prefix: '/v1' });")],
  ['test/evals-v1.test.ts'], ['D14', '8.1 post.json'])
m('B03a', 'no evals: advisory lock in the post', '3, 6', [(STORE, "    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1::text, 0))`, [projectId]);\n    await o.hooks?.afterLock?.(c);", '    await o.hooks?.afterLock?.(c);')],
  ['test/evals-v1.test.ts'], ['20 concurrent posts', 'suite cap', 'runs per UTC day'])
m('B03b', 'replay hash over re-serialised JSON, not the raw bytes', '3', [(V1, ".update(req.evalRawBody!)", ".update(JSON.stringify(req.body))")],
  ['test/evals-v1.test.ts'], ['D3:'])
m('B03c', 'runKey mismatch answered as a replay', '3', [(STORE, 'if (prior.body_sha256 !== o.bodySha256) throw', "if (prior.body_sha256 === 'never') throw")],
  ['test/evals-v1.test.ts'], ['D3:'])
m('B04a', 'verdict ignores minPassRate', '4', [(VERDICT, 'rate + EPS < gate.minPassRate', 'rate + EPS < 0')],
  ['test/evals-verdict.test.ts', 'test/evals-v1.test.ts'], ['minPassRate', 'p10-2'])
m('B04b', 'baseline from the newest run of any version', '4, 13', [(STORE, 'AND agent_version = $4 AND git_ref', 'AND $4::text IS NOT NULL AND git_ref')],
  ['test/evals-v1.test.ts'], ['p10-4', 'p10-5'])
m('B05', 'immutability trigger on eval_runs dropped', '5, 4', [(S + 'migrations/0009_evals.sql', 'CREATE TRIGGER eval_runs_no_update BEFORE UPDATE ON eval_runs\n  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION eval_rows_immutable();\n', '')],
  ['test/migrate-0009.test.ts'], ['changing UPDATE'])
m('B06', 'per-day cap off by one', '6', [(STORE, 'if (today >= MAX_RUNS_PER_DAY)', 'if (today > MAX_RUNS_PER_DAY)')],
  ['test/evals-v1.test.ts'], ['runs per UTC day'])
m('B07a', 'SET LOCAL log_parameter_max_length_on_error removed from the post', '7, 26', [(STORE, "  return tx(pool, async (c) => {\n    await c.query('SET LOCAL log_parameter_max_length_on_error = 0');\n", '  return tx(pool, async (c) => {\n')],
  ['test/evals-v1.test.ts'], ['raised log_parameter_max_length_on_error'])
m('B07b', 'CHECK on detail', '7', [(S + 'migrations/0009_evals.sql', '  metric text,\n  detail text,\n', '  metric text,\n  detail text CHECK (length(detail) < 5000),\n')],
  ['test/migrate-0009.test.ts'], ['D18: CHECKs only on identifiers'])
m('B08a', 'secret value echoed in EVAL_SECRET', '8', [('src/console/eval-contract.ts', "`${path} looks like a secret (${m.cls}); identifiers must not hold secrets`", "`${path} looks like a secret (${m.cls}: ${v}); identifiers must not hold secrets`")],
  ['test/evals-compat.test.ts', 'test/evals-validate.test.ts'], ['D9', 'secret'])
m('B08b', 'detail text not redacted by the server', '8', [(S + 'src/evals/validate.ts', 'const r = redactBuiltins(s);', 'const r = { text: s, redactions: 0 };')],
  ['test/evals-compat.test.ts', 'test/evals-validate.test.ts'], ['D9', 'redact'])
m('B09a', 'a member sets a gate', '9', [(GATES, "app.put<PS>('/api/projects/:id/evals/:suite/gate', { config: { role: 'admin' } }", "app.put<PS>('/api/projects/:id/evals/:suite/gate', { config: { role: 'member' } }")],
  ['test/evals-gates.test.ts', 'test/roles-matrix.test.ts'], ['GATE_INVALID names the field', 'role matrix', 'roles'])
m('B09b', 'gate write outside CSRF', '9', [(S + 'src/app.ts', 'checkCsrf(req.method, req.headers, publicOrigin);', "checkCsrf(req.method === 'PUT' ? 'GET' : req.method, req.headers, publicOrigin);")],
  ['test/evals-gates.test.ts'], ['CSRF'])
m('B09c', 'a gate change writes no audit row', '9', [(GATES, "      await audit(c, a, { action: 'eval_gate_changed', targetType: 'eval_suite', targetId: `${id}/${suite}`, detail: { projectId: id, suite, from: s.gate ?? null, to: gate }, requestId: req.id });\n", '')],
  ['test/evals-gates.test.ts'], ['changing:', 'audit'])
# r2: the first form only renamed the class key (the class still ran: an equivalent mutant)
m('B10a', 'case details left out of retention', '10', [(S + 'src/jobs/retention.ts', 'JOIN projects p ON p.id = d.project_id\n    WHERE d.received_at <', 'JOIN projects p ON p.id = d.project_id\n    WHERE false AND d.received_at <')],
  ['test/evals-gates.test.ts'], ['retention'])
m('B10b', 'project delete by cascade only (runs not queued)', '10, 18', [(S + 'src/projects/projects.ts', "  await c.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT project_id, id, cases FROM eval_runs WHERE project_id = $1 ON CONFLICT DO NOTHING`, [id]);\n", '')],
  ['test/evals-gates.test.ts'], ['project delete queues'])
m('B11', 'the migrator applies down files', '11, 22', [(S + 'src/db/migrate.ts', "if (!f.endsWith('.sql') || f.endsWith(DOWN_SUFFIX)) continue;", "if (!f.endsWith('.sql')) continue;")],
  ['test/migrate-0009.test.ts'], ['listMigrations never lists a down file'])
m('B11b', 'the migration set stops at 0008 (pin not moved to 9)', '11', [(S + 'src/db/migrate.ts', "    const id = Number(m[1]);\n", "    const id = Number(m[1]);\n    if (id === 9) continue;\n")],
  ['test/migrate-0009.test.ts'], ['the real set ends at 0009', 'listMigrations'])
m('B12', 'gate PUT accepted without If-Match', '12', [(GATES, "if (ifMatch === undefined) throw new HttpProblem(428, 'PRECONDITION_REQUIRED', 'changing a gate needs If-Match with the gate ETag you loaded');\n      if (!listMatches(ifMatch, s.gate_etag))", 'if (ifMatch !== undefined && !listMatches(ifMatch, s.gate_etag))')],
  ['test/evals-gates.test.ts'], ['changing: no If-Match'])
m('B13', 'newly failing cases never computed', '13, 4', [(VERDICT, 'newlyFailing = run.failing.filter((id) => base.passing.has(id));', 'newlyFailing = [];')],
  ['test/evals-v1.test.ts', 'test/evals-verdict.test.ts'], ['p10-3', 'p10'])
m('B14', 'runStored counts any span kind', '14', [(S + 'src/evals/routes-api.ts', "span_id = ANY($2::text[]) AND kind = 'run'`", 'span_id = ANY($2::text[])`')],
  ['test/evals-reads.test.ts'], ['cases:'])
m('B15a', 'baseline from any ref', '15', [(STORE, 'AND git_ref = $5 AND verdict', 'AND $5::text IS NOT NULL AND verdict')],
  ['test/evals-v1.test.ts'], ['C and D', 'B PR', 'H PR', 'W15', 'F PR'])
m('B15b', 'baseline includes failed runs', '15', [(STORE, "AND git_ref = $5 AND verdict = 'pass'", 'AND git_ref = $5 AND true')],
  ['test/evals-v1.test.ts'], ['C and D', 'E main'])
m('B16', 'an unresolvable baseline passes', '16', [(VERDICT, "if (base.kind === 'unresolvable' || base.kind === 'none') {\n      fails.push(", "if (base.kind === 'unresolvable' || base.kind === 'none') {\n      void (")],
  ['test/evals-v1.test.ts', 'test/evals-verdict.test.ts'], ['p10-7', 'W3'])
m('B17', 'ingest key accepted on /v1/evals', '17', [(V1, "config: { keyScope: 'evals' }", 'config: {}')],
  ['test/evals-v1.test.ts', 'test/evals-key-scope.test.ts'], ['D14', 'refuses an ingest key'])
m('B18a', 'delete preview counts case rows with count(*)', '18', [(S + 'src/projects/projects.ts', "new Set(['eval_results', 'eval_case_details', 'eval_purge_runs'])", "new Set(['eval_purge_runs'])")],
  ['test/migrate-0009.test.ts'], ['D10: projectRowCounts'])
m('B18b', 'case rows deleted in the project delete request', '18', [(S + 'src/projects/projects.ts', "  await c.query('DELETE FROM projects WHERE id = $1', [id]);\n}", "  await c.query('DELETE FROM eval_results WHERE project_id = $1', [id]);\n  await c.query('DELETE FROM projects WHERE id = $1', [id]);\n}")],
  ['test/evals-gates.test.ts'], ['project delete queues'])
m('B18c', 'purge batch unbounded', '18', [(S + 'src/jobs/eval-purge.ts', '[o.batchRuns ?? BATCH_RUNS]', '[1e9]')],
  ['test/evals-gates.test.ts'], ['25 runs per transaction'])
m('B19', 'suite created without If-None-Match', '19', [(GATES, "if (ifNone === undefined || ifNone.trim() !== '*') {", 'if (false) {')],
  ['test/evals-gates.test.ts'], ['creating a suite'])
m('B20', 'trace link to a project the viewer cannot read', '20', [(S + 'src/evals/routes-api.ts', 'const traceProject = traceProjectId === p.id ? p : await canReadProject(pool, traceProjectId);', 'const traceProject = traceProjectId === p.id ? p : ({ ...p, id: traceProjectId });')],
  ['test/evals-reads.test.ts'], ['D28'])
m('B21a', 'runs list shows eval runs by default', '21', [(S + 'src/read/runs.ts', "  if (!q.includeEval) where += ` AND ${notEval('s')}`;", '')],
  ['test/evals-hidden.test.ts'], ['runs: eval runs hidden', 'W17'])
m('B21b', 'error groups show eval spans by default', '21', [(S + 'src/read/errors.ts', "const prod = (a: string): string => (includeEval ? '' : ` AND ${notEval(a)}`);", "const prod = (_a: string): string => '';")],
  ['test/evals-hidden.test.ts'], ['errors:'])
m('B22a', 'down without the dump', '22', [(S + 'src/db/migrate-down.ts', 'if (!o.noDump && !target) throw', 'if (false) throw')],
  ['test/migrate-down.test.ts'], ['DUMP_REQUIRED'])
m('B22b', 'down file leaves the evals key-scope CHECK', '22', [(S + 'migrations/0009_evals.down.sql', "ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check;\nALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest'));\n", '')],
  ['test/migrate-down.test.ts'], ['0008 vs 0009 up then down'])
m('B23', 'down while a presence client is connected', '23', [(S + 'src/db/migrate-down.ts', 'if (!free || sessions.length > 0) {', 'if (false) {')],
  ['test/migrate-down.test.ts'], ['presence client holding', 'CONSOLE_RUNNING'])
m('B24', 'down dump named pre-down-* (never pruned)', '24', [(S + 'src/db/migrate-down.ts', 'preMigrationName(from, o.target, o.now ?? new Date())', '`pre-down-${Date.now()}.dump`')],
  ['test/migrate-down.test.ts'], ['dump first'])
m('B25a', 'default list without the index predicate text', '25', [(S + 'src/read/sql.ts', "`(${a}.session_id IS NULL OR ${a}.session_id NOT LIKE 'eval:%')`", "`(${a}.session_id IS NULL OR NOT (${a}.session_id LIKE 'eval:%'))`")],
  ['test/evals-hidden.test.ts', 'test/migrate-0009.test.ts'], ['W17', 'D24: the default runs predicate'])
m('B25b', 'uncapped hidden count', '25', [(S + 'src/read/runs.ts', '      LIMIT ${HIDDEN_EVAL_CAP + 1}) x`, [...values, from, to]);', '      ) x`, [...values, from, to]);'),
                                       (S + 'src/read/runs.ts', 'return { count: Math.min(c, HIDDEN_EVAL_CAP), capped: c > HIDDEN_EVAL_CAP };', 'return { count: c, capped: false };')],
  ['test/evals-hidden.test.ts'], ['capped'])
m('B27', 'includeEval=false hashed into the cursor', '27', [(S + 'src/read/runs.ts', 'includeEval: q.includeEval ? true : undefined', 'includeEval: q.includeEval ? true : false')],
  ['test/evals-hidden.test.ts'], ['W20a'])
m('B28', 'delete preview counts the purge queue by project id', '28', [(S + 'src/projects/projects.ts', "'SELECT coalesce(sum(cases), 0)::bigint AS n FROM eval_runs WHERE project_id = $1'", "'SELECT (coalesce((SELECT sum(cases) FROM eval_runs WHERE project_id = $1), 0) + coalesce((SELECT sum(cases) FROM eval_purge_runs WHERE project_id = $1), 0))::bigint AS n'")],
  ['test/evals-gates.test.ts'], ['project delete queues'])
# chunk A–E additions
m('BA1', 'E8 shows PR-ref runs', 'E8', [(S + 'src/agents/routes-api.ts', 'AND r.agent_version = v.version AND r.git_ref = b.ref', 'AND r.agent_version = v.version AND b.ref IS NOT NULL')],
  ['test/evals-e8.test.ts'], ['versions list rows'])
m('BA2', 'Test this gate judges a run against itself / later runs', 'E2', [(GATES, '{ at: r.received_at, id: r.id }', 'null')],
  ['test/evals-gates.test.ts'], ['baselines are judged as of each run'])
m('BA3', 'gate and suite writes without the evals: lock', 'D17', [(GATES, "  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1::text, 0))`, [projectId]);\n};", '};')],
  ['test/evals-gates.test.ts'], ['race:'])
m('BA4', 'purge waits on locked queue rows (no SKIP LOCKED)', 'D10', [(S + 'src/jobs/eval-purge.ts', 'LIMIT $1 FOR UPDATE SKIP LOCKED`', 'LIMIT $1 FOR UPDATE`')],
  ['test/evals-gates.test.ts'], ['SKIP LOCKED', '25 runs per transaction'])
m('BA5', 'purge lastError never cleared', '31', [(S + 'src/jobs/eval-purge.ts', '      lastError = null;\n', '')],
  ['test/evals-gates.test.ts'], ['ruling on 31'])
m('BA6', 'GATE_INVALID echoes key names in its path', '§15', [(GATES, "for (const p of i.path) { if (typeof p === 'string' && GATE_FIELDS.has(p)) parts.push(p); else break; }", 'for (const p of i.path) parts.push(String(p));')],
  ['test/evals-gates.test.ts'], ['answers never echo'])
m('BA7', 'answer url built from the request Host', 'ruling 11', [(V1, 'publicUrl: deps.publicUrl', 'publicUrl: `http://${req.headers.host}`')],
  ['test/evals-v1.test.ts'], ['ruling 11'])
m('BA8', 'suite delete accepted without If-Match', 'D27', [(GATES, "if (ifMatch === undefined) throw new HttpProblem(428, 'PRECONDITION_REQUIRED', 'deleting a suite needs If-Match with the gate ETag you loaded');\n      if (!listMatches(ifMatch, s.gate_etag))", 'if (ifMatch !== undefined && !listMatches(ifMatch, s.gate_etag))')],
  ['test/evals-gates.test.ts'], ['preview { runs, approxCases }'])
m('BA9', 'version detail refuses unknown query parameters again', 'ruling 21', [(S + 'src/agents/routes-api.ts', "const includeEval = (req.query as Record<string, unknown> | undefined)?.['includeEval'] === '1';", "if (Object.keys((req.query as object) ?? {}).some((k) => k !== 'includeEval')) throw new HttpProblem(400, 'INVALID_QUERY', 'unknown parameter');\n    const includeEval = (req.query as Record<string, unknown> | undefined)?.['includeEval'] === '1';")],
  ['test/evals-hidden.test.ts'], ["version"])
# owner-approved sketch additions G1–G4 (stage 8.3 rulings, built on the server branch)
API = S + 'src/evals/routes-api.ts'
m('BG1', 'baseline time read from the run itself, not its baseline run', 'G1, G2', [(API, 'b.id = eval_runs.baseline_run_id) AS baseline_received_at', 'b.id = eval_runs.id) AS baseline_received_at')],
  ['test/evals-reads.test.ts'], ['the run answer'])
m('BG2', 'aliasVersion not answered', 'G3', [(API, 'aliasVersion: d.aliasVersion ?? null,', 'aliasVersion: null,')],
  ['test/evals-reads.test.ts'], ['the run answer'])
m('BG3', 'runs filter ignores the version', 'G4', [(API, '$3::int))\n      AND ($4::text IS NULL OR agent_id = $4) AND ($5::text IS NULL OR agent_version = $5)', '$3::int))\n      AND ($4::text IS NULL OR agent_id = $4) AND ($5::text IS NULL OR true)')],
  ['test/evals-reads.test.ts'], ['runs filters'])
m('BG4', 'runs total counts the unfiltered suite', 'G4', [(API, 'const total = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM eval_runs WHERE ${where}`, filt)', 'const total = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM eval_runs WHERE project_id = $1 AND suite = $2`, [p.id, suite])')],
  ['test/evals-reads.test.ts'], ['runs filters'])
m('BG5', 'runs filters left out of the cursor hash', 'G4', [(API, 'filterHash({ suite, ...(q.range ? { range: q.range } : {}), ...(q.agent ? { agent: q.agent } : {}), ...(q.version ? { version: q.version } : {}) })', 'filterHash({ suite })')],
  ['test/evals-reads.test.ts'], ['runs filters'])
m('BG6', 'runs limit ignored', 'G4', [(API, 'const limit = q.limit ?? RUNS_PAGE;', 'const limit = RUNS_PAGE;')],
  ['test/evals-reads.test.ts'], ['runs filters'])
# owner ruling G5 (8.3): the eval-run count in both states
m('BG7', 'runs: no eval count while eval runs are included', 'G5', [(S + 'src/read/runs.ts', 'const evalRuns = { ...(await hiddenEvalCount(', 'const evalRuns = q.includeEval ? { count: 0, capped: false, included: true } : { ...(await hiddenEvalCount(')],
  ['test/evals-hidden.test.ts'], ['runs: eval runs hidden', 'capped'])
m('BG8', 'errors: the count says hidden while included', 'G5', [(S + 'src/read/errors.ts', 'capped: evalN > HIDDEN_EVAL_CAP, included: includeEval },', 'capped: evalN > HIDDEN_EVAL_CAP, included: false },')],
  ['test/evals-hidden.test.ts'], ['errors:'])

m('BG9', 'a reason text drifts from the contract fixture (owner ruling: the design\'s wording)', 'G7', [(S + 'src/evals/verdict.ts', "fails.push(`${n} ${plural(n, 'case fails', 'cases fail')} that passed on the baseline`);", "fails.push(`${n} ${plural(n, 'case fails', 'cases fail')} that passed on prod`);")],
  ['test/evals-verdict.test.ts', 'test/evals-gates.test.ts'], ['the contract answer', 'byte-identical'])

m('BG10', 'Test this gate compares times through a JS Date (a same-millisecond baseline vanishes)', 'G7', [(S + 'src/evals/gates.ts', "r.agent_id, { id: r.id });", "r.agent_id, { id: r.id, at: r.received_at } as { id: string });"), (S + 'src/evals/store.ts', "(SELECT j.received_at, j.id FROM eval_runs j WHERE j.project_id = $1 AND j.id = $6::uuid))", "(date_trunc('milliseconds', (SELECT j.received_at FROM eval_runs j WHERE j.project_id = $1 AND j.id = $6::uuid)), $6::uuid))")],
  ['test/evals-gates.test.ts'], ['same millisecond'])

m('BG11', 'the undrawn missing-score reason drifts from the drawn score line\'s shape', 'G7', [(S + 'src/evals/verdict.ts', "fails.push(`${name} mean: no case reports this score (minimum ${two(min)})`);", "fails.push(`${name}: no case carries this score (the gate needs a mean of ${two(min)})`);")],
  ['test/evals-verdict.test.ts'], ['a score no case carries'])

Path(__file__).with_name('mutations.json').write_text(json.dumps({'stage': '8.2', 'note': 'plan §13 stage-8.2 breaks (items 2–28) + chunk A–E additions (BA*) + the 8.3 owner-approved sketch additions G1–G5, G7 (BG*). Run by run-breaks.py; red only when an expected NAMED test fails.', 'mutations': M}, indent=1, ensure_ascii=False) + '\n')
print(len(M), 'mutations')
