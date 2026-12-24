/** The three `onRequest` hooks of the `/v1` scope (E32), in order: key auth → per-key bucket → media type and encoding
 *  (E7). They run before Fastify reads the body, so a bad key never makes the server read or parse 1 MiB. */

import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { HttpProblem } from '../http/problem.ts';
import type { TokenBucket } from './bucket.ts';
import { authenticateKey, KeyRefused, type IngestKey } from './key-auth.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** the project key of a `/v1` request (set by the key-auth hook) */
    ingestKey: IngestKey | null;
  }
}

export function ingestHooks(v1: FastifyInstance, deps: { pool: Pool; bucket: TokenBucket }): void {
  v1.addHook('onRequest', async (req) => {
    try {
      // phase-8 D14: a route names its key scope (`POST /v1/evals` takes only `evals`); every other route `ingest`
      req.ingestKey = await authenticateKey(deps.pool, req.headers.authorization, req.routeOptions.config?.keyScope ?? 'ingest');
    } catch (err) {
      if (err instanceof KeyRefused) req.log.info({ keyId: err.keyId, reason: err.reason }, 'ingest key refused');
      throw err;
    }
  });

  v1.addHook('onRequest', async (req) => {
    const wait = deps.bucket.take(req.ingestKey!.id);
    if (wait !== null) throw new HttpProblem(429, 'RATE_LIMITED', 'too many requests for this key; retry later', { 'retry-after': String(wait) });
  });

  v1.addHook('onRequest', async (req) => {
    // stage 5.2: `GET /v1/budget` has no body; stage 6.2: nor has `DELETE /v1/approvals/:id` (§6.3)
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') return;
    const encoding = (req.headers['content-encoding'] ?? '').trim().toLowerCase();
    if (encoding !== '' && encoding !== 'identity') throw new HttpProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Encoding is not accepted; send plain JSON');
    const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json') throw new HttpProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'the body must be application/json');
  });
}
