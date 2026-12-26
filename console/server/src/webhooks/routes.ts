/** Budget and webhook routes of stage 5.2 (phase-5 plan §10, §13c, D11, D12, D13, R10, R16).
 *  - `GET  /api/projects/:id/budget` (member): the §6.3 block, `calls`/`unpricedCalls` month to date (D13), this
 *    period's alerts.
 *  - `PATCH /api/projects/:id/budget` (admin): `{ softUsd?, hardUsd? }` (null clears); `400 BUDGET_INVALID` for ≤ 0 or
 *    soft > hard; audited `budget_updated` with old and new limits.
 *  - `GET  /api/projects/:id/webhook` (member): host, enabled, disabled reason, whether its key is configured, the last
 *    delivery. Never the URL path or the secret.
 *  - `PUT  /api/projects/:id/webhook` (admin): `{ url }`; parsed in our own `try` and checked by the same guard as the
 *    sender (`400 WEBHOOK_URL_REFUSED` naming a reason class only, R10); `409 SECRET_KEY_MISSING` without a key
 *    (D12); answers the signing secret ONCE; audited `webhook_set` (host only).
 *  - `DELETE /api/projects/:id/webhook` (admin): audited `webhook_removed` (host only). Deliveries stay in the log.
 *  - `POST /api/projects/:id/webhook/secret` (admin): a new secret, answered once; audited `webhook_secret_rotated`
 *    (host only, never a value).
 *  - `GET  /api/projects/:id/webhook/deliveries` (member): newest first, `limit` ≤ 100, `before` cursor; host only.
 *  - `POST /api/projects/:id/webhook/test` (admin, R16): one per 10 s per project, a `budget.test` delivery, never an
 *    alert row; audited `webhook_tested` (host only). */

import { hasAtMost6Decimals } from '../projects/key-limits.ts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { actorOf } from '../accounts/routes.ts';
import { audit } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { getProject } from '../projects/projects.ts';
import type { WebhookSender } from '../jobs/webhooks.ts';
import { budgetBlock, readSpend, usd } from '../budget/spend.ts';
import { checkWebhookUrl, GuardError, resolveChecked, systemResolver } from './ssrf.ts';
import type { SendDeps } from './send.ts';
import { openWebhook, saveWebhook, WEBHOOK_ROW_SQL, type WebhookRow } from './store.ts';

export const TEST_INTERVAL_MS = 10_000;
const Params = z.object({ id: z.string().min(1).max(64) });
const Limit = z.number().finite().nullable().optional();
const BudgetBody = z.object({ softUsd: Limit, hardUsd: Limit }).strict();
const UrlBody = z.object({ url: z.unknown().optional(), events: z.unknown().optional() }).strict();

/** stage 6.2 (OQ2 = c, §7): the events a webhook receives; a non-empty subset of these (the 0007 CHECK too) */
export const WEBHOOK_EVENTS = ['budget', 'approval'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** checked before any SQL (W1): a non-empty array of known names, duplicates dropped, in WEBHOOK_EVENTS order */
export function parseEvents(v: unknown): WebhookEvent[] {
  const bad = (): HttpProblem => new HttpProblem(400, 'WEBHOOK_EVENTS_INVALID', `events must be a non-empty list of ${WEBHOOK_EVENTS.join(', ')}; to send nothing, remove or disable the webhook`);
  if (!Array.isArray(v) || v.length === 0 || v.length > 10) throw bad();
  for (const e of v) if (typeof e !== 'string' || !(WEBHOOK_EVENTS as readonly string[]).includes(e)) throw bad();
  return WEBHOOK_EVENTS.filter((e) => v.includes(e));
}
const DeliveriesQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.string().max(200).optional() }).strict();

export function testBody(projectId: string, at: Date): Record<string, unknown> {
  return { type: 'budget.test', timestamp: at.toISOString(), data: { projectId, test: true } };
}

const NO_PROJECT = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such project');
const NO_KEY = (): HttpProblem => new HttpProblem(409, 'SECRET_KEY_MISSING', 'webhooks are off: STEWARD_CONSOLE_SECRET_KEY is not set');
/** R10: the reason class only, never the URL or the parse error */
const refused = (reason: string): HttpProblem => new HttpProblem(400, 'WEBHOOK_URL_REFUSED', `the webhook URL was refused: ${reason}`);

/** a limit as numeric text (6 decimals at most, as the ack carries them) */
function limitText(v: number | null, field: 'softUsd' | 'hardUsd'): string | null {
  if (v === null) return null;
  if (!(v > 0) || v > 1e12) throw new HttpProblem(400, 'BUDGET_INVALID', 'a limit must be a positive number of USD (or null to clear it)');
  // review S4 L1: never rounded (1e-7 would have been stored as a $0 hard limit)
  if (!hasAtMost6Decimals(v)) throw new HttpProblem(400, 'BUDGET_INVALID', `${field}: a limit has at most 6 decimals`);
  return v.toFixed(6).replace(/\.?0+$/, '');
}

export function webhookRoutes(app: FastifyInstance, ctx: RouteCtx & { sender: WebhookSender | null; send?: SendDeps }): void {
  const lastTest = new Map<string, number>();
  const { pool } = ctx;

  app.get('/api/projects/:id/budget', { config: { role: 'member' } }, async (req) => {
    const { id } = parse(Params, req.params);
    const s = await readSpend(pool, id);
    if (!s) throw NO_PROJECT();
    // 5.3 (contract §18.3): each alert's newest webhook message for that period and threshold (null: none was queued,
    // i.e. no webhook then); `budget.test` messages are never an alert's delivery (R16)
    const alerts = (await pool.query(
      `SELECT a.threshold, a.limit_usd::text AS l, a.spent_usd::text AS s, a.crossed_at,
              d.status AS d_status, d.attempt AS d_attempt, d.http_status AS d_http, d.error_class AS d_error
         FROM budget_alerts a
         LEFT JOIN LATERAL (
           SELECT status, attempt, http_status, error_class FROM webhook_deliveries w
            WHERE w.project_id = a.project_id AND w.alert_period = a.period AND w.threshold = a.threshold
              AND coalesce(w.body->>'type', '') <> 'budget.test' AND w.serve_key_id IS NULL
            ORDER BY w.created_at DESC, w.id DESC LIMIT 1) d ON true
        WHERE a.project_id = $1 AND a.period = $2::date ORDER BY a.crossed_at`, [id, s.period]))
      .rows.map((a: { threshold: string; l: string; s: string; crossed_at: Date; d_status: string | null; d_attempt: number | null; d_http: number | null; d_error: string | null }) => ({
        threshold: a.threshold, limitUsd: usd(a.l), spentUsd: usd(a.s), crossedAt: a.crossed_at.toISOString(),
        delivery: a.d_status === null ? null : { status: a.d_status, attempt: a.d_attempt ?? 0, httpStatus: a.d_http, errorClass: a.d_error },
      }));
    return { budget: budgetBlock(s), calls: s.calls, unpricedCalls: s.unpricedCalls, alerts };
  });

  app.patch('/api/projects/:id/budget', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const { id } = parse(Params, req.params);
    const b = parse(BudgetBody, req.body);
    return tx(pool, async (c) => {
      const old = (await c.query(`SELECT budget_soft_usd::text AS soft, budget_hard_usd::text AS hard FROM projects WHERE id = $1 FOR UPDATE`, [id])).rows[0] as { soft: string | null; hard: string | null } | undefined;
      if (!old) throw NO_PROJECT();
      const soft = b.softUsd === undefined ? old.soft : limitText(b.softUsd, 'softUsd');
      const hard = b.hardUsd === undefined ? old.hard : limitText(b.hardUsd, 'hardUsd');
      if (soft !== null && hard !== null && Number(soft) > Number(hard)) throw new HttpProblem(400, 'BUDGET_INVALID', 'the soft limit must not be above the hard limit');
      await c.query(`UPDATE projects SET budget_soft_usd = $2::numeric, budget_hard_usd = $3::numeric, updated_at = now() WHERE id = $1`, [id, soft, hard]);
      const n = (x: string | null): number | null => (x === null ? null : usd(x));
      await audit(c, a, { action: 'budget_updated', targetType: 'project', targetId: id, detail: { old: { softUsd: n(old.soft), hardUsd: n(old.hard) }, new: { softUsd: n(soft), hardUsd: n(hard) } }, requestId: req.id });
      return { softUsd: n(soft), hardUsd: n(hard) };
    });
  });

  app.get('/api/projects/:id/webhook', { config: { role: 'member' } }, async (req) => {
    const { id } = parse(Params, req.params);
    if (!(await getProject(pool, id))) throw NO_PROJECT();
    const w = (await pool.query(`SELECT url_host, enabled, disabled_reason, key_id, created_at, updated_at, events FROM project_webhooks WHERE project_id = $1`, [id])).rows[0] as
      { url_host: string; enabled: boolean; disabled_reason: string | null; key_id: string; created_at: Date; updated_at: Date; events: WebhookEvent[] } | undefined;
    // 5.3 (contract §18.5 "secret key not set"): whether this Console can add a webhook at all; never the key or its id
    const secretKey = ctx.config.secrets ? 'set' as const : 'missing' as const;
    if (!w) return { webhook: null, secretKey };
    const keys = ctx.config.secrets;
    const known = keys ? [keys.currentId, ...keys.previousIds].includes(w.key_id) : false;
    const last = (await pool.query(`SELECT status, attempt, http_status, error_class, created_at, finished_at FROM webhook_deliveries WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [id])).rows[0] as
      { status: string; attempt: number; http_status: number | null; error_class: string | null; created_at: Date; finished_at: Date | null } | undefined;
    return {
      webhook: {
        host: w.url_host, enabled: w.enabled, disabledReason: w.disabled_reason, keyKnown: known, events: w.events,
        createdAt: w.created_at.toISOString(), updatedAt: w.updated_at.toISOString(),
        lastDelivery: last ? { status: last.status, attempt: last.attempt, httpStatus: last.http_status, errorClass: last.error_class, createdAt: last.created_at.toISOString(), finishedAt: last.finished_at?.toISOString() ?? null } : null,
      },
      secretKey,
    };
  });

  app.put('/api/projects/:id/webhook', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const { id } = parse(Params, req.params);
    const body = parse(UrlBody, req.body);
    // stage 6.2: `{ url?, events? }`; events are judged before any SQL; events alone change the selection only (no
    // new secret, no URL check)
    const events = body.events === undefined ? null : parseEvents(body.events);
    if (body.url === undefined) {
      if (events === null) throw new HttpProblem(400, 'INVALID_REQUEST', 'send url, events, or both');
      return tx(pool, async (c) => {
        if (!(await getProject(c, id, true))) throw NO_PROJECT();
        const r = await c.query(`UPDATE project_webhooks SET events = $2, updated_at = now() WHERE project_id = $1 RETURNING url_host`, [id, events]);
        if ((r.rowCount ?? 0) === 0) throw new HttpProblem(404, 'NOT_FOUND', 'this project has no webhook');
        const host = (r.rows[0] as { url_host: string }).url_host;
        await audit(c, a, { action: 'webhook_set', targetType: 'project', targetId: id, detail: { host, events }, requestId: req.id });
        return { host, events };
      });
    }
    const keys = ctx.config.secrets;
    if (!keys) throw NO_KEY();
    const chk = checkWebhookUrl(body.url); // R10: never the error object, never the URL
    if (!chk.ok) throw refused(chk.reason);
    try { await resolveChecked(chk.host, ctx.send?.resolver ?? systemResolver, ctx.send?.allow); } catch (err) {
      throw refused(err instanceof GuardError ? err.reason : 'dns');
    }
    return tx(pool, async (c) => {
      if (!(await getProject(c, id, true))) throw NO_PROJECT();
      const saved = (await saveWebhook(c, keys, id, chk.url))!;
      // a new webhook starts with `{budget}` (the column default); a saved one keeps its selection unless `events` is sent
      const ev = (events !== null
        ? await c.query(`UPDATE project_webhooks SET events = $2 WHERE project_id = $1 RETURNING events`, [id, events])
        : await c.query(`SELECT events FROM project_webhooks WHERE project_id = $1`, [id])).rows[0].events as WebhookEvent[];
      await audit(c, a, { action: 'webhook_set', targetType: 'project', targetId: id, detail: { host: saved.host, events: ev }, requestId: req.id });
      return { host: saved.host, secret: saved.secret, events: ev };
    });
  });

  app.delete('/api/projects/:id/webhook', { config: { role: 'admin' } }, async (req, reply) => {
    const a = actorOf(req);
    const { id } = parse(Params, req.params);
    await tx(pool, async (c) => {
      if (!(await getProject(c, id, true))) throw NO_PROJECT();
      const r = await c.query(`DELETE FROM project_webhooks WHERE project_id = $1 RETURNING url_host`, [id]);
      if ((r.rowCount ?? 0) === 0) throw new HttpProblem(404, 'NOT_FOUND', 'this project has no webhook');
      await audit(c, a, { action: 'webhook_removed', targetType: 'project', targetId: id, detail: { host: (r.rows[0] as { url_host: string }).url_host }, requestId: req.id });
    });
    return reply.code(204).send();
  });

  app.post('/api/projects/:id/webhook/secret', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const { id } = parse(Params, req.params);
    const keys = ctx.config.secrets;
    if (!keys) throw NO_KEY();
    return tx(pool, async (c) => {
      if (!(await getProject(c, id, true))) throw NO_PROJECT();
      const row = (await c.query(`${WEBHOOK_ROW_SQL} WHERE w.project_id = $1 FOR UPDATE OF w`, [id])).rows[0] as WebhookRow | undefined;
      if (!row) throw new HttpProblem(404, 'NOT_FOUND', 'this project has no webhook');
      let url: URL;
      try { url = new URL(openWebhook(keys, row).url); } catch { throw new HttpProblem(409, 'WEBHOOK_KEY_UNKNOWN', 'the webhook was sealed under a key this Console does not have; save the URL again'); }
      const saved = (await saveWebhook(c, keys, id, url))!;
      await audit(c, a, { action: 'webhook_secret_rotated', targetType: 'project', targetId: id, detail: { host: saved.host }, requestId: req.id });
      return { secret: saved.secret };
    });
  });

  app.get('/api/projects/:id/webhook/deliveries', { config: { role: 'member' } }, async (req) => {
    const { id } = parse(Params, req.params);
    const q = parse(DeliveriesQuery, req.query);
    if (!(await getProject(pool, id))) throw NO_PROJECT();
    let cur: [string, string] | null = null;
    if (q.before !== undefined) {
      const m = /^(\d{1,20})_([0-9a-f-]{36})$/.exec(q.before);
      if (!m) throw new HttpProblem(400, 'INVALID_CURSOR', 'before is not a cursor from this list');
      cur = [m[1]!, m[2]!];
    }
    const rows = (await pool.query(
      `SELECT id, alert_period, threshold, body->>'type' AS type, serve_key_id, attempt, status, http_status, error_class, url_host, next_attempt_at, created_at, finished_at,
              (extract(epoch FROM created_at) * 1000000)::bigint::text AS us
         FROM webhook_deliveries WHERE project_id = $1
          AND ($2::bigint IS NULL OR (created_at, id) < (to_timestamp($2::bigint / 1000000.0), $3::uuid))
        ORDER BY created_at DESC, id DESC LIMIT $4`, [id, cur?.[0] ?? null, cur?.[1] ?? null, q.limit + 1])).rows as
      { id: string; alert_period: Date | null; threshold: string | null; type: string | null; serve_key_id: string | null; attempt: number; status: string; http_status: number | null; error_class: string | null; url_host: string | null; next_attempt_at: Date | null; created_at: Date; finished_at: Date | null; us: string }[];
    const page = rows.slice(0, q.limit);
    return {
      deliveries: page.map((d) => ({
        id: d.id, type: d.type, threshold: d.threshold, period: d.alert_period ? d.alert_period.toISOString().slice(0, 7) : null, serveKeyId: d.serve_key_id,
        attempt: d.attempt, status: d.status, httpStatus: d.http_status, errorClass: d.error_class, host: d.url_host,
        nextAttemptAt: d.next_attempt_at?.toISOString() ?? null, createdAt: d.created_at.toISOString(), finishedAt: d.finished_at?.toISOString() ?? null,
      })),
      next: rows.length > q.limit ? `${page.at(-1)!.us}_${page.at(-1)!.id}` : null,
    };
  });

  app.post('/api/projects/:id/webhook/test', { config: { role: 'admin' } }, async (req, reply) => {
    const a = actorOf(req);
    const { id } = parse(Params, req.params);
    if (!ctx.config.secrets) throw NO_KEY();
    const now = ctx.now();
    const last = lastTest.get(id);
    if (last !== undefined && now.getTime() - last < TEST_INTERVAL_MS) {
      const wait = Math.ceil((TEST_INTERVAL_MS - (now.getTime() - last)) / 1000);
      throw new HttpProblem(429, 'RATE_LIMITED', 'one test per 10 seconds per project; retry later', { 'retry-after': String(wait) });
    }
    const deliveryId = randomUUID();
    const out = await tx(pool, async (c) => {
      if (!(await getProject(c, id, true))) throw NO_PROJECT();
      const w = (await c.query(`SELECT url_host, enabled FROM project_webhooks WHERE project_id = $1`, [id])).rows[0] as { url_host: string; enabled: boolean } | undefined;
      if (!w) throw new HttpProblem(404, 'NOT_FOUND', 'this project has no webhook');
      if (!w.enabled) throw new HttpProblem(409, 'WEBHOOK_DISABLED', 'the webhook is disabled; save it again to enable it');
      await c.query(
        `INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body, url_host) VALUES ($1, $2, 'pending', now(), $3::jsonb, $4)`,
        [deliveryId, id, JSON.stringify(testBody(id, now)), w.url_host]);
      await audit(c, a, { action: 'webhook_tested', targetType: 'project', targetId: id, detail: { host: w.url_host }, requestId: req.id });
      return { deliveryId, host: w.url_host };
    });
    lastTest.set(id, now.getTime());
    ctx.sender?.wake();
    return reply.code(202).send(out);
  });
}
