/** `/api` agent routes (phase-7 plan §6.4, §10, D5, D7, D14, D15, D18, D21). Members read; admins create versions and
 *  move aliases (C4), both under the global CSRF hook and audited in the same transaction as the change. Path parts
 *  (`:agentId`, `:alias`, `:version`) are checked here like the `/v1` route (a malformed part → 404, no SQL).
 *  - `GET  /api/projects/:id/agents` (released in phase 3, `read/routes.ts`) gains `versioned`: `listVersionedAgents`.
 *  - `GET  /api/projects/:id/agents/:agentId?before=&limit=` — the agent, its aliases and a page of versions, newest
 *    first, with `total` (the full count) and `next` (the `before` for the next page).
 *  - `GET  /api/projects/:id/agents/:agentId/versions/:version` — one version with its config.
 *  - `POST /api/projects/:id/agents/:agentId/versions` `{ config, note? }` → `201 { version }`; creates the agent on
 *    first use. The body is checked in full before any SQL (`validate.ts`); §6.4's statement order is `createVersion`'s.
 *  - `PUT  /api/projects/:id/agents/:agentId/aliases/:alias` `{ version, expectedVersion }` → `200` (moved or already
 *    there) / `409 ALIAS_MOVED { current, by, at }` / `404` / `409 AGENT_LIMIT`; §6.4's order is `moveAlias`'s.
 *  - `GET  /api/projects/:id/agents/:agentId/aliases/:alias/moves?cursor=&limit=` — the alias history (keyset).
 *  A write that races a project delete fails `23503` on the agents → projects FK → `404 NOT_FOUND` (V8). A race loser
 *  (409) is an answer, not an error: nothing is logged for it. */

import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { actorOf } from '../accounts/routes.ts';
import { audit } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem, ProblemWith } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { getProject } from '../projects/projects.ts';
import { decodeCursor, encodeCursor, filterHash } from '../read/cursor.ts';
import { AGENT_ID_RE, ALIAS_RE, createVersion, moveAlias, type CreateOutcome } from './store.ts';
import { validateVersionBody } from './validate.ts';

export interface VersionedAgent {
  agentId: string; latestVersion: number | null; createdAt: string; lastChangeAt: string; lastChangeBy: string | null;
  /** the latest version's creation (the 7.0 sketch's "Last change" and agent header) */
  latestCreatedAt: string | null; latestCreatedBy: string | null;
  aliases: Array<{ alias: string; version: number; movedAt: string; movedBy: string }>;
}

const VERSION_RE = /^[1-9][0-9]{0,6}$/;
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

const agentNotFound = (): HttpProblem => new HttpProblem(404, 'AGENT_NOT_FOUND', 'no such agent in this project');
const aliasNotFound = (): HttpProblem => new HttpProblem(404, 'ALIAS_NOT_FOUND', 'no such alias on this agent');
const projectNotFound = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such project');


const versionNotFound = (latest: number | null): HttpProblem => new ProblemWith(404, 'VERSION_NOT_FOUND', 'no such version of this agent', { latestVersion: latest });

function limitProblem(o: Extract<CreateOutcome, { kind: 'limit' }> | { cap: 'aliasesPerAgent'; limit: number }): HttpProblem {
  const what = { agentsPerProject: 'agents in this project', versionsPerAgent: 'versions of this agent', aliasesPerAgent: 'aliases on this agent', configBytesPerProject: 'bytes of agent config in this project' }[o.cap];
  return new ProblemWith(409, 'AGENT_LIMIT', `the limit of ${o.limit} ${what} is reached`, { cap: o.cap, limit: o.limit });
}

const isFkRace = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === '23503';

const ListVersionsQuery = z.object({
  before: z.string().regex(VERSION_RE).optional(),
  includeEval: z.literal('1').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
const MovesQuery = z.object({
  cursor: z.string().min(1).max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
const MoveBody = z.object({
  version: z.number().int().min(1).max(9_999_999),
  expectedVersion: z.number().int().min(1).max(9_999_999).nullable(),
}).strict();

type PA = { Params: { id: string; agentId: string } };
type PV = { Params: { id: string; agentId: string; version: string } };
type PL = { Params: { id: string; agentId: string; alias: string } };

const checkAgentId = (agentId: string): void => { if (!AGENT_ID_RE.test(agentId)) throw agentNotFound(); };
const checkAlias = (alias: string): void => { if (!ALIAS_RE.test(alias)) throw aliasNotFound(); };

/** The Console's versioned agents of a project (≤ 200, D15) with their aliases and latest version, last change first.
 *  Served as the `versioned` field of the released `GET /api/projects/:id/agents` (read/routes.ts), whose `agents`
 *  field (the agent ids seen in runs, for the runs filter) is unchanged. */
export async function listVersionedAgents(db: Pool, projectId: string): Promise<VersionedAgent[]> {
  const agents = await db.query<{ agent_id: string; latest: number; created_at: Date; latest_at: Date | null; latest_by: string | null }>(
    `SELECT a.agent_id, a.next_version - 1 AS latest, a.created_at, v.created_at AS latest_at, v.created_by_label AS latest_by
       FROM agents a LEFT JOIN agent_versions v ON v.project_id = a.project_id AND v.agent_id = a.agent_id AND v.version = a.next_version - 1
      WHERE a.project_id = $1`, [projectId]);
  const aliases = await db.query<{ agent_id: string; alias: string; version: number; updated_at: Date; updated_by_label: string }>(
    'SELECT agent_id, alias, version, updated_at, updated_by_label FROM agent_aliases WHERE project_id = $1 ORDER BY agent_id, alias', [projectId]);
  const byAgent = new Map<string, typeof aliases.rows>();
  for (const a of aliases.rows) byAgent.set(a.agent_id, [...(byAgent.get(a.agent_id) ?? []), a]);
  const out = agents.rows.map((a) => {
    const al = byAgent.get(a.agent_id) ?? [];
    let lastAt = a.latest_at ?? a.created_at;
    let lastBy = a.latest_by;
    for (const x of al) if (x.updated_at > lastAt) { lastAt = x.updated_at; lastBy = x.updated_by_label; }
    return {
      agentId: a.agent_id, latestVersion: a.latest >= 1 ? a.latest : null, createdAt: a.created_at.toISOString(),
      latestCreatedAt: iso(a.latest_at), latestCreatedBy: a.latest_by,
      lastChangeAt: lastAt.toISOString(), lastChangeBy: lastBy,
      aliases: al.map((x) => ({ alias: x.alias, version: x.version, movedAt: x.updated_at.toISOString(), movedBy: x.updated_by_label })),
    };
  });
  out.sort((a, b) => (a.lastChangeAt < b.lastChangeAt ? 1 : a.lastChangeAt > b.lastChangeAt ? -1 : a.agentId < b.agentId ? -1 : 1));
  return out;
}

/** E8's read (exported for the EXPLAIN test) */
export const LAST_EVALS_SQL = `SELECT s.suite, v.version, b.ref, l.id, l.verdict, l.cases, l.passed, l.received_at
   FROM eval_suites s
   CROSS JOIN LATERAL (SELECT coalesce(s.gate #>> '{baseline,ref}', 'refs/heads/main') AS ref) b
   CROSS JOIN unnest($3::text[]) AS v(version)
   CROSS JOIN LATERAL (SELECT r.id, r.verdict, r.cases, r.passed, r.received_at FROM eval_runs r
                        WHERE r.project_id = s.project_id AND r.suite = s.suite AND r.agent_id = $2
                          AND r.agent_version = v.version AND r.git_ref = b.ref
                        ORDER BY r.received_at DESC LIMIT 1) l
  WHERE s.project_id = $1
  ORDER BY s.suite`;

export function agentsApiRoutes(app: FastifyInstance, ctx: RouteCtx): void {
  const { pool } = ctx;
  const mustProject = async (id: string): Promise<void> => { if (!(await getProject(pool, id))) throw projectNotFound(); };
  /** E1 (owner-approved addition): the last run per version, ONE grouped read over `spans` for all the versions asked
   *  (plan §11.1 E1, V12), bounded by the project's span retention so "no run in the last N days" is exact even
   *  before the retention job has deleted older spans; no write. Versions are matched as the decimal strings events
   *  carry (§6.1). */
  const lastRuns = async (projectId: string, agentId: string, versions: number[], retentionDays: number, includeEval = false): Promise<Map<number, Date>> => {
    if (versions.length === 0) return new Map();
    const r = await pool.query<{ agent_version: string; last: Date }>(
      `SELECT agent_version, max(started_at) AS last FROM spans
        WHERE project_id = $1 AND kind = 'run' AND agent_id = $2 AND agent_version = ANY($3::text[])
          AND started_at >= now() - make_interval(days => $4::int)
          -- stage 8.2 (D24): eval case runs do not count as the version's last run unless asked for
          AND ($5::boolean OR session_id IS NULL OR session_id NOT LIKE 'eval:%')
        GROUP BY agent_version`, [projectId, agentId, versions.map(String), retentionDays, includeEval]);
    return new Map(r.rows.map((x) => [Number(x.agent_version), x.last]));
  };
  /** E8 (owner-approved addition, the 8.0 ruling): per version asked and per suite, the newest eval run of that version
   *  on the suite gate's baseline ref (`refs/heads/main` without a baseline rule), any verdict; PR-ref runs are never
   *  shown. ONE read for the page: suites × versions, each a top-1 probe of `eval_runs_versions` (project, suite,
   *  agent, version, git_ref, received_at DESC); EXPLAIN at a year's scale in `test/evals-e8.test.ts`. No write. */
  const lastEvals = async (projectId: string, agentId: string, versions: number[]): Promise<Map<number, Array<{ suite: string; ref: string; runId: string; verdict: 'pass' | 'fail' | 'none'; passRate: number; receivedAt: string }>>> => {
    const out = new Map(versions.map((v) => [v, [] as Array<{ suite: string; ref: string; runId: string; verdict: 'pass' | 'fail' | 'none'; passRate: number; receivedAt: string }>]));
    if (versions.length === 0) return out;
    const r = await pool.query<{ suite: string; version: string; ref: string; id: string; verdict: 'pass' | 'fail' | 'none'; cases: number; passed: number; received_at: Date }>(
      LAST_EVALS_SQL, [projectId, agentId, versions.map(String)]);
    for (const x of r.rows) out.get(Number(x.version))?.push({ suite: x.suite, ref: x.ref, runId: x.id, verdict: x.verdict, passRate: x.cases === 0 ? 0 : x.passed / x.cases, receivedAt: x.received_at.toISOString() });
    return out;
  };
  const retentionOf = async (projectId: string): Promise<number> => (await getProject(pool, projectId))!.retentionSpansDays;
  const latestOf = async (projectId: string, agentId: string): Promise<number | null> => {
    const r = await pool.query<{ latest: number }>('SELECT next_version - 1 AS latest FROM agents WHERE project_id = $1 AND agent_id = $2', [projectId, agentId]);
    return r.rows[0] ? r.rows[0].latest : null;
  };

  app.get<PA>('/api/projects/:id/agents/:agentId', { config: { role: 'member' } }, async (req) => {
    const { id: projectId, agentId } = req.params;
    checkAgentId(agentId);
    const q = parse(ListVersionsQuery, req.query);
    await mustProject(projectId);
    const agent = (await pool.query<{ latest: number; created_at: Date; latest_at: Date | null; latest_by: string | null }>(
      `SELECT a.next_version - 1 AS latest, a.created_at, v.created_at AS latest_at, v.created_by_label AS latest_by
         FROM agents a LEFT JOIN agent_versions v ON v.project_id = a.project_id AND v.agent_id = a.agent_id AND v.version = a.next_version - 1
        WHERE a.project_id = $1 AND a.agent_id = $2`, [projectId, agentId])).rows[0];
    if (!agent) throw agentNotFound();
    const aliases = (await pool.query<{ alias: string; version: number; updated_at: Date; updated_by_label: string }>(
      'SELECT alias, version, updated_at, updated_by_label FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 ORDER BY alias', [projectId, agentId])).rows;
    const before = q.before !== undefined ? Number(q.before) : null;
    const rows = (await pool.query<{ version: number; note: string | null; config_bytes: number; config_sha256: string; created_at: Date; created_by_label: string }>(
      `SELECT version, note, config_bytes, config_sha256, created_at, created_by_label FROM agent_versions
        WHERE project_id = $1 AND agent_id = $2 AND ($3::int IS NULL OR version < $3::int) ORDER BY version DESC LIMIT $4`,
      [projectId, agentId, before, q.limit + 1])).rows;
    const total = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM agent_versions WHERE project_id = $1 AND agent_id = $2', [projectId, agentId])).rows[0]!.n;
    const more = rows.length > q.limit;
    const page = rows.slice(0, q.limit);
    const aliasesOn = (v: number): string[] => aliases.filter((a) => a.version === v).map((a) => a.alias);
    const spanRetentionDays = await retentionOf(projectId);
    const runs = await lastRuns(projectId, agentId, page.map((v) => v.version), spanRetentionDays, q.includeEval === '1');
    const evals = await lastEvals(projectId, agentId, page.map((v) => v.version));
    return {
      agentId, latestVersion: agent.latest >= 1 ? agent.latest : null, createdAt: agent.created_at.toISOString(),
      latestCreatedAt: iso(agent.latest_at), latestCreatedBy: agent.latest_by,
      // E1: "no runs in the last N days" names this N
      spanRetentionDays,
      aliases: aliases.map((a) => ({ alias: a.alias, version: a.version, movedAt: a.updated_at.toISOString(), movedBy: a.updated_by_label })),
      versions: page.map((v) => ({
        version: v.version, note: v.note, bytes: v.config_bytes, configSha256: v.config_sha256,
        createdAt: v.created_at.toISOString(), createdBy: v.created_by_label, aliases: aliasesOn(v.version),
        lastRunAt: iso(runs.get(v.version) ?? null),
        lastEvals: evals.get(v.version) ?? [],
      })),
      total,
      next: more ? String(page.at(-1)!.version) : null,
    };
  });

  app.get<PV>('/api/projects/:id/agents/:agentId/versions/:version', { config: { role: 'member' } }, async (req) => {
    const { id: projectId, agentId, version } = req.params;
    checkAgentId(agentId);
    // the released route ignores its query string; stage 8.2 reads `includeEval` only and keeps ignoring the rest (an
    // older client's or a bookmarked URL's extra parameter must not turn into a 400 after an upgrade)
    const includeEval = (req.query as Record<string, unknown> | undefined)?.['includeEval'] === '1';
    if (!VERSION_RE.test(version)) throw versionNotFound(null);
    await mustProject(projectId);
    const v = (await pool.query<{ config: unknown; note: string | null; config_bytes: number; config_sha256: string; created_at: Date; created_by_label: string }>(
      'SELECT config, note, config_bytes, config_sha256, created_at, created_by_label FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3',
      [projectId, agentId, Number(version)])).rows[0];
    if (!v) {
      const latest = await latestOf(projectId, agentId);
      throw latest === null ? agentNotFound() : versionNotFound(latest);
    }
    const n = Number(version);
    const aliases = (await pool.query<{ alias: string }>('SELECT alias FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND version = $3 ORDER BY alias', [projectId, agentId, n])).rows;
    // aliases that pointed at this version at some move and no longer do (the sketch's "Move prod back to v6"); one
    // query over the history, so a deep link needs nothing from the paged lists
    const heldBefore = (await pool.query<{ alias: string }>(
      `SELECT DISTINCT m.alias FROM agent_alias_moves m
        WHERE m.project_id = $1 AND m.agent_id = $2 AND m.to_version = $3
          AND NOT EXISTS (SELECT 1 FROM agent_aliases a WHERE a.project_id = m.project_id AND a.agent_id = m.agent_id AND a.alias = m.alias AND a.version = $3)
        ORDER BY 1`, [projectId, agentId, n])).rows;
    const spanRetentionDays = await retentionOf(projectId);
    const runs = await lastRuns(projectId, agentId, [n], spanRetentionDays, includeEval);
    return {
      agentId, version: n, config: v.config, configSha256: v.config_sha256, bytes: v.config_bytes, note: v.note,
      createdAt: v.created_at.toISOString(), createdBy: v.created_by_label, aliases: aliases.map((a) => a.alias),
      aliasesHeldBefore: heldBefore.map((a) => a.alias),
      lastRunAt: iso(runs.get(n) ?? null), spanRetentionDays,
      latestVersion: await latestOf(projectId, agentId),
      lastEvals: (await lastEvals(projectId, agentId, [n])).get(n) ?? [],
    };
  });

  app.post<PA>('/api/projects/:id/agents/:agentId/versions', { config: { role: 'admin' } }, async (req, reply) => {
    const actor = actorOf(req);
    const { id: projectId, agentId } = req.params;
    checkAgentId(agentId);
    // D1/D2/D20: the whole body is judged before any SQL; the refusal names paths and classes only
    const v = validateVersionBody(req.body);
    await mustProject(projectId);
    let created: number;
    try {
      created = await tx(pool, async (c) => {
        const o = await createVersion(c, {
          projectId, agentId, canonical: v.canonical, sha256: v.sha256, bytes: v.bytes, note: v.note,
          createdByUserId: actor.userId, createdByLabel: actor.label,
        });
        // thrown inside the transaction: a refused create rolls the counter bump back (no gap, D4)
        if (o.kind === 'limit') throw limitProblem(o);
        if (o.kind === 'unchanged') throw new ProblemWith(409, 'AGENT_VERSION_UNCHANGED', `the config is the same as version ${o.version}`, { version: o.version });
        await audit(c, actor, {
          action: 'agent_version_created', targetType: 'agent', targetId: agentId, requestId: req.id,
          // D14: never the config or the note text
          detail: { projectId, agentId, version: o.version, configSha256: v.sha256, bytes: v.bytes, hasNote: v.note !== null },
        });
        return o.version;
      });
    } catch (err) {
      if (isFkRace(err)) throw projectNotFound();
      throw err;
    }
    return reply.code(201).send({ version: created });
  });

  app.put<PL>('/api/projects/:id/agents/:agentId/aliases/:alias', { config: { role: 'admin' } }, async (req) => {
    const actor = actorOf(req);
    const { id: projectId, agentId, alias } = req.params;
    checkAgentId(agentId);
    checkAlias(alias);
    const b = parse(MoveBody, req.body);
    await mustProject(projectId);
    try {
      return await tx(pool, async (c) => {
        const o = await moveAlias(c, { projectId, agentId, alias, version: b.version, expectedVersion: b.expectedVersion, byLabel: actor.label });
        switch (o.kind) {
          case 'agent_not_found': throw agentNotFound();
          case 'version_not_found': throw versionNotFound((await c.query<{ l: number }>('SELECT next_version - 1 AS l FROM agents WHERE project_id = $1 AND agent_id = $2', [projectId, agentId])).rows[0]?.l ?? null);
          case 'limit': throw limitProblem({ cap: 'aliasesPerAgent', limit: o.limit });
          case 'conflict': throw new ProblemWith(409, 'ALIAS_MOVED', 'the alias was moved meanwhile; reload and try again', { current: o.current, by: o.by, at: iso(o.at) });
          case 'same': return { alias, version: o.version, moved: false, from: o.version };
          case 'moved':
            await audit(c, actor, {
              action: 'agent_alias_moved', targetType: 'agent', targetId: agentId, requestId: req.id,
              detail: { projectId, agentId, alias, from: o.from, to: o.to },
            });
            return { alias, version: o.to, moved: true, from: o.from };
        }
      });
    } catch (err) {
      if (isFkRace(err)) throw projectNotFound();
      throw err;
    }
  });

  app.get<PL>('/api/projects/:id/agents/:agentId/aliases/:alias/moves', { config: { role: 'member' } }, async (req) => {
    const { id: projectId, agentId, alias } = req.params;
    checkAgentId(agentId);
    checkAlias(alias);
    const q = parse(MovesQuery, req.query);
    await mustProject(projectId);
    const f = filterHash({ agentId, alias });
    const cur = q.cursor !== undefined ? decodeCursor(q.cursor, 'alias_moves', f) : null;
    if (cur && (cur.d !== 'older' || !/^[1-9][0-9]{0,18}$/.test(cur.id))) throw new HttpProblem(400, 'INVALID_CURSOR', 'the cursor is not valid; start again from the first page');
    if (!cur) {
      const exists = (await pool.query('SELECT 1 FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3', [projectId, agentId, alias])).rowCount === 1;
      if (!exists) throw (await latestOf(projectId, agentId)) === null ? agentNotFound() : aliasNotFound();
    }
    const r = await pool.query<{ id: string; from_version: number | null; to_version: number; by_label: string; at: Date; t_us: string; moved_back: boolean }>(
      `SELECT id::text, from_version, to_version, by_label, at, (extract(epoch FROM at) * 1000000)::bigint::text AS t_us,
              -- moved back (screen contract §19.6): to an EARLIER version than it left, which this alias held at an
              -- earlier move; a forward move to a once-held version is not one (computed per row: paging does not matter)
              (m.from_version IS NOT NULL AND m.to_version < m.from_version
               AND EXISTS (SELECT 1 FROM agent_alias_moves e
                       WHERE e.project_id = m.project_id AND e.agent_id = m.agent_id AND e.alias = m.alias
                         AND e.to_version = m.to_version AND (e.at, e.id) < (m.at, m.id))) AS moved_back
         FROM agent_alias_moves m
        WHERE project_id = $1 AND agent_id = $2 AND alias = $3
          AND ($4::bigint IS NULL OR (m.at, m.id) < ('epoch'::timestamptz + $4::bigint * interval '1 microsecond', $5::bigint))
        -- m.id, not id: a bare name is the output column id::text, which broke ties by text (9 after 10's page)
        ORDER BY m.at DESC, m.id DESC LIMIT $6`,
      [projectId, agentId, alias, cur ? cur.t : null, cur ? cur.id : null, q.limit + 1]);
    const more = r.rows.length > q.limit;
    const page = r.rows.slice(0, q.limit);
    const last = page.at(-1);
    // the sketch's "N moves" is the alias's whole history, not the loaded rows (same scope as the page's WHERE)
    const total = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM agent_alias_moves WHERE project_id = $1 AND agent_id = $2 AND alias = $3', [projectId, agentId, alias])).rows[0]!.n;
    return {
      total,
      moves: page.map((m) => ({ id: m.id, from: m.from_version, to: m.to_version, by: m.by_label, at: m.at.toISOString(), movedBack: m.moved_back })),
      next: more && last ? encodeCursor({ k: 'alias_moves', d: 'older', t: last.t_us, id: last.id, f }) : null,
    };
  });
}
