/** `POST /v1/events` (design §Ingest, plan §5.10): the shape `{ events: unknown[1..1000], exporter? }`, then
 *  validate (every item, before any SQL), then one transaction (`writeBatch`). The answer lists the rejected items by
 *  index; the exporter does not retry them. A failed write rolls the whole batch back and answers 503 with
 *  `Retry-After: 1`, which the exporter retries. After the transaction commits (never inside it) the distinct run ids of
 *  the stored valid events are published to the open live streams (phase-3 plan P8); a failed write publishes nothing.
 *  The accepted count is left on the request for the ingest metrics hook (P11), with the count of events stored with
 *  U+FFFD in free text (0.1.1, D17: `validate` refuses poisoned keys and identity fields per item and sanitises the
 *  rest, so a NUL or a broken surrogate no longer fails the batch). */

import type { FastifyInstance } from 'fastify';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import type { LivePublisher } from '../live/publisher.ts';
import { HttpProblem } from '../http/problem.ts';
import { BODY_MAX_BYTES, MAX_EVENTS } from './schema.ts';
import { parseExporterBlock, validate } from './validate.ts';
import { writeBatch } from './write.ts';

export interface IngestAnswer { accepted: number; rejected: { index: number; code: string }[] }

export function ingestRoute(v1: FastifyInstance, ctx: RouteCtx & { live: LivePublisher }): void {
  v1.post('/events', { bodyLimit: BODY_MAX_BYTES }, async (req): Promise<IngestAnswer> => {
    const key = req.ingestKey!;
    const body = req.body as { events?: unknown; exporter?: unknown } | null;
    if (typeof body !== 'object' || body === null || Array.isArray(body) || !Array.isArray(body.events)) {
      throw new HttpProblem(400, 'INVALID_BATCH', 'the body must be { events: [...], exporter? }');
    }
    if (body.events.length > MAX_EVENTS) throw new HttpProblem(413, 'BATCH_TOO_LARGE', `at most ${MAX_EVENTS} events per batch; split it`);
    if (body.events.length === 0) throw new HttpProblem(400, 'INVALID_BATCH', 'events is empty');
    const exporter = parseExporterBlock(body.exporter);
    const v = validate(body.events, key.projectId);
    const now = ctx.now();
    try {
      await tx(ctx.pool, (c) => writeBatch(c, key, { ...v, exporter, now }));
    } catch (err) {
      if (err instanceof HttpProblem && err.status === 503) throw err;
      req.log.warn({ code: (err as { code?: unknown }).code ?? null, keyId: key.id }, 'ingest write failed; batch rolled back');
      throw new HttpProblem(503, 'DB_UNAVAILABLE', 'the batch was not stored; retry', { 'retry-after': '1' });
    }
    ctx.live.publish(key.projectId, [...new Set(v.valid.map((e) => e.runId))]);
    const accepted = body.events.length - v.rejected.length;
    req.ingestAccepted = accepted;
    req.ingestSanitized = v.sanitized;
    return { accepted, rejected: v.rejected.map(({ index, code }) => ({ index, code })) };
  });
}
