/** Webhook routes of stage 5.2 (phase-5 plan §10, R16, owner OQ2 = yes). `POST /api/projects/:id/webhook/test`:
 *  admin, audited `webhook_tested` (host only), at most one per 10 s per project (`429 RATE_LIMITED` with
 *  `Retry-After`), queued as a `budget.test` delivery through the same guard, sender and delivery log, never an alert
 *  row. Chunk C adds GET/PUT/DELETE of the webhook, the secret replacement and the delivery list here. */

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

export const TEST_INTERVAL_MS = 10_000;
const Params = z.object({ id: z.string().min(1).max(64) });

export function testBody(projectId: string, at: Date): Record<string, unknown> {
  return { type: 'budget.test', timestamp: at.toISOString(), data: { projectId, test: true } };
}

export function webhookRoutes(app: FastifyInstance, ctx: RouteCtx & { sender: WebhookSender | null }): void {
  const lastTest = new Map<string, number>();

  app.post('/api/projects/:id/webhook/test', { config: { role: 'admin' } }, async (req, reply) => {
    const a = actorOf(req);
    const { id } = parse(Params, req.params);
    if (!ctx.config.secrets) throw new HttpProblem(409, 'SECRET_KEY_MISSING', 'webhooks are off: STEWARD_CONSOLE_SECRET_KEY is not set');
    const now = ctx.now();
    const last = lastTest.get(id);
    if (last !== undefined && now.getTime() - last < TEST_INTERVAL_MS) {
      const wait = Math.ceil((TEST_INTERVAL_MS - (now.getTime() - last)) / 1000);
      throw new HttpProblem(429, 'RATE_LIMITED', 'one test per 10 seconds per project; retry later', { 'retry-after': String(wait) });
    }
    const deliveryId = randomUUID();
    const out = await tx(ctx.pool, async (c) => {
      if (!(await getProject(c, id, true))) throw new HttpProblem(404, 'NOT_FOUND', 'no such project');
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
