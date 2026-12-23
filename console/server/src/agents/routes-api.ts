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
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { getProject } from '../projects/projects.ts';
import { decodeCursor, encodeCursor, filterHash } from '../read/cursor.ts';
import { AGENT_ID_RE, ALIAS_RE, createVersion, moveAlias, type CreateOutcome } from './store.ts';
import { validateVersionBody } from './validate.ts';

export interface VersionedAgent {
  agentId: string; latestVersion: number | null; createdAt: string; lastChangeAt: string; lastChangeBy: string | null;
  aliases: Array<{ alias: string; version: number; movedAt: string; movedBy: string }>;
}

const VERSION_RE = /^[1-9][0-9]{0,6}$/;
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

const agentNotFound = (): HttpProblem => new HttpProblem(404, 'AGENT_NOT_FOUND', 'no such agent in this project');
const aliasNotFound = (): HttpProblem => new HttpProblem(404, 'ALIAS_NOT_FOUND', 'no such alias on this agent');
const projectNotFound = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such project');

/** a problem with RFC 9457 extension members */
class ProblemWith extends HttpProblem {
  constructor(status: number, code: string, detail: string, readonly ext: Record<string, unknown>) { super(status, code, detail); }
  override get body() { return { ...super.body, ...this.ext }; }
}

const versionNotFound = (latest: number | null): HttpProblem => new ProblemWith(404, 'VERSION_NOT_FOUND', 'no such version of this agent', { latestVersion: latest });

function limitProblem(o: Extract<CreateOutcome, { kind: 'limit' }> | { cap: 'aliasesPerAgent'; limit: number }): HttpProblem {
  const what = { agentsPerProject: 'agents in this project', versionsPerAgent: 'versions of this agent', aliasesPerAgent: 'aliases on this agent', configBytesPerProject: 'bytes of agent config in this project' }[o.cap];
  return new ProblemWith(409, 'AGENT_LIMIT', `the limit of ${o.limit} ${what} is reached`, { cap: o.cap, limit: o.limit });
}

const isFkRace = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === '23503';

const ListVersionsQuery = z.object({
  before: z.string().regex(VERSION_RE).optional(),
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
      lastChangeAt: lastAt.toISOString(), lastChangeBy: lastBy,
      aliases: al.map((x) => ({ alias: x.alias, version: x.version, movedAt: x.updated_at.toISOString(), movedBy: x.updated_by_label })),
    };
  });
  out.sort((a, b) => (a.lastChangeAt < b.lastChangeAt ? 1 : a.lastChangeAt > b.lastChangeAt ? -1 : a.agentId < b.agentId ? -1 : 1));
  return out;
}

export function agentsApiRoutes(app: FastifyInstance, ctx: RouteCtx): void {
  const { pool } = ctx;
  const mustProject = async (id: string): Promise<void> => { if (!(await getProject(pool, id))) throw projectNotFound(); };
  const latestOf = async (projectId: string, agentId: string): Promise<number | null> => {
    const r = await pool.query<{ latest: number }>('SELECT next_version - 1 AS latest FROM agents WHERE project_id = $1 AND agent_id = $2', [projectId, agentId]);
    return r.rows[0] ? r.rows[0].latest : null;
  };

  app.get<PA>('/api/projects/:id/agents/:agentId', { config: { role: 'member' } }, async (req) => {
    const { id: projectId, agentId } = req.params;
    checkAgentId(agentId);
    const q = parse(ListVersionsQuery, req.query);
    await mustProject(projectId);
    const agent = (await pool.query<{ latest: number; created_at: Date }>('SELECT next_version - 1 AS latest, created_at FROM agents WHERE project_id = $1 AND agent_id = $2', [projectId, agentId])).rows[0];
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
    return {
      agentId, latestVersion: agent.latest >= 1 ? agent.latest : null, createdAt: agent.created_at.toISOString(),
      aliases: aliases.map((a) => ({ alias: a.alias, version: a.version, movedAt: a.updated_at.toISOString(), movedBy: a.updated_by_label })),
      versions: page.map((v) => ({
        version: v.version, note: v.note, bytes: v.config_bytes, configSha256: v.config_sha256,
        createdAt: v.created_at.toISOString(), createdBy: v.created_by_label, aliases: aliasesOn(v.version),
      })),
      total,
      next: more ? String(page.at(-1)!.version) : null,
    };
  });

  app.get<PV>('/api/projects/:id/agents/:agentId/versions/:version', { config: { role: 'member' } }, async (req) => {
    const { id: projectId, agentId, version } = req.params;
    checkAgentId(agentId);
    if (!VERSION_RE.test(version)) throw versionNotFound(null);
    await mustProject(projectId);
    const v = (await pool.query<{ config: unknown; note: string | null; config_bytes: number; config_sha256: string; created_at: Date; created_by_label: string }>(
      'SELECT config, note, config_bytes, config_sha256, created_at, created_by_label FROM agent_versions WHERE project_id = $1 AND agent_id = $2 AND version = $3',
      [projectId, agentId, Number(version)])).rows[0];
    if (!v) {
      const latest = await latestOf(projectId, agentId);
      throw latest === null ? agentNotFound() : versionNotFound(latest);
    }
    const aliases = (await pool.query<{ alias: string }>('SELECT alias FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND version = $3 ORDER BY alias', [projectId, agentId, Number(version)])).rows;
    return {
      agentId, version: Number(version), config: v.config, configSha256: v.config_sha256, bytes: v.config_bytes, note: v.note,
      createdAt: v.created_at.toISOString(), createdBy: v.created_by_label, aliases: aliases.map((a) => a.alias),
      latestVersion: await latestOf(projectId, agentId),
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
    const r = await pool.query<{ id: string; from_version: number | null; to_version: number; by_label: string; at: Date; t_us: string }>(
      `SELECT id::text, from_version, to_version, by_label, at, (extract(epoch FROM at) * 1000000)::bigint::text AS t_us
         FROM agent_alias_moves
        WHERE project_id = $1 AND agent_id = $2 AND alias = $3
          AND ($4::bigint IS NULL OR (at, id) < ('epoch'::timestamptz + $4::bigint * interval '1 microsecond', $5::bigint))
        ORDER BY at DESC, id DESC LIMIT $6`,
      [projectId, agentId, alias, cur ? cur.t : null, cur ? cur.id : null, q.limit + 1]);
    const more = r.rows.length > q.limit;
    const page = r.rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      moves: page.map((m) => ({ id: m.id, from: m.from_version, to: m.to_version, by: m.by_label, at: m.at.toISOString() })),
      next: more && last ? encodeCursor({ k: 'alias_moves', d: 'older', t: last.t_us, id: last.id, f }) : null,
    };
  });
}
