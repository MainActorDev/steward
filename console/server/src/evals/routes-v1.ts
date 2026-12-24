/** `POST /v1/evals` (phase-8 plan §6.3, D1, D3, D14, E32). Registered in a child scope of `/v1`, so the scope's
 *  `onRequest` hooks run first (key auth, per-key bucket, media type) before the body is read; the route names
 *  `keyScope: 'evals'`, so only an `evals` key passes (an `ingest` key → `403 KEY_SCOPE`, D14). The child scope's
 *  JSON parser keeps the raw bytes: the replay check hashes the body exactly as received (D3, W11). A body that is not
 *  JSON → `400 EVAL_INVALID` with fixed text (V8's JSON.parse message quotes the input). Not counted by the ingest
 *  metrics hook (it counts `/v1/events` only). */

import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ProblemWith } from '../http/problem.ts';
import { postEvalRun, type PostHooks } from './store.ts';
import { validateRun } from './validate.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** `POST /v1/evals`: the request body bytes as received (D3) */
    evalRawBody?: Buffer;
  }
}

/** E32: 1 MiB, as every `/v1` route (the app's BODY_LIMIT) */
export const EVAL_BODY_LIMIT = 1024 * 1024;

export interface EvalsV1Deps { pool: Pool; publicUrl: string; hooks?: PostHooks }

export function evalsV1Routes(v1: FastifyInstance, deps: EvalsV1Deps): void {
  v1.register(async (s) => {
    s.removeContentTypeParser('application/json');
    s.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: EVAL_BODY_LIMIT }, (req, body, done) => {
      const raw = body as Buffer;
      req.evalRawBody = raw;
      try {
        done(null, JSON.parse(raw.toString('utf8')));
      } catch {
        done(new ProblemWith(400, 'EVAL_INVALID', 'the body is not valid JSON', { path: '' }), undefined);
      }
    });
    s.post('/evals', { bodyLimit: EVAL_BODY_LIMIT, config: { keyScope: 'evals' } }, async (req, reply) => {
      const run = validateRun(req.body);
      const bodySha256 = createHash('sha256').update(req.evalRawBody!).digest('hex');
      const out = await postEvalRun(deps.pool, { projectId: req.ingestKey!.projectId, bodySha256, run, publicUrl: deps.publicUrl, ...(deps.hooks ? { hooks: deps.hooks } : {}) });
      return reply.code(out.created ? 201 : 200).send(out.answer);
    });
  });
}
