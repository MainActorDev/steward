/** `/api` approvals (phase-6 plan §6.4, D7, D8, D10, D11, D13, D14, D17):
 *  - `GET /api/projects/:id/approvals?state=pending|decided&cursor=&limit=` (member): `pending` = the inbox, rows still
 *    pending and not expired, soonest expiry first, each with `appGone` (D11: no parked poll here AND no poll for 30 s);
 *    `decided` = the history, every ended row newest first by `coalesce(decided_at, expires_at)` — including pending
 *    rows past their expiry that nobody has read yet, listed `expired` (D10 lazy expiry: their `decided_at` is still
 *    NULL) — keyset-paged on that time in microseconds + id. Args are the stored, redacted TEXT, never parsed (p4 part
 *    2: a credential marker can leave it invalid JSON). Every answer carries the server's `now` (countdowns).
 *  - `POST /api/projects/:id/approvals/:approvalId/decision` (admin; CSRF by the global `/api` hook, V10): the body is
 *    checked before any SQL (V8: U+0000 / a lone surrogate anywhere in the edited args → 400 naming the field; the
 *    edited args must not match a built-in secret class → 400 `APPROVAL_EDIT_SECRET`); D8: edit only on args with 0
 *    redactions that were not cut; D7: one conditional `UPDATE … WHERE state = 'pending' AND expires_at > now()` and
 *    the `approval_decided` audit row in one transaction — no row → the current state decides: the same decision by
 *    the same actor → 200, else 409 (`APPROVAL_ALREADY_DECIDED` naming who, `APPROVAL_EXPIRED` (D17's server fence),
 *    `APPROVAL_CANCELLED`); the parked poll is woken and the SSE event published only AFTER the commit. */

import type { FastifyInstance } from 'fastify';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { redactText } from '@mainactordev/steward/console/redact';
import { actorOf } from '../accounts/routes.ts';
import { audit, type Actor } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { isPoisoned, sanitizeText } from '../ingest/poison.ts';
import { getProject } from '../projects/projects.ts';
import { decodeCursor, encodeCursor, filterHash } from '../read/cursor.ts';
import { APPROVAL_ARGS_MAX_BYTES, APPROVAL_COLS, approvalRow, readApproval, type ApprovalRow, type ApprovalState } from './store.ts';
import { APP_GONE_AFTER_MS, appGone, type ApprovalWaiters } from './waiters.ts';

export const REASON_MAX_CHARS = 500;
const PENDING_MAX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** §6.4: one inbox/history row */
export interface ApiApproval {
  id: string; tool: string; args: string; argsRedactions: number; argsTruncated: boolean; editable: boolean;
  runId: string; spanId: string; traceId: string; sessionId: string | null;
  state: ApprovalState; outcome: 'too_late' | null; appGone: boolean;
  createdAt: string; expiresAt: string; decidedAt: string | null; lastPolledAt: string | null;
  decidedBy: string | null; reason: string | null; editedArgs: unknown;
  /** 6.3: the app was not waiting when the person decided: recorded, nothing ran */
  decidedAppGone: boolean;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
export const editable = (r: Pick<ApprovalRow, 'argsRedactions' | 'argsTruncated'>): boolean => r.argsRedactions === 0 && !r.argsTruncated;

function toApi(r: ApprovalRow, gone: boolean): ApiApproval {
  return {
    id: r.id, tool: r.tool, args: r.args, argsRedactions: r.argsRedactions, argsTruncated: r.argsTruncated, editable: editable(r),
    runId: r.runId, spanId: r.spanId, traceId: r.traceId, sessionId: r.sessionId,
    state: r.state, outcome: r.outcome, appGone: gone,
    createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString(),
    // an unread expired row ended at its expiry (the lazy write would set exactly this)
    decidedAt: iso(r.decidedAt ?? (r.state === 'expired' ? r.expiresAt : null)), lastPolledAt: iso(r.lastPolledAt),
    decidedBy: r.deciderLabel, reason: r.reason, editedArgs: r.state === 'edited' ? r.editedArgs : null,
    decidedAppGone: r.decidedAppGone,
  };
}

const COLS = APPROVAL_COLS;
const toRow = approvalRow;

function parseDecision(body: unknown): z.output<typeof DecisionBody> {
  const r = DecisionBody.safeParse(body ?? {});
  if (!r.success) throw new HttpProblem(400, 'APPROVAL_INVALID', `invalid field(s): ${[...new Set(r.error.issues.map((i) => (i.path.length ? i.path.join('.') : 'body')))].join(', ')}`);
  return r.data;
}

const ListQuery = z.object({
  state: z.enum(['pending', 'decided']).default('pending'),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

const DecisionBody = z.object({
  decision: z.enum(['approve', 'deny', 'edit']),
  reason: z.string().max(REASON_MAX_CHARS).optional(),
  args: z.unknown().optional(),
}).strict();

/** the path of the first key or string value holding U+0000 or a lone surrogate (V8), or null */
export function poisonPath(v: unknown, path = 'args'): string | null {
  if (typeof v === 'string') return isPoisoned(v) ? path : null;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const p = poisonPath(v[i], `${path}[${i}]`); if (p) return p; } return null; }
  if (v !== null && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (isPoisoned(k)) return `${path} (a key)`;
      const p = poisonPath(x, `${path}.${k}`);
      if (p) return p;
    }
  }
  return null;
}

const STATE_OF = { approve: 'approved', deny: 'denied', edit: 'edited' } as const;
const sameActor = (r: ApprovalRow, a: Actor): boolean => (a.userId !== null ? r.deciderUserId === a.userId : r.deciderUserId === null && r.deciderLabel === a.label);

/** 409 with the current state and, for a decision, who made it and when (6.3: the inbox's "Already approved by X"
 *  notice says how long ago, approvals.js:106) */
class DecisionRefused extends HttpProblem {
  constructor(code: string, detail: string, readonly state: ApprovalState, readonly by: string | null, readonly at: Date | null = null) { super(409, code, detail); }
  override get body() { return { ...super.body, state: this.state, ...(this.by !== null ? { decidedBy: this.by } : {}), ...(this.at !== null ? { decidedAt: this.at.toISOString() } : {}) }; }
}

export interface ApprovalsApiCtx extends RouteCtx {
  waiters: ApprovalWaiters;
  /** after a committed change: the SSE `approvals` event (D12) */
  onChange: (projectId: string) => void;
}

type P = { Params: { id: string } };
type PA = { Params: { id: string; approvalId: string } };

export function approvalsApiRoutes(app: FastifyInstance, ctx: ApprovalsApiCtx): void {
  const { pool } = ctx;
  const must = async (id: string): Promise<void> => { if (!(await getProject(pool, id))) throw new HttpProblem(404, 'NOT_FOUND', 'no such project'); };
  const notFound = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such approval in this project');

  app.get<P>('/api/projects/:id/approvals', { config: { role: 'member' } }, async (req) => {
    const q = parse(ListQuery, req.query);
    await must(req.params.id);
    const projectId = req.params.id;
    const now = (await pool.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
    if (q.state === 'pending') {
      if (q.cursor !== undefined) throw new HttpProblem(400, 'INVALID_CURSOR', 'the pending list has one page');
      // `total` (6.3: "500 of N"): the window count runs before the LIMIT, so it is the full pending count
      const r = await pool.query(`SELECT ${COLS}, count(*) OVER ()::int AS total FROM approvals WHERE project_id = $1 AND state = 'pending' AND expires_at > now()
        ORDER BY expires_at, id LIMIT ${PENDING_MAX}`, [projectId]);
      const rows = r.rows.map(toRow);
      return {
        now: now.toISOString(), next: null, total: (r.rows[0] as { total?: number } | undefined)?.total ?? 0,
        approvals: rows.map((x) => toApi(x, appGone(ctx.waiters.isParked(projectId, x.id), x.lastPolledAt, x.createdAt, now.getTime()))),
      };
    }
    const f = filterHash({ state: 'decided' });
    const c = q.cursor !== undefined ? decodeCursor(q.cursor, 'approvals', f) : null;
    if (c && (c.d !== 'older' || !UUID.test(c.id))) throw new HttpProblem(400, 'INVALID_CURSOR', 'the cursor is not valid; start again from the first page');
    // ended = coalesce(decided_at, expires_at): an unread expired row ends at its expiry (the chunk-A condition)
    const r = await pool.query(
      `SELECT ${COLS}, (extract(epoch FROM coalesce(decided_at, expires_at)) * 1000000)::bigint::text AS t_us
         FROM approvals
        WHERE project_id = $1 AND (state <> 'pending' OR expires_at <= now())
          AND ($2::bigint IS NULL OR (coalesce(decided_at, expires_at), id) < ('epoch'::timestamptz + $2::bigint * interval '1 microsecond', $3::uuid))
        ORDER BY coalesce(decided_at, expires_at) DESC, id DESC LIMIT $4`,
      [projectId, c ? c.t : null, c ? c.id : null, q.limit + 1]);
    const more = r.rows.length > q.limit;
    const page = r.rows.slice(0, q.limit);
    const last = page.at(-1) as Record<string, unknown> | undefined;
    return {
      now: now.toISOString(), total: null,
      next: more && last ? encodeCursor({ k: 'approvals', d: 'older', t: last['t_us'] as string, id: last['id'] as string, f }) : null,
      approvals: page.map((x) => toApi(toRow(x), false)),
    };
  });

  app.post<PA>('/api/projects/:id/approvals/:approvalId/decision', { config: { role: 'admin' } }, async (req) => {
    const actor = actorOf(req);
    const projectId = req.params.id;
    // V8 and D8's secret refusal: the whole body is judged before any SQL
    const b = parseDecision(req.body);
    let edited: Record<string, unknown> | null = null;
    if (b.decision === 'edit') {
      const a = b.args;
      if (a === null || typeof a !== 'object' || Array.isArray(a)) throw new HttpProblem(400, 'APPROVAL_INVALID', 'args: must be a JSON object');
      const bad = poisonPath(a);
      if (bad !== null) throw new HttpProblem(400, 'APPROVAL_INVALID', `${bad}: holds U+0000 or an unpaired surrogate`);
      const text = JSON.stringify(a);
      if (Buffer.byteLength(text, 'utf8') > APPROVAL_ARGS_MAX_BYTES) throw new HttpProblem(400, 'APPROVAL_INVALID', `args: larger than ${APPROVAL_ARGS_MAX_BYTES} bytes`);
      if (redactText(text, { kind: 'approval.edit', runId: '', spanId: '' }).redactions > 0) {
        throw new HttpProblem(400, 'APPROVAL_EDIT_SECRET', 'the edited arguments contain a value that looks like a secret; secrets cannot be entered here');
      }
      edited = a as Record<string, unknown>;
    } else if (b.args !== undefined) {
      throw new HttpProblem(400, 'APPROVAL_INVALID', 'args: only an edit sends arguments');
    }
    const reason = b.reason !== undefined && b.reason.trim() !== '' ? sanitizeText(b.reason) : null;
    if (!UUID.test(req.params.approvalId)) throw notFound();
    await must(projectId);
    const id = req.params.approvalId.toLowerCase();

    const cur = await readApproval(pool, projectId, id, { touch: false });
    if (!cur) throw notFound();
    if (cur.changed) { ctx.waiters.wake(projectId, id); ctx.onChange(projectId); } // expiry written by this read
    if (b.decision === 'edit' && cur.row.state === 'pending' && !editable(cur.row)) {
      throw new HttpProblem(400, 'APPROVAL_EDIT_NOT_ALLOWED', 'the arguments were redacted or cut, so they cannot be edited; approve or deny');
    }
    const state = STATE_OF[b.decision];
    // D7: one conditional UPDATE and the audit row in one transaction
    const won = await tx(pool, async (c) => {
      const r = await c.query(
        // 6.3: `decided_app_gone` by D11's rule at this moment, on the database clock (no parked poll, and no poll —
        // or creation — within APP_GONE_AFTER_MS)
        `UPDATE approvals SET state = $3, decided_at = now(), decider_user_id = $4, decider_label = $5, reason = $6, edited_args = $7::jsonb,
                decided_app_gone = (NOT $8::boolean AND coalesce(last_polled_at, created_at) < now() - $9::int * interval '1 millisecond')
          WHERE id = $1 AND project_id = $2 AND state = 'pending' AND expires_at > now()
            AND ($3 <> 'edited' OR (args_redactions = 0 AND NOT args_truncated))
          RETURNING ${COLS}`,
        [id, projectId, state, actor.userId, actor.label, reason, edited === null ? null : JSON.stringify(edited), ctx.waiters.isParked(projectId, id), APP_GONE_AFTER_MS]);
      if (!r.rows[0]) return null;
      const row = toRow(r.rows[0]);
      await audit(c, actor, {
        action: 'approval_decided', targetType: 'approval', targetId: id, requestId: req.id,
        detail: { projectId, tool: row.tool, runId: row.runId, decision: state, edited: state === 'edited', hasReason: reason !== null },
      });
      return row;
    });
    if (won) {
      // after the commit: the parked poll re-reads the decided row; the inbox refetches
      ctx.waiters.wake(projectId, id);
      ctx.onChange(projectId);
      return toApi(won, false);
    }
    const now = await readApproval(pool, projectId, id, { touch: false });
    if (!now) throw notFound();
    if (now.changed) { ctx.waiters.wake(projectId, id); ctx.onChange(projectId); }
    const r = now.row;
    if (r.state === 'expired') throw new DecisionRefused('APPROVAL_EXPIRED', 'the approval expired before the decision', r.state, null);
    if (r.state === 'cancelled') throw new DecisionRefused('APPROVAL_CANCELLED', 'the run was stopped; the approval was cancelled', r.state, null);
    if (r.state === state && sameActor(r, actor) && (state !== 'edited' || isDeepStrictEqual(r.editedArgs, edited))) return toApi(r, false); // a double click (jsonb reorders keys, so compare values, not text)
    if (r.state === 'pending') throw new HttpProblem(400, 'APPROVAL_EDIT_NOT_ALLOWED', 'the arguments were redacted or cut, so they cannot be edited; approve or deny');
    throw new DecisionRefused('APPROVAL_ALREADY_DECIDED', `already ${r.state} by ${r.deciderLabel ?? 'an approver'}`, r.state, r.deciderLabel, r.decidedAt);
  });
}
