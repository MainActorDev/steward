/** The read routes of stage 3.1 (phase-3 plan §8, §9.5): every one a `member` read (C4: members view everything); an
 *  unknown project is 404 on every `/api/projects/:id/*` route. Query parameters are checked with Zod (400
 *  INVALID_REQUEST naming the field). */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import type { IngestMetrics } from '../ingest/metrics.ts';
import type { LivePublisher } from '../live/publisher.ts';
import { getProject } from '../projects/projects.ts';
import { listVersionedAgents } from '../agents/routes-api.ts';
import { listErrors } from './errors.ts';
import { listAgents, listRuns, RUN_STATUSES } from './runs.ts';
import { listSessions, readSession } from './sessions.ts';
import { readSystem } from './system.ts';
import { readTrace } from './trace.ts';
import { readUsage, readUsageByCaller, USAGE_RANGES, type UsageRange } from './usage.ts';

const limit = z.coerce.number().int().min(1).max(100).default(50);
const cursor = z.string().min(1).max(1024).optional();
const RunsQuery = z.object({
  status: z.string().max(200).optional().transform((s, c) => {
    if (s === undefined || s === '') return undefined;
    const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
    const bad = parts.filter((x) => !(RUN_STATUSES as readonly string[]).includes(x));
    if (bad.length) { c.addIssue({ code: 'custom', message: `unknown status ${bad.join(', ')} (one of ${RUN_STATUSES.join(', ')})` }); return z.NEVER; }
    return parts;
  }),
  agent: z.string().min(1).max(128).optional(),
  // stage 7.2 (D16): a version is per agent ("3" exists for every agent), so it needs `agent`; any stored value,
  // including "fallback" (the SDK's stamp for an app-shipped config, §6.1)
  agentVersion: z.string().min(1).max(128).optional(),
  q: z.string().min(1).max(128).optional(),
  // stage 8.2 (D24): eval sessions are hidden unless `includeEval=1`
  includeEval: z.literal('1').optional().transform((v) => (v === '1' ? true : undefined)),
  // steward serve S4 (§11 row 2): a serve key's id (revoked keys too)
  serveKey: z.string().regex(/^[0-9a-f]{16}$/, 'must be a key id (16 lower-case hex digits)').optional(),
  cursor, limit,
}).strict().superRefine((v, c) => {
  if (v.agentVersion !== undefined && v.agent === undefined) c.addIssue({ code: 'custom', path: ['agentVersion'], message: 'needs agent (a version number exists for every agent)' });
});
const PageQuery = z.object({ cursor, limit }).strict();
// steward serve S4 (§22.5, owner decision 1): `by=serve_key` answers the "By caller" rows over the same range
const UsageQuery = z.object({ range: z.enum(Object.keys(USAGE_RANGES) as [UsageRange, ...UsageRange[]]).default('30d'), by: z.literal('serve_key').optional() }).strict();
const NoQuery = z.object({}).strict();
const ErrorsQuery = z.object({ includeEval: z.literal('1').optional() }).strict();

type P = { Params: { id: string } };

export function readRoutes(app: FastifyInstance, ctx: RouteCtx & { live: LivePublisher; ingestMetrics: IngestMetrics }): void {
  const { pool } = ctx;
  const must = async (id: string): Promise<void> => { if (!(await getProject(pool, id))) throw new HttpProblem(404, 'NOT_FOUND', 'no such project'); };

  app.get<P>('/api/projects/:id/runs', { config: { role: 'member' } }, async (req) => {
    const q = parse(RunsQuery, req.query);
    await must(req.params.id);
    return listRuns(pool, req.params.id, q, ctx.now());
  });

  app.get<P>('/api/projects/:id/agents', { config: { role: 'member' } }, async (req) => {
    parse(NoQuery, req.query);
    await must(req.params.id);
    // `agents`: ids seen in runs (the runs filter, phase 3); `versioned` (stage 7.2): the Console's versioned agents
    return { agents: await listAgents(pool, req.params.id), versioned: await listVersionedAgents(pool, req.params.id) };
  });

  app.get<{ Params: { id: string; runId: string } }>('/api/projects/:id/runs/:runId/trace', { config: { role: 'member' } }, async (req) => {
    parse(NoQuery, req.query);
    await must(req.params.id);
    return readTrace(pool, req.params.id, req.params.runId, ctx.now());
  });

  app.get<P>('/api/projects/:id/sessions', { config: { role: 'member' } }, async (req) => {
    const q = parse(PageQuery, req.query);
    await must(req.params.id);
    return listSessions(pool, req.params.id, q);
  });

  app.get<{ Params: { id: string; sessionId: string } }>('/api/projects/:id/sessions/:sessionId', { config: { role: 'member' } }, async (req) => {
    parse(NoQuery, req.query);
    await must(req.params.id);
    // stage 9.2: a session id is at most 256 code points (the ingest bound); a longer one names nothing — no query
    if ([...req.params.sessionId].length > 256) throw new HttpProblem(404, 'NOT_FOUND', 'no such session in this project');
    return readSession(pool, req.params.id, req.params.sessionId, ctx.now());
  });

  app.get<P>('/api/projects/:id/errors', { config: { role: 'member' } }, async (req) => {
    const q = parse(ErrorsQuery, req.query);
    await must(req.params.id);
    return listErrors(pool, req.params.id, ctx.now(), q.includeEval === '1');
  });

  app.get<P>('/api/projects/:id/usage', { config: { role: 'member' } }, async (req) => {
    const q = parse(UsageQuery, req.query);
    await must(req.params.id);
    return q.by === 'serve_key' ? readUsageByCaller(pool, req.params.id, q.range, ctx.now()) : readUsage(pool, req.params.id, q.range, ctx.now());
  });

  app.get('/api/system', { config: { role: 'member' } }, async (req) => {
    parse(NoQuery, req.query);
    return readSystem({ pool, config: ctx.config, live: ctx.live, metrics: ctx.ingestMetrics, now: ctx.now(), sender: app.webhookSender, evalPurger: app.evalPurger, rootSweeper: app.rootSweeper, decode: app.otlpDecode.stats(), budgetMetrics: app.budgetMetrics, waiters: app.approvalWaiters });
  });
}
