/** The approvals store (phase-6 plan §7, D5, D6, D10, D11, D19). Short statements only: no caller holds a client while
 *  it waits (D3/D4), so every function takes the pool (or a transaction's client) and returns at once.
 *  - create (D5): `INSERT … ON CONFLICT (project_id, span_id) DO UPDATE SET <no-op> RETURNING …, (xmax = 0)` — always
 *    returns the row under concurrency (p3b: the `DO NOTHING` + re-select form answers with no row 14–17 % of the time);
 *    the expiry is computed AND clamped on the Console's clock in SQL (D6: `now() + clamp(expiresInMs, 1 s, 30 min)`);
 *  - reads report `expired` for a pending row past its expiry, and write it lazily (D10): `state = 'expired'`,
 *    `decided_at = expires_at` (the moment it ended, so retention and the history index treat it like any final row);
 *  - the poll's read writes `last_polled_at` at most once per 10 s (D11), and never when the caller says not to (a
 *    waiter whose client went away, D18);
 *  - cancel (D11): `pending` → `cancelled` while not expired; a decided row is unchanged;
 *  - the too-late report (D19): `outcome = 'too_late'` on an `approved`/`edited` row only, decision unchanged,
 *    idempotent.
 *  Every function says whether it changed a row (`changed`), so the routes can publish the SSE `approvals` event. */

import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

export type ApprovalState = 'pending' | 'approved' | 'denied' | 'edited' | 'expired' | 'cancelled';

/** D6: the server's clamp on `expiresInMs` */
export const APPROVAL_MIN_EXPIRES_MS = 1_000;
export const APPROVAL_MAX_EXPIRES_MS = 30 * 60_000;
/** the SDK cuts args at 64 KiB (`APPROVAL_ARGS_MAX_BYTES` in src/console/approvals.ts); the Console re-cuts after its
 *  markers (the phase-4 `STORED_MAX_BYTES`) */
export const APPROVAL_ARGS_MAX_BYTES = 65_536;
/** D11: `last_polled_at` is written at most this often per row */
export const LAST_POLLED_EVERY_S = 10;

export interface ApprovalRow {
  id: string; projectId: string; spanId: string; runId: string; traceId: string; sessionId: string | null;
  tool: string; args: string; argsSha256: Buffer; argsBytes: number; argsRedactions: number; argsTruncated: boolean;
  state: ApprovalState; createdAt: Date; expiresAt: Date; lastPolledAt: Date | null; decidedAt: Date | null;
  deciderUserId: string | null; deciderLabel: string | null; reason: string | null; editedArgs: unknown; outcome: 'too_late' | null;
  /** 6.3: the app was not waiting when the person decided (D11 at that moment) */
  decidedAppGone: boolean;
}

/** the row as read now: `state` is `expired` for a pending row past its expiry even before the lazy write (D10) */
const COLS = `id, project_id, span_id, run_id, trace_id, session_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated,
  CASE WHEN state = 'pending' AND expires_at <= now() THEN 'expired' ELSE state END AS state,
  created_at, expires_at, last_polled_at, decided_at, decider_user_id, decider_label, reason, edited_args, outcome, decided_app_gone`;

interface DbRow {
  id: string; project_id: string; span_id: string; run_id: string; trace_id: string; session_id: string | null;
  tool: string; args: string; args_sha256: Buffer; args_bytes: number; args_redactions: number; args_truncated: boolean;
  state: ApprovalState; created_at: Date; expires_at: Date; last_polled_at: Date | null; decided_at: Date | null;
  decider_user_id: string | null; decider_label: string | null; reason: string | null; edited_args: unknown; outcome: 'too_late' | null;
  decided_app_gone: boolean;
}

const toRow = (r: DbRow): ApprovalRow => ({
  id: r.id, projectId: r.project_id, spanId: r.span_id, runId: r.run_id, traceId: r.trace_id, sessionId: r.session_id,
  tool: r.tool, args: r.args, argsSha256: r.args_sha256, argsBytes: r.args_bytes, argsRedactions: r.args_redactions, argsTruncated: r.args_truncated,
  state: r.state, createdAt: r.created_at, expiresAt: r.expires_at, lastPolledAt: r.last_polled_at, decidedAt: r.decided_at,
  deciderUserId: r.decider_user_id, deciderLabel: r.decider_label, reason: r.reason, editedArgs: r.edited_args, outcome: r.outcome,
  decidedAppGone: r.decided_app_gone,
});

type Db = Pool | PoolClient;

/** for the `/api` routes and the trace read: the same column list and row mapping */
export const APPROVAL_COLS = COLS;
export const approvalRow = (r: unknown): ApprovalRow => toRow(r as DbRow);

/** SHA-256 of the args text as the SDK sent it (before the Console's redaction): a resend is compared by this */
export const argsSha256 = (sdkArgs: string): Buffer => createHash('sha256').update(sdkArgs, 'utf8').digest();

export interface NewApproval {
  projectId: string; spanId: string; runId: string; traceId: string; sessionId: string | null; tool: string;
  /** the stored text: redacted by the SDK and again by the Console, cut at 64 KiB */
  args: string;
  /** of the SDK's text, before the Console's pass */
  argsSha256: Buffer;
  /** SDK + Console redactions */
  argsRedactions: number;
  argsTruncated: boolean;
  /** asked by the SDK; clamped here to [1 s, 30 min] on the Console's clock */
  expiresInMs: number;
}

/** the same call posted again (D5): same tool, same run and the same args as sent */
export const sameCall = (row: ApprovalRow, a: Pick<NewApproval, 'tool' | 'runId' | 'argsSha256'>): boolean =>
  row.tool === a.tool && row.runId === a.runId && row.argsSha256.equals(a.argsSha256);

export async function findBySpan(db: Db, projectId: string, spanId: string): Promise<ApprovalRow | null> {
  const r = await db.query<DbRow>(`SELECT ${COLS} FROM approvals WHERE project_id = $1 AND span_id = $2`, [projectId, spanId]);
  return r.rows[0] ? toRow(r.rows[0]) : null;
}

/** OQ2 (c): the `approval.requested` webhook message, queued with the row (same statement) for an enabled webhook with
 *  `approval` ticked. 5.2's payload style (`type`, `timestamp`, `data`); no args, no reason — the inbox link is where a
 *  person sees the call. `inboxUrl` = `<STEWARD_CONSOLE_PUBLIC_URL>/p/<projectId>/approvals` (6.3's route). */
export interface ApprovalNotice { inboxUrl: string; at: Date }

/** D5 + D6 (+ OQ2 c): the row for (project, span), created when new; `deliveryId` when a new row queued a message */
export async function createApproval(db: Db, a: NewApproval, notice?: ApprovalNotice): Promise<{ row: ApprovalRow; created: boolean; deliveryId: string | null }> {
  const r = await db.query<DbRow & { created: boolean; delivery_id: string | null }>(
    `WITH a AS (
       INSERT INTO approvals (project_id, span_id, run_id, trace_id, session_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, octet_length($7), $9, $10,
               now() + least(greatest($11::bigint, ${APPROVAL_MIN_EXPIRES_MS}), ${APPROVAL_MAX_EXPIRES_MS}) * interval '1 millisecond')
       ON CONFLICT (project_id, span_id) DO UPDATE SET project_id = EXCLUDED.project_id
       RETURNING ${COLS}, (xmax = 0) AS created),
     d AS (
       INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body, url_host)
       SELECT gen_random_uuid(), a.project_id, 'pending', now(),
              jsonb_build_object('type', 'approval.requested', 'timestamp', $12::text,
                'data', jsonb_build_object('projectId', a.project_id, 'approvalId', a.id, 'tool', a.tool, 'runId', a.run_id,
                  'expiresAt', to_char(a.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'inboxUrl', $13::text)),
              w.url_host
         FROM a JOIN project_webhooks w ON w.project_id = a.project_id AND w.enabled AND 'approval' = ANY(w.events)
        WHERE a.created AND $13::text IS NOT NULL
       RETURNING id)
     SELECT a.*, (SELECT id FROM d) AS delivery_id FROM a`,
    [a.projectId, a.spanId, a.runId, a.traceId, a.sessionId, a.tool, a.args, a.argsSha256, Math.min(a.argsRedactions, 2_147_483_647), a.argsTruncated, a.expiresInMs,
      notice ? notice.at.toISOString() : null, notice ? notice.inboxUrl : null]);
  const row = r.rows[0]!;
  return { row: toRow(row), created: row.created, deliveryId: row.delivery_id };
}

/** D10: a pending row past its expiry becomes `expired` (ended at its expiry time); true when this call wrote it */
export async function expireIfDue(db: Db, projectId: string, id: string): Promise<boolean> {
  const r = await db.query(`UPDATE approvals SET state = 'expired', decided_at = expires_at
    WHERE id = $1 AND project_id = $2 AND state = 'pending' AND expires_at <= now()`, [id, projectId]);
  return (r.rowCount ?? 0) > 0;
}

/** the row of `projectId` (null for another project's id, or none); `touch` = this read is a poll (D11) */
export async function readApproval(db: Db, projectId: string, id: string, o: { touch: boolean }): Promise<{ row: ApprovalRow; changed: boolean } | null> {
  const changed = await expireIfDue(db, projectId, id);
  if (o.touch) {
    await db.query(`UPDATE approvals SET last_polled_at = now()
      WHERE id = $1 AND project_id = $2 AND (last_polled_at IS NULL OR last_polled_at < now() - interval '${LAST_POLLED_EVERY_S} seconds')`, [id, projectId]);
  }
  const r = await db.query<DbRow>(`SELECT ${COLS} FROM approvals WHERE id = $1 AND project_id = $2`, [id, projectId]);
  return r.rows[0] ? { row: toRow(r.rows[0]), changed } : null;
}

/** D11: Stop → `cancelled` (only a pending, unexpired row); null when the row is not this project's */
export async function cancelApproval(db: Db, projectId: string, id: string): Promise<{ state: ApprovalState; changed: boolean } | null> {
  const r = await db.query<{ state: ApprovalState }>(`UPDATE approvals SET state = 'cancelled', decided_at = now()
    WHERE id = $1 AND project_id = $2 AND state = 'pending' AND expires_at > now() RETURNING state`, [id, projectId]);
  if (r.rows[0]) return { state: r.rows[0].state, changed: true };
  const cur = await readApproval(db, projectId, id, { touch: false });
  return cur ? { state: cur.row.state, changed: cur.changed } : null;
}

/** D19: the app discarded an approve that reached it after its deadline; null when the row is not this project's */
export async function reportTooLate(db: Db, projectId: string, id: string): Promise<{ state: ApprovalState; changed: boolean } | null> {
  const r = await db.query<{ state: ApprovalState }>(`UPDATE approvals SET outcome = 'too_late'
    WHERE id = $1 AND project_id = $2 AND state IN ('approved', 'edited') AND outcome IS NULL RETURNING state`, [id, projectId]);
  if (r.rows[0]) return { state: r.rows[0].state, changed: true };
  const cur = await readApproval(db, projectId, id, { touch: false });
  return cur ? { state: cur.row.state, changed: cur.changed } : null;
}

/** §6.3: the `/v1` answer (a decision block only once a person decided) */
export interface V1Answer {
  id: string; state: ApprovalState; expiresAt: string;
  decision?: { by: string; reason?: string; editedArgs?: unknown };
}

export function v1Answer(row: ApprovalRow): V1Answer {
  const decided = row.state === 'approved' || row.state === 'denied' || row.state === 'edited';
  return {
    id: row.id, state: row.state, expiresAt: row.expiresAt.toISOString(),
    ...(decided ? {
      decision: {
        by: row.deciderLabel ?? 'an approver',
        ...(row.reason !== null ? { reason: row.reason } : {}),
        ...(row.state === 'edited' ? { editedArgs: row.editedArgs } : {}),
      },
    } : {}),
  };
}
