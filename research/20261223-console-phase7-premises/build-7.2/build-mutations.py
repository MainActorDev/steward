#!/usr/bin/env python3
"""Stage 7.2 deliberate-break list (plan §13 "Deliberate breaks" + the chunk A–C additions). Writes mutations.json
next to this file after checking that every `find` matches exactly once in the current tree. Run from anywhere:

    python3 build-mutations.py
"""

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]

API = 'test/agents-api.test.ts'
V1 = 'test/agents-v1.test.ts'
VAL = 'test/agents-validate.test.ts'
READS = 'test/agents-reads.test.ts'
MIG = 'test/migrate-0008.test.ts'
PROB = 'test/problem.test.ts'
FW = 'test/framework-errors.test.ts'
RM = 'test/roles-matrix.test.ts'
A6 = 'test/a6-fixtures.test.ts'
RUNS = 'test/read-runs.test.ts'

S = 'console/server/src/'
MIGF = 'console/server/migrations/0008_agents.sql'
STORE = S + 'agents/store.ts'
RAPI = S + 'agents/routes-api.ts'
RV1 = S + 'agents/routes-v1.ts'
VALF = S + 'agents/validate.ts'
FWF = S + 'http/framework-errors.ts'
POOL = S + 'db/pool.ts'
APP = S + 'app.ts'
RUNSF = S + 'read/runs.ts'
RROUTES = S + 'read/routes.ts'

M = []


def m(id_, name, dw, edits, tests, note=None):
    e = {'id': id_, 'name': name, 'dw': dw, 'edits': [{'file': f, 'find': a, 'replace': b} for f, a, b in edits], 'tests': tests}
    if note:
        e['note'] = note
    M.append(e)


# --- migration 0008 (items 5, 7b, 10)
m('M1', 'immutability trigger dropped from 0008', '5', [(MIGF, "CREATE TRIGGER agent_versions_no_update BEFORE UPDATE ON agent_versions\n  FOR EACH ROW EXECUTE FUNCTION agent_versions_immutable();", "")], [MIG, API])
m('M2', 'created_by_user_id FK with ON DELETE SET NULL', '5/10', [(MIGF, "  created_by_user_id uuid NULL,", "  created_by_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,")], [MIG])
m('M3', 'CHECK on config_bytes put back in 0008', '7b', [(MIGF, "  config_bytes integer NOT NULL,", "  config_bytes integer NOT NULL CHECK (config_bytes <= 65536),")], [MIG, API])

# --- body check (items 7, 7b)
m('V1', 'secret check skipped for params values', '7', [(VALF, "if (typeof v === 'string') { text(v, path, { chars: VERSION_LIMITS.paramStringChars }); strings.push([path, v]); }", "if (typeof v === 'string') { text(v, path, { chars: VERSION_LIMITS.paramStringChars }); }")], [VAL])
m('V2', 'U+0000 / lone surrogate sent to SQL (poison check removed)', '7', [(VALF, "  if (isPoisoned(v)) throw invalid(path, POISON);\n", "")], [VAL, API])
m('V3', 'secret value echoed in the 400', '7', [(VALF, "if (classes.length > 0) found.push(`${path} (${classes.join(', ')})`);", "if (classes.length > 0) found.push(`${path} (${classes.join(', ')}): ${s}`);")], [VAL, API])
m('V4', 'params key named by its text', '7', [(VALF, "    strings.push([`config.params[${i}] (key)`, k]);", "    strings.push([`config.params.${k} (key)`, k]);")], [VAL])
m('V5', 'note limit counted in UTF-16 units (500 emoji refused)', '7b', [(VALF, "if (limit.chars !== undefined && charsOf(v) > limit.chars)", "if (limit.chars !== undefined && v.length > limit.chars)")], [VAL, API])
m('V6', 'byte-limit refusal without the measured size', 'C5', [(VALF, "{ path, bytes, limit });", "{ path, limit });")], [READS])
m('V7', 'SET LOCAL log_parameter_max_length_on_error = 0 removed from the create', '7b', [(STORE, "export async function createVersion(c: PoolClient, v: NewVersion): Promise<CreateOutcome> {\n  await c.query(NO_BIND_LOGGING_SQL);\n", "export async function createVersion(c: PoolClient, v: NewVersion): Promise<CreateOutcome> {\n")], [API])

# --- /v1 route (items 2, 3, 3a, 3b, 3c)
m('R1', 'route registered outside the /v1 scope (no key auth or bucket)', '2', [
    (APP, "    agentsV1Routes(v1, { pool });\n", ""),
    (APP, "  }, { prefix: '/v1' });\n", "  }, { prefix: '/v1' });\n  app.register(async (s) => { agentsV1Routes(s, { pool }); }, { prefix: '/v1' });\n")], [V1])
m('R2', 'ETag from the alias row\'s updated_at (moved back → 200)', '2', [(STORE, "export const ALIAS_HEAD_SQL = 'SELECT version, etag FROM agent_aliases WHERE", "export const ALIAS_HEAD_SQL = 'SELECT version, md5(updated_at::text) AS etag FROM agent_aliases WHERE")], [V1, READS])
m('R3', '304 path selects config', '2', [(STORE, "export const ALIAS_HEAD_SQL = 'SELECT version, etag FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3';", "export const ALIAS_HEAD_SQL = 'SELECT version, etag, (SELECT config FROM agent_versions v WHERE v.project_id = $1 AND v.agent_id = $2 AND v.version = agent_aliases.version) AS config FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3';")], [V1])
m('R4', '304 path joins agent_versions (EXPLAIN shows a second scan)', '2', [(STORE, "export const ALIAS_HEAD_SQL = 'SELECT version, etag FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3';", "export const ALIAS_HEAD_SQL = 'SELECT a.version, a.etag FROM agent_aliases a JOIN agent_versions v ON v.project_id = a.project_id AND v.agent_id = a.agent_id AND v.version = a.version WHERE a.project_id = $1 AND a.agent_id = $2 AND a.alias = $3';")], [V1])
m('R5', 'a move does not refresh the alias etag (moved alias still 304)', '2', [(STORE, "SET version = $4, etag = $5, updated_at", "SET version = $4, etag = coalesce(etag, $5), updated_at")], [API, READS])
m('R6', 'strong-only If-None-Match comparison (weak form → 200)', '2', [(STORE, "const opaque = t.startsWith('W/') ? t.slice(2) : t;", "const opaque = t;")], [V1])
m('R7', 'alias read not scoped to the key\'s project', '3', [(STORE, "'SELECT version, etag FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3'", "'SELECT version, etag FROM agent_aliases WHERE $1::text IS NOT NULL AND agent_id = $2 AND alias = $3 LIMIT 1'")], [V1], note='the /v1 path carries no project id; the realistic form of "project from the path" is a read that ignores the key\'s project')
m('R8', 'no Vary: Authorization', '3b', [(RV1, ".header('vary', 'Authorization')", "")], [V1])
m('R9', 'r1 tag dropped from the ETag formula', '3c', [(STORE, "update(`${ETAG_REPRESENTATION}:${version}:${configSha256}`)", "update(`${version}:${configSha256}`)")], [V1])
m('R10', 'path pattern moved into the route schema (400 instead of 404)', '3', [(RV1, "v1.get('/agents/:agentId/aliases/:alias', async", "v1.get('/agents/:agentId/aliases/:alias', { schema: { params: { type: 'object', properties: { agentId: { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{0,127}$' }, alias: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,31}$' } } } } }, async")], [V1])
m('R11', 'maxParamLength left at 100', '3', [(FWF, "export const MAX_PARAM_LENGTH = 128;", "export const MAX_PARAM_LENGTH = 100;")], [V1, PROB])
m('R12', 'frameworkErrors removed (plain-JSON 414/400)', '3', [(FWF, "  routerOptions: { maxParamLength: MAX_PARAM_LENGTH },\n  frameworkErrors,\n", "  routerOptions: { maxParamLength: MAX_PARAM_LENGTH },\n")], [PROB, FW])
m('R13', 'x-request-id / no-store lines removed from frameworkErrors', '3a', [(FWF, "  reply.header('x-request-id', req.id);\n  if (isApiPath(req.url)) reply.header('cache-control', 'no-store');\n", "")], [PROB, FW])
m('R14', 'unknown framework error code mapped to 400', '3a', [(FWF, "    req.log.error({ code }, 'framework error; request failed');\n    p = new HttpProblem(500, 'INTERNAL', 'internal error');", "    p = new HttpProblem(400, 'INVALID_REQUEST', 'the URL is not valid');")], [FW])
m('R15', '40P01 left unmapped (stub → 500)', '9', [(POOL, " || code === '40P01' /* deadlock */", "")], [FW, API])

# --- create (items 4, 9, 9b, 13)
m('C1', 'max()+1 numbering instead of the counter row', '4', [(STORE, "'UPDATE agents SET next_version = next_version + 1 WHERE project_id = $1 AND agent_id = $2 RETURNING next_version - 1 AS version'", "'SELECT coalesce(max(version), 0) + 1 AS version FROM agent_versions WHERE project_id = $1 AND agent_id = $2'")], [API], note='the advisory lock taken first serialises creates, so numbering stays 1..n; the break is caught by the counter no longer moving (latestVersion)')
m('C2', 'counter bumped outside the transaction (refused create leaves a gap)', '4', [(STORE, ".rows[0]!.version;\n  if (version > AGENT_CAPS.versionsPerAgent)", ".rows[0]!.version;\n  await c.query('COMMIT'); await c.query('BEGIN');\n  if (version > AGENT_CAPS.versionsPerAgent)")], [API])
m('C3', 'advisory lock removed (caps checked without it)', '9', [(STORE, "  await c.query(AGENTS_LOCK_SQL, [v.projectId]);\n", "")], [API])
m('C4', 'agents cap checked before the advisory lock (199 → 201)', '9', [(STORE,
    "  await c.query(AGENTS_LOCK_SQL, [v.projectId]);\n  const exists = (await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2', [v.projectId, v.agentId])).rowCount === 1;\n  if (!exists) {\n    const n = (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM agents WHERE project_id = $1', [v.projectId])).rows[0]!.n;\n    if (n >= AGENT_CAPS.agentsPerProject) return { kind: 'limit', cap: 'agentsPerProject', limit: AGENT_CAPS.agentsPerProject };\n  }\n",
    "  const exists = (await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2', [v.projectId, v.agentId])).rowCount === 1;\n  if (!exists) {\n    const n = (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM agents WHERE project_id = $1', [v.projectId])).rows[0]!.n;\n    if (n >= AGENT_CAPS.agentsPerProject) return { kind: 'limit', cap: 'agentsPerProject', limit: AGENT_CAPS.agentsPerProject };\n  }\n  await new Promise((r) => setTimeout(r, 50));\n  await c.query(AGENTS_LOCK_SQL, [v.projectId]);\n")], [API], note='a 50 ms pause stands for the time between the two statements under load, so the two racing creates both count 199')
m('C5', 'unchanged check before the counter lock (advisory lock removed too, to isolate it)', '9b', [
    (STORE, "  await c.query(AGENTS_LOCK_SQL, [v.projectId]);\n", ""),
    (STORE, "  await c.query('INSERT INTO agents (project_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [v.projectId, v.agentId]);",
     "  const pre = (await c.query<{ config_sha256: string; version: number }>('SELECT config_sha256, version FROM agent_versions WHERE project_id = $1 AND agent_id = $2 ORDER BY version DESC LIMIT 1', [v.projectId, v.agentId])).rows[0];\n  if (pre?.config_sha256 === v.sha256) return { kind: 'unchanged', version: pre.version };\n  await c.query('INSERT INTO agents (project_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [v.projectId, v.agentId]);"),
    (STORE, "    if (newest?.config_sha256 === v.sha256) return { kind: 'unchanged', version: version - 1 };", "    void newest;")], [API], note='with the advisory lock in place every create is serialised and the order is invisible (lock-order pitfall); removing it isolates the counter lock the plan names')
m('C6', '"unchanged" compared through the re-serialised stored jsonb', '13', [(STORE, "'SELECT config_sha256 FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3', [v.projectId, v.agentId, version - 1]", "'SELECT encode(sha256(config::text::bytea), \\'hex\\') AS config_sha256 FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3', [v.projectId, v.agentId, version - 1]")], [API])
m('C7', 'alias ETag recomputed from the stored jsonb', '13', [(STORE, "'SELECT config_sha256 FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3', [m.projectId, m.agentId, m.version]", "'SELECT encode(sha256(config::text::bytea), \\'hex\\') AS config_sha256 FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3', [m.projectId, m.agentId, m.version]")], [API])
m('C8', '23503 not mapped (create racing a project delete → 500)', '9', [(RAPI, "    } catch (err) {\n      if (isFkRace(err)) throw projectNotFound();\n      throw err;\n    }\n    return reply.code(201)", "    } catch (err) {\n      throw err;\n    }\n    return reply.code(201)")], [API])
m('C9', 'aliases cap off by one (21st alias)', '9', [(STORE, "if (n >= AGENT_CAPS.aliasesPerAgent)", "if (n > AGENT_CAPS.aliasesPerAgent)")], [API])
m('C10', 'agents cap off by one (201st agent)', '9', [(STORE, "if (n >= AGENT_CAPS.agentsPerProject)", "if (n > AGENT_CAPS.agentsPerProject)")], [API])
m('C11', 'byte cap off by one direction (>= limit refused only above)', '9', [(STORE, "if (used + v.bytes > AGENT_CAPS.configBytesPerProject)", "if (used > AGENT_CAPS.configBytesPerProject)")], [API])

# --- move (items 6, 8, 9)
m('A1', 'unconditional alias UPDATE (no expectedVersion check)', '6', [
    (STORE, "    if (m.expectedVersion !== cur.version) return { kind: 'conflict', current: cur.version, by: cur.updated_by_label, at: cur.updated_at };\n", ""),
    (STORE, "AND alias = $3 AND version = $7`", "AND alias = $3 AND ($7::int IS NULL OR true)`")], [API])
m('A2', 'history row outside the transaction', '6', [(STORE, "  await c.query(\n    'INSERT INTO agent_alias_moves", "  await c.query('COMMIT'); await c.query('BEGIN');\n  await c.query(\n    'INSERT INTO agent_alias_moves")], [API])
m('A3', 'move audit outside the transaction', '6', [(RAPI, "            await audit(c, actor, {\n              action: 'agent_alias_moved'", "            await c.query('COMMIT'); await c.query('BEGIN');\n            await audit(c, actor, {\n              action: 'agent_alias_moved'")], [API])
m('A4', 'create audit outside the transaction', '6', [(RAPI, "        await audit(c, actor, {\n          action: 'agent_version_created'", "        await c.query('COMMIT'); await c.query('BEGIN');\n        await audit(c, actor, {\n          action: 'agent_version_created'")], [API])
m('A5', 'alias insert before the agents-row FOR UPDATE (r4 W1)', '9', [
    (STORE, "const agent = await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2 FOR UPDATE', [m.projectId, m.agentId]);", "const agent = await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2', [m.projectId, m.agentId]);"),
    (STORE, "    from = null;\n", "    await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2 FOR UPDATE', [m.projectId, m.agentId]);\n    from = null;\n")], [API])
m('A6', 'race loser logged as a warning', '6', [(RAPI, "          case 'conflict': throw new ProblemWith(", "          case 'conflict': req.log.warn({ code: 'ALIAS_MOVED' }, 'alias moved meanwhile'); throw new ProblemWith(")], [API])
m('A7', 'member allowed to move an alias', '8', [(RAPI, "app.put<PL>('/api/projects/:id/agents/:agentId/aliases/:alias', { config: { role: 'admin' } }", "app.put<PL>('/api/projects/:id/agents/:agentId/aliases/:alias', { config: { role: 'member' } }")], [API, RM])
m('A8', 'agent write routes excluded from CSRF', '8', [(APP, "    checkCsrf(req.method, req.headers, publicOrigin);", "    if (!/\\/agents\\//.test(req.url)) checkCsrf(req.method, req.headers, publicOrigin);")], [API])
m('A9', 'SET LOCAL removed from the move only', '7b', [(STORE, "export async function moveAlias(c: PoolClient, m: AliasMove): Promise<MoveOutcome> {\n  await c.query(NO_BIND_LOGGING_SQL);\n", "export async function moveAlias(c: PoolClient, m: AliasMove): Promise<MoveOutcome> {\n")], [API], note='green on the first pass (the raised-setting test failed a version insert only); the missing move case was written first (a failing alias insert binds the mover label), then red')

# --- reads, chunk B extras (items 14, D16, the existing list route)
m('X1', 'versions page without total', '14', [(RAPI, "      total,\n      next: more ?", "      next: more ?")], [API, READS])
m('X2', 'versioned dropped from the released list route', 'B', [(RROUTES, ", versioned: await listVersionedAgents(pool, req.params.id) };", " };")], [API, READS, RUNS])
m('X3', 'VERSION_NOT_FOUND answered as NOT_FOUND', 'B', [(RAPI, "new ProblemWith(404, 'VERSION_NOT_FOUND'", "new ProblemWith(404, 'NOT_FOUND'")], [API])
m('X4', 'alias history cursor not bound to the alias', 'B', [(RAPI, "const f = filterHash({ agentId, alias });", "const f = filterHash({ agentId });")], [API])

# --- chunk C (owner rulings; PROGRESS B-C*)
m('BC1', 'latestCreatedAt/latestCreatedBy dropped from the list', 'C1', [(RAPI, "      latestCreatedAt: iso(a.latest_at), latestCreatedBy: a.latest_by,\n", "")], [READS])
m('BC2', 'E1 read once per version instead of one grouped read', 'C4', [(RAPI, "const runs = await lastRuns(projectId, agentId, page.map((v) => v.version), spanRetentionDays);", "const runs = new Map<number, Date>(); for (const pv of page) for (const [k, d] of await lastRuns(projectId, agentId, [pv.version], spanRetentionDays)) runs.set(k, d);")], [READS])
m('BC3', 'E1 retention bound removed', 'C4', [(RAPI, "          AND started_at >= now() - make_interval(days => $4::int)\n", "          AND $4::int IS NOT NULL\n")], [READS])
m('BC4', 'E1 read not filtered by agent', 'C4', [(RAPI, "AND agent_id = $2 AND agent_version = ANY($3::text[])", "AND $2::text IS NOT NULL AND agent_version = ANY($3::text[])")], [READS])
m('BC5', 'aliasesHeldBefore lists the current holder too', 'C2', [(RAPI, "          AND NOT EXISTS (SELECT 1 FROM agent_aliases a WHERE a.project_id = m.project_id AND a.agent_id = m.agent_id AND a.alias = m.alias AND a.version = $3)\n", "")], [READS])
m('BC6', 'movedBack without the earlier-move bound', 'C3', [(RAPI, "AND e.to_version = m.to_version AND (e.at, e.id) < (m.at, m.id))) AS moved_back", "AND e.to_version = m.to_version)) AS moved_back")], [READS])
m('F5', 'movedBack without the direction condition (forward moves to a held version marked moved back)', 'C3/F5', [(RAPI, "(m.from_version IS NOT NULL AND m.to_version < m.from_version\n               AND EXISTS", "(EXISTS")], [READS])
m('BC7', 'spanRetentionDays missing on the version read', 'C4', [(RAPI, "      lastRunAt: iso(runs.get(n) ?? null), spanRetentionDays,", "      lastRunAt: iso(runs.get(n) ?? null),")], [READS])
m('BC9', 'agentVersion left out of the runs cursor filter hash', '11', [(RUNSF, "q: q.q ?? null, agentVersion: q.agentVersion });", "q: q.q ?? null });")], [READS])
m('BC10', 'agentVersion always in the hash (released cursors refused)', '11', [(RUNSF, "agentVersion: q.agentVersion });", "agentVersion: q.agentVersion ?? null });")], [READS])
m('BC11', 'agentVersion accepted without agent', '11', [(RROUTES, "if (v.agentVersion !== undefined && v.agent === undefined) c.addIssue(", "if (v.agentVersion === '\\u0000never' && v.agent === undefined) c.addIssue(")], [READS])
m('BC12', 'runs list reads the agent id as the version', '12', [(RUNSF, "agentVersion: r.agent_version,", "agentVersion: r.agent_id,")], [A6, READS])
m('BC14', 'runs version filter not applied', '11', [(RUNSF, "  if (q.agentVersion !== undefined) where += ` AND s.agent_version = ${p.add(q.agentVersion)}`;\n", "")], [READS])

# --- added after the 7.3 web build's request (moves `total`, response schemas); saved before they ran
READS_ = READS
m('X5', 'moves total from the page length', 'C7', [(RAPI, "    return {\n      total,\n      moves:", "    void total;\n    return {\n      total: page.length,\n      moves:")], [READS_])
m('X6', 'moves total not scoped to the alias', 'C7', [(RAPI, "FROM agent_alias_moves WHERE project_id = $1 AND agent_id = $2 AND alias = $3', [projectId, agentId, alias])).rows[0]!.n;", "FROM agent_alias_moves WHERE project_id = $1 AND agent_id = $2 AND $3::text IS NOT NULL', [projectId, agentId, alias])).rows[0]!.n;")], [READS_])
m('S1', 'an answer gains a field its schema lacks (schema drift)', 'C8', [(RAPI, "return { alias, version: o.to, moved: true, from: o.from };", "return { alias, version: o.to, moved: true, from: o.from, movedAt: new Date().toISOString() };")], [READS_])
m('S2', 'a schema-typed field changes type (version number sent as a string)', 'C8', [(RAPI, "agentId, version: n, config: v.config,", "agentId, version: String(n) as unknown as number, config: v.config,")], [READS_])


def main():
    for e in M:
        texts = {}
        for ed in e['edits']:
            p = ROOT / ed['file']
            t = texts.get(ed['file'], p.read_text())
            n = t.count(ed['find'])
            assert n == 1, f"{e['id']}: find matches {n} times in {ed['file']}"
            texts[ed['file']] = t.replace(ed['find'], ed['replace'])
    ids = [e['id'] for e in M]
    assert len(ids) == len(set(ids)), 'duplicate ids'
    out = {'stage': '7.2', 'note': 'plan §13 breaks + chunk A–C additions (B-C* = PROGRESS chunk-C list; BC8 is V6, BC13 is R2 on agents-reads). Run by run-breaks.py.', 'mutations': M}
    (HERE / 'mutations.json').write_text(json.dumps(out, indent=1, ensure_ascii=False) + '\n')
    print(f'{len(M)} mutations written; every find matches once')


if __name__ == '__main__':
    main()
