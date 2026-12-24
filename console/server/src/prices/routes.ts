/** The model price table's `/api` routes (phase-9 plan §6.5, §10, D7, r3 V13; stage 9.2). Install-wide.
 *  - `GET /api/model-prices` (member): keyset pages by model name (byte order), `?after=&limit=` (1–500, default 100).
 *  - `PUT /api/model-prices/:model` (admin, CSRF): `{ inputPerMTok, outputPerMTok, cacheReadPerMTok?, cacheWritePerMTok? }`,
 *    finite numbers 0..`PRICE_PER_MTOK_MAX` (the SDK's constant, never restated); `:model` ≤ 200 code points, no
 *    control characters; audited `model_price_set { model, from, to }` (numbers only).
 *  - `DELETE /api/model-prices/:model` (admin, CSRF): 404 when there is none; audited `model_price_deleted { model, from }`.
 *  - `POST /api/model-prices/import` (admin, CSRF): a LiteLLM JSON file ≤ 32 MiB (the route's own body limit), read as
 *    raw bytes (never parsed by Fastify on the request thread) and parsed in a worker (`import.ts`); `?dryRun=1` answers
 *    the preview `{ added, changed, unchanged, skipped }` and writes nothing; apply writes only the added and changed
 *    models and is audited `model_prices_imported { added, changed, skipped }`. `IMPORT_TOO_MANY` / `IMPORT_INVALID`
 *    → 400. No backfill anywhere: stored usage keeps the cost it was priced at (D7).
 *  - 9.4 (§21.11 gap 9): the preview also lists `changes` — the first 200 changed models by name, `{ model, from, to }`
 *    (the counts stay the totals).
 *  - 9.4 (S5 "Import ({name})"): each listed price says how it was last written, `updatedVia: 'manual' | 'import'`.
 *  - 9.4 (X3, gap 1) `GET /api/model-prices/unpriced` (member): `{ items: [{ model, calls, tokens, lastSeen }], total }`,
 *    OpenTelemetry model calls of the last 30 days with no price, top 100 by calls (`store.ts` `listUnpriced`). */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { LITELLM_MODEL_NAME_MAX, PRICE_PER_MTOK_MAX } from '@mainactordev/steward/telemetry/pricing';
import { actorOf } from '../accounts/routes.ts';
import { audit } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { parseInWorker } from './import.ts';
import { applyImport, countPrices, deletePrice, listPrices, listUnpriced, previewImport, setPrice } from './store.ts';

export const IMPORT_BODY_LIMIT = 32 * 1024 * 1024;

const price = z.number().finite().min(0).max(PRICE_PER_MTOK_MAX);
const PriceBody = z.object({ inputPerMTok: price, outputPerMTok: price, cacheReadPerMTok: price.optional(), cacheWritePerMTok: price.optional() });
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const ModelParams = z.object({
  model: z.string().min(1).refine((m) => [...m].length <= LITELLM_MODEL_NAME_MAX, `at most ${LITELLM_MODEL_NAME_MAX} characters`).refine((m) => !CONTROL.test(m), 'no control characters'),
});
const ListQuery = z.object({ after: z.string().min(1).max(1_000).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) });
const ImportQuery = z.object({ dryRun: z.enum(['0', '1']).optional() });

const pricingOut = (p: { inputPerMTok: number; outputPerMTok: number; cacheReadPerMTok?: number; cacheWritePerMTok?: number }) => ({
  inputPerMTok: p.inputPerMTok, outputPerMTok: p.outputPerMTok, cacheReadPerMTok: p.cacheReadPerMTok ?? null, cacheWritePerMTok: p.cacheWritePerMTok ?? null,
});

export function priceRoutes(app: FastifyInstance, ctx: RouteCtx): void {
  const { pool } = ctx;

  app.get('/api/model-prices', { config: { role: 'member' } }, async (req) => {
    // only the two parameters this route reads; unknown ones are ignored (a released-route habit)
    const q = parse(ListQuery, { after: (req.query as Record<string, unknown>)['after'], limit: (req.query as Record<string, unknown>)['limit'] });
    const page = await listPrices(pool, { limit: q.limit, ...(q.after !== undefined ? { after: q.after } : {}) });
    return {
      items: page.items.map((r) => ({ model: r.model, ...pricingOut(r), updatedAt: r.updatedAt.toISOString(), updatedBy: r.updatedByLabel, updatedVia: r.updatedVia })),
      next: page.next, total: await countPrices(pool),
    };
  });

  // X3: no query parameters (any are ignored)
  app.get('/api/model-prices/unpriced', { config: { role: 'member' } }, async () => {
    const r = await listUnpriced(pool, ctx.now());
    return { items: r.items.map((x) => ({ model: x.model, calls: x.calls, tokens: x.tokens, lastSeen: x.lastSeen.toISOString() })), total: r.total };
  });

  app.put('/api/model-prices/:model', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const { model } = parse(ModelParams, req.params);
    const b = parse(PriceBody, req.body);
    const p = { inputPerMTok: b.inputPerMTok, outputPerMTok: b.outputPerMTok, ...(b.cacheReadPerMTok !== undefined ? { cacheReadPerMTok: b.cacheReadPerMTok } : {}), ...(b.cacheWritePerMTok !== undefined ? { cacheWritePerMTok: b.cacheWritePerMTok } : {}) };
    return tx(pool, async (c) => {
      const r = await setPrice(c, model, p, { userId: a.userId, label: a.label });
      await audit(c, a, { action: 'model_price_set', targetType: 'model', targetId: model, detail: { model, from: r.from ? pricingOut(r.from) : null, to: pricingOut(r.to) }, requestId: req.id });
      return { model, ...pricingOut(r.to) };
    });
  });

  app.delete('/api/model-prices/:model', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const { model } = parse(ModelParams, req.params);
    return tx(pool, async (c) => {
      const from = await deletePrice(c, model);
      if (from === null) throw new HttpProblem(404, 'NOT_FOUND', 'no price for this model');
      await audit(c, a, { action: 'model_price_deleted', targetType: 'model', targetId: model, detail: { model, from: pricingOut(from) }, requestId: req.id });
      return { model, deleted: true };
    });
  });

  // its own scope: raw bytes up to 32 MiB, so the app's JSON parser never runs on this body
  app.register(async (s) => {
    s.removeAllContentTypeParsers();
    s.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: IMPORT_BODY_LIMIT }, (_req, body, done) => { done(null, body); });
    s.post('/api/model-prices/import', { config: { role: 'admin' }, bodyLimit: IMPORT_BODY_LIMIT }, async (req) => {
      const a = actorOf(req);
      const q = parse(ImportQuery, { dryRun: (req.query as Record<string, unknown>)['dryRun'] });
      const parsed = await parseInWorker(req.body as Buffer);
      if (!parsed.ok) {
        if (parsed.code === 'IMPORT_TOO_MANY') throw new HttpProblem(400, 'IMPORT_TOO_MANY', 'the file holds more than 30,000 models');
        if (parsed.code === 'IMPORT_INVALID') throw new HttpProblem(400, 'IMPORT_INVALID', 'the file is not a LiteLLM price file (a JSON object of models)');
        if (parsed.code === 'IMPORT_BUSY') throw new HttpProblem(503, 'IMPORT_BUSY', 'another price import is running; retry shortly', { 'retry-after': '5' });
        throw new HttpProblem(503, 'IMPORT_FAILED', 'the file could not be parsed in time; retry', { 'retry-after': '5' });
      }
      if (q.dryRun === '1') {
        const pre = await previewImport(pool, parsed.table);
        return { added: pre.added, changed: pre.changed, unchanged: pre.unchanged, skipped: parsed.skipped, applied: false,
          changes: pre.changes.map((x) => ({ model: x.model, from: pricingOut(x.from), to: pricingOut(x.to) })) };
      }
      return tx(pool, async (c) => {
        const r = await applyImport(c, parsed.table, { userId: a.userId, label: a.label });
        await audit(c, a, { action: 'model_prices_imported', targetType: 'model_prices', detail: { added: r.added, changed: r.changed, skipped: parsed.skipped }, requestId: req.id });
        return { ...r, skipped: parsed.skipped, applied: true };
      });
    });
  });
}
