/** `POST /v1/events` (design §Ingest, plan §5.10): the shape `{ events: unknown[0..1000], content?: unknown[0..1000],
 *  exporter? }`, then validate (every item of both lists, before any SQL), then one transaction (`writeBatch`). The
 *  answer lists the rejected items by index; the exporter does not retry them. A failed write rolls the whole batch back
 *  and answers 503 with `Retry-After: 1`, which the exporter retries. After the transaction commits (never inside it)
 *  the distinct run ids of the stored events and content are published to the open live streams (phase-3 plan P8); a
 *  failed write publishes nothing. The accepted count is left on the request for the ingest metrics hook (P11), with the
 *  count of items stored with U+FFFD in free text (0.1.1, D17).
 *
 *  Stage 4.2 (phase-4 plan §6, K10, K11, M5): content travels in its own array (`events` may be empty when `content`
 *  is not); a content item inside `events` is refused `CONTENT_UNSUPPORTED`. Content is redacted by the scheduler
 *  (built-ins + the project's rules) before the transaction; a refusal there refuses that batch's content only, its
 *  spans are still written. The answer is `{ accepted, rejected, contentRejected, content: 'on' | 'off' }` on every 2xx
 *  (`accepted`/`rejected` count `events`; `contentRejected` indexes into `content`).
 *
 *  Stage 5.2 (phase-5 plan §6.3, D3, D15): after the commit the answer gains `budget` (month-to-date spend including
 *  this batch); a failed budget query leaves it out and the answer stays 200. */

import type { FastifyInstance } from 'fastify';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import type { LivePublisher } from '../live/publisher.ts';
import { HttpProblem } from '../http/problem.ts';
import { contentSettings, prepareContent, type ContentDeps } from '../content/write.ts';
import { MAX_CONTENT } from '../content/schema.ts';
import { BODY_MAX_BYTES, MAX_EVENTS } from './schema.ts';
import { parseExporterBlock, validate, validateContent } from './validate.ts';
import { batchSkewMs, writeBatch } from './write.ts';
import { ackBudget, type BudgetDeps } from '../budget/routes.ts';
import type { BudgetBlock } from '../budget/spend.ts';

export interface IngestAnswer {
  accepted: number; rejected: { index: number; code: string }[];
  contentRejected: { index: number; code: string }[]; content: 'on' | 'off';
  /** stage 5.2 (phase-5 plan §6.3): month-to-date spend incl. this batch; absent when the query failed (D15) */
  budget?: BudgetBlock;
}

export function ingestRoute(v1: FastifyInstance, ctx: RouteCtx & { live: LivePublisher; content: Omit<ContentDeps, 'pool'>; budget: Omit<BudgetDeps, 'pool'> }): void {
  const deps: ContentDeps = { pool: ctx.pool, ...ctx.content };
  v1.post('/events', { bodyLimit: BODY_MAX_BYTES }, async (req): Promise<IngestAnswer> => {
    const key = req.ingestKey!;
    const body = req.body as { events?: unknown; content?: unknown; exporter?: unknown } | null;
    if (typeof body !== 'object' || body === null || Array.isArray(body) || !Array.isArray(body.events) || (body.content !== undefined && !Array.isArray(body.content))) {
      throw new HttpProblem(400, 'INVALID_BATCH', 'the body must be { events: [...], content?: [...], exporter? }');
    }
    const items: unknown[] = Array.isArray(body.content) ? body.content : [];
    if (body.events.length > MAX_EVENTS) throw new HttpProblem(413, 'BATCH_TOO_LARGE', `at most ${MAX_EVENTS} events per batch; split it`);
    if (items.length > MAX_CONTENT) throw new HttpProblem(413, 'BATCH_TOO_LARGE', `at most ${MAX_CONTENT} content items per batch; split it`);
    if (body.events.length === 0 && items.length === 0) throw new HttpProblem(400, 'INVALID_BATCH', 'events is empty');
    const exporter = parseExporterBlock(body.exporter);
    const v = validate(body.events, key.projectId);
    const cv = validateContent(items, key.projectId);
    const now = ctx.now();
    const skewMs = batchSkewMs([...v.valid, ...cv.valid.map((x) => x.item)], now) ?? 0;

    let prepared;
    try {
      prepared = cv.valid.length > 0 ? await prepareContent(deps, key.projectId, cv.valid, skewMs, now) : null;
    } catch (err) {
      req.log.warn({ code: (err as { code?: unknown }).code ?? null, keyId: key.id }, 'ingest content preparation failed; batch not stored');
      throw new HttpProblem(503, 'DB_UNAVAILABLE', 'the batch was not stored; retry', { 'retry-after': '1' });
    }
    let w;
    try {
      w = await tx(ctx.pool, (c) => writeBatch(c, key, {
        ...v, exporter, now,
        content: { rows: prepared?.rows ?? [], rejected: [...cv.rejected, ...(prepared?.rejected ?? [])], carries: cv.valid.length > 0, skewMs },
      }));
    } catch (err) {
      if (err instanceof HttpProblem && err.status === 503) throw err;
      // K20: by code only (a database error's detail and message parameters can quote stored values)
      req.log.warn({ code: (err as { code?: unknown }).code ?? null, keyId: key.id }, 'ingest write failed; batch rolled back');
      throw new HttpProblem(503, 'DB_UNAVAILABLE', 'the batch was not stored; retry', { 'retry-after': '1' });
    }
    const enabled = w.contentEnabled ?? prepared?.enabled ?? (await contentSettings(ctx.pool, key.projectId).catch(() => ({ enabled: false }))).enabled;
    ctx.live.publish(key.projectId, [...new Set([...v.valid.map((e) => e.runId), ...w.contentStored.map((r) => r.item.runId)])]);
    const accepted = body.events.length - v.rejected.length;
    req.ingestAccepted = accepted + (items.length - w.contentRejected.length);
    req.ingestSanitized = v.sanitized + cv.sanitized;
    // stage 5.2: after the commit (the spend includes this batch); never fails the ack (D15)
    const budget = await ackBudget({ pool: ctx.pool, ...ctx.budget }, key.projectId, req.log, w.serveKeysWithUsage);
    return {
      accepted,
      rejected: v.rejected.map(({ index, code }) => ({ index, code })),
      contentRejected: w.contentRejected.map(({ index, code }) => ({ index, code })).sort((a, b) => a.index - b.index),
      content: enabled ? 'on' : 'off',
      ...(budget ? { budget } : {}),
    };
  });
}
