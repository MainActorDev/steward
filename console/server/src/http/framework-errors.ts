/** Fastify's own routing errors as problem bodies (phase-7 plan §6.3, r3 V3, r4 W2/W3). Server-wide options:
 *  - `routerOptions.maxParamLength: 512` (stage 9.2): session ids are up to 256 code points (`/v1/events` and OTLP; Zod 4
 *    counts code points), and find-my-way 9.10.2 compares this limit with the DECODED path part's UTF-16 length
 *    (measured: 256 emoji → 512, though 3,072 characters percent-encoded; 256 CJK or `%` → 256). At 128 a stored
 *    129–256-code-point session's page answered the framework's 404. Nothing new is accepted: every route checks its
 *    own path parts (project ids ≤ 64, agent ids ≤ 128, uuids, hex ids, session ids ≤ 256 code points), so a part
 *    of 129–512 units now gets the route's own refusal instead of the framework's.
 *  - (phase 7) 128: Fastify 5's default (100) answered a plain-JSON `414` to the 101–128-character
 *    agent ids that ingest and the agent-id pattern allow (p10). No released route has a path part over 64 characters
 *    (project ids ≤ 64, uuids 36), so raising it changes no released answer below 101 characters.
 *  - `frameworkErrors`: only `FST_ERR_MAX_PARAM_LENGTH` (a path part over the limit names nothing) → `404 NOT_FOUND`
 *    and `FST_ERR_BAD_URL` (a malformed percent-encoding) → `400 INVALID_REQUEST`. Any other code is a server fault
 *    (`FST_ERR_ASYNC_CONSTRAINT`: a constraint strategy failed; none is registered today) → `500 INTERNAL`, logged by its
 *    code, never blamed on the client.
 *  These answers skip every root hook (rv-p12: no `onRequest`, `onSend` or `onResponse`), so this handler sets the two
 *  released invariants itself: `x-request-id` on every answer (P19) and `cache-control: no-store` under `/api`. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpProblem, PROBLEM_CONTENT_TYPE, problemBody } from './problem.ts';

export const MAX_PARAM_LENGTH = 512;

const isApiPath = (url: string): boolean => { const p = url.split('?')[0]!; return p === '/api' || p.startsWith('/api/'); };

export function frameworkErrors(err: { code?: string } | null, req: FastifyRequest, reply: FastifyReply): void {
  const code = typeof err?.code === 'string' ? err.code : '';
  let p: HttpProblem;
  if (code === 'FST_ERR_MAX_PARAM_LENGTH') p = new HttpProblem(404, 'NOT_FOUND', 'no such resource');
  else if (code === 'FST_ERR_BAD_URL') p = new HttpProblem(400, 'INVALID_REQUEST', 'the URL is not valid');
  else {
    req.log.error({ code }, 'framework error; request failed');
    p = new HttpProblem(500, 'INTERNAL', 'internal error');
  }
  reply.header('x-request-id', req.id);
  if (isApiPath(req.url)) reply.header('cache-control', 'no-store');
  void reply.code(p.status).type(PROBLEM_CONTENT_TYPE).send(problemBody(p, req.id));
}

/** the Fastify factory options this module owns (spread into `Fastify({ … })`) */
export const ROUTING_OPTIONS = {
  routerOptions: { maxParamLength: MAX_PARAM_LENGTH },
  frameworkErrors,
} as const;
