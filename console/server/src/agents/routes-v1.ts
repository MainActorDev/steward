/** `GET /v1/agents/:agentId/aliases/:alias` (phase-7 plan §6.3, D8, D9), registered INSIDE the `/v1` scope so key auth
 *  (ingest scope), the per-key bucket (shared with ingest) and the media-type hook run first. The project is always the
 *  key's; another project's agent is just unknown → `404 AGENT_NOT_FOUND` (nothing to enumerate across projects).
 *  - Path parts are checked here, not by a route schema (a schema `pattern` answers 400, p10): a malformed agent id →
 *    `404 AGENT_NOT_FOUND`, a malformed alias → `404 ALIAS_NOT_FOUND`, with no SQL.
 *  - The alias row is read first (one primary-key lookup, D8). A matching `If-None-Match` → `304` with no body and the
 *    same `ETag`, `Cache-Control` and `Vary` the 200 would carry (RFC 9110 §15.4.5); `config` is never selected.
 *  - Otherwise the version row by its full key → `200 { agentId, alias, version, config, createdAt }`.
 *  - `Cache-Control: private, no-cache` (store, revalidate every time; no shared cache keeps a project's config);
 *    `Vary: Authorization` (the same URL serves each project's config, chosen by the key).
 *  - `HEAD` is Fastify's automatic head route: the same handler and hooks (counted by the bucket), no body. */

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Pool } from 'pg';
import { HttpProblem } from '../http/problem.ts';
import { AGENT_ID_RE, ALIAS_RE, agentExists, ifNoneMatchHits, readAliasHead, readVersionConfig } from './store.ts';

const agentNotFound = (): HttpProblem => new HttpProblem(404, 'AGENT_NOT_FOUND', 'no such agent in this project');
const aliasNotFound = (): HttpProblem => new HttpProblem(404, 'ALIAS_NOT_FOUND', 'no such alias on this agent');

export const ALIAS_CACHE_CONTROL = 'private, no-cache';

export function agentsV1Routes(v1: FastifyInstance, deps: { pool: Pool }): void {
  v1.get('/agents/:agentId/aliases/:alias', async (req, reply: FastifyReply) => {
    const projectId = req.ingestKey!.projectId;
    const { agentId, alias } = req.params as { agentId?: unknown; alias?: unknown };
    if (typeof agentId !== 'string' || !AGENT_ID_RE.test(agentId)) throw agentNotFound();
    if (typeof alias !== 'string' || !ALIAS_RE.test(alias)) throw aliasNotFound();

    const head = await readAliasHead(deps.pool, projectId, agentId, alias);
    if (!head) throw (await agentExists(deps.pool, projectId, agentId)) ? aliasNotFound() : agentNotFound();

    reply.header('etag', `"${head.etag}"`).header('cache-control', ALIAS_CACHE_CONTROL).header('vary', 'Authorization');
    if (ifNoneMatchHits(req.headers['if-none-match'], head.etag)) return reply.code(304).send();

    const v = await readVersionConfig(deps.pool, projectId, agentId, head.version);
    // the alias → version FK makes a miss impossible while the alias row exists; a project delete in between is a 404
    if (!v) throw agentNotFound();
    return reply.code(200).send({ agentId, alias, version: head.version, config: v.config, createdAt: v.createdAt.toISOString() });
  });
}
