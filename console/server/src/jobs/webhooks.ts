/** The webhook sender (phase-5 plan D10, D14, N1, R5, R6): its own loop on the jobs leader, woken in-process on an
 *  alert or test insert, otherwise polling every ~1 s. Each round:
 *   1. CLAIM in one short transaction: due rows (`pending` with `next_attempt_at <= now`, or `sending` whose lease
 *      expired) `FOR UPDATE SKIP LOCKED`, at most one per project, up to the free slots of the cap (16), and never a
 *      project that already has a send in flight; set `sending`, `lease_until = now + 30 s`, `attempt + 1`; commit.
 *   2. SEND with no DB connection or row lock held (a fresh timestamp and signature per attempt, the same webhook-id).
 *   3. RECORD in one short statement `WHERE id = $1 AND status = 'sending' AND attempt = $n`.
 *  Delivery is at-least-once: a leader that dies mid-send leaves the row `sending`; it is re-claimed after its lease
 *  and re-sent with the same `webhook-id`. Retries: 3 attempts (0, ~5 s, ~5 min, ±20 %). `410` disables the webhook
 *  (audited, actor `system`). With no sender running (jobs off everywhere) rows stay `pending`. */

import type { Pool } from 'pg';
import { audit, SYSTEM_ACTOR } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { SecretKeys } from '../webhooks/box.ts';
import { retryable, sendAttempt, type AttemptResult, type SendDeps } from '../webhooks/send.ts';
import { webhookHeaders } from '../webhooks/sign.ts';
import { openWebhook, WEBHOOK_ROW_SQL, type WebhookRow } from '../webhooks/store.ts';

export const SENDER_CAP = 16;
export const LEASE_MS = 30_000;
export const POLL_MS = 1_000;
export const MAX_ATTEMPTS = 3;
/** delay before attempt n+1 after attempt n failed (index = attempts made so far) */
export const RETRY_DELAYS_MS = [0, 5_000, 300_000];

export interface WebhookSenderDeps {
  pool: Pool;
  keys: SecretKeys;
  now?: () => Date;
  log?: (level: 'info' | 'warn', msg: string, extra?: Record<string, unknown>) => void;
  send?: SendDeps;
  cap?: number;
  pollMs?: number;
  /** jitter factor in [-0.2, 0.2] (test seam; default random) */
  jitter?: () => number;
}

export interface WebhookSender {
  start(): void;
  stop(): Promise<void>;
  wake(): void;
  /** one claim round (tests); resolves when this round's sends have been recorded */
  round(): Promise<number>;
  running(): boolean;
  inFlight(): number;
}

interface Claimed { id: string; project_id: string; attempt: number; body: unknown; wh: WebhookRow }

export function createWebhookSender(d: WebhookSenderDeps): WebhookSender {
  const now = d.now ?? (() => new Date());
  const cap = d.cap ?? SENDER_CAP;
  const log = d.log ?? (() => undefined);
  const jitter = d.jitter ?? (() => (Math.random() * 0.4) - 0.2);
  const busy = new Set<string>(); // projects with a send in flight on this instance
  const sends = new Set<Promise<void>>();
  let started = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let claiming: Promise<number> | null = null;
  let again = false;

  const claim = async (): Promise<Claimed[]> => {
    const free = cap - busy.size;
    if (free <= 0) return [];
    const at = now();
    const known = [d.keys.currentId, ...d.keys.previousIds];
    return tx(d.pool, async (c) => {
      const due = (await c.query(
        `SELECT d.id, d.project_id FROM webhook_deliveries d
          -- greatest(): a row inserted with PostgreSQL's now() (microseconds) is due at once even when the JS clock (ms)
          -- reads the same millisecond; an injected clock ahead of the database still decides (tests)
          WHERE ((d.status = 'pending' AND d.next_attempt_at <= greatest($1::timestamptz, now())) OR (d.status = 'sending' AND d.lease_until < greatest($1::timestamptz, now())))
            AND NOT (d.project_id = ANY($2::text[]))
            AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = d.project_id) -- phase-9 D19 (site 5): never send for a project being deleted
            AND NOT EXISTS (SELECT 1 FROM project_webhooks w WHERE w.project_id = d.project_id AND NOT (w.key_id = ANY($3::text[])))
          ORDER BY d.next_attempt_at NULLS FIRST, d.created_at
          LIMIT 500 FOR UPDATE SKIP LOCKED`, [at, [...busy], known])).rows as { id: string; project_id: string }[];
      if (due.length === 0) return [];
      // projects with a live lease elsewhere (another instance's send in flight) are skipped
      const live = new Set(((await c.query(`SELECT DISTINCT project_id FROM webhook_deliveries WHERE status = 'sending' AND lease_until >= $1 AND project_id = ANY($2::text[])`,
        [at, [...new Set(due.map((r) => r.project_id))]])).rows as { project_id: string }[]).map((r) => r.project_id));
      const pick: string[] = [];
      const seen = new Set<string>();
      for (const r of due) {
        if (pick.length >= free) break;
        if (seen.has(r.project_id) || live.has(r.project_id)) continue;
        seen.add(r.project_id);
        pick.push(r.id);
      }
      if (pick.length === 0) return [];
      const rows = (await c.query(
        `WITH u AS (UPDATE webhook_deliveries SET status = 'sending', lease_until = $2::timestamptz + make_interval(secs => $3 / 1000.0), attempt = attempt + 1
                     WHERE id = ANY($1::uuid[]) RETURNING id, project_id, attempt, body)
         SELECT u.id, u.project_id, u.attempt, u.body, row_to_json(w) AS wh FROM u
           LEFT JOIN (${WEBHOOK_ROW_SQL}) w ON w.project_id = u.project_id AND w.key_id = ANY($4::text[])`,
        [pick, at, LEASE_MS, known])).rows as Claimed[];
      return rows;
    });
  };

  const record = async (row: Claimed, r: AttemptResult): Promise<void> => {
    const at = now();
    let status: string;
    let next: Date | null = null;
    if (r.errorClass === null) status = 'delivered';
    else if (r.errorClass === 'blocked_address') status = 'refused';
    else if (retryable(r) && row.attempt < MAX_ATTEMPTS) {
      status = 'pending';
      next = new Date(at.getTime() + Math.round(RETRY_DELAYS_MS[row.attempt]! * (1 + jitter())));
    } else status = 'failed';
    const done = status === 'pending' ? null : at;
    const u = await d.pool.query(
      `UPDATE webhook_deliveries SET status = $2, http_status = $3, error_class = $4, next_attempt_at = $5, lease_until = NULL, finished_at = $6
        WHERE id = $1 AND status = 'sending' AND attempt = $7`,
      [row.id, status, r.status, r.errorClass, next, done, row.attempt]);
    // only the receiver's own 410 disables the webhook; `gone` without a status (webhook removed or disabled meanwhile,
    // or a box that does not open) fails this delivery and leaves the webhook as it is
    if ((u.rowCount ?? 0) === 1 && r.errorClass === 'gone' && r.status === 410) {
      await tx(d.pool, async (c) => {
        const w = await c.query(`UPDATE project_webhooks SET enabled = false, disabled_reason = 'gone', updated_at = now() WHERE project_id = $1 AND enabled RETURNING url_host`, [row.project_id]);
        if ((w.rowCount ?? 0) === 1) {
          await audit(c, SYSTEM_ACTOR, { action: 'webhook_disabled', targetType: 'project', targetId: row.project_id, detail: { host: (w.rows[0] as { url_host: string }).url_host, reason: 'gone' } });
        }
      });
    }
  };

  const deliver = async (row: Claimed): Promise<void> => {
    let r: AttemptResult;
    if (!row.wh || !row.wh.enabled) r = { status: null, errorClass: 'gone' };
    else {
      let url: URL;
      let secret: string;
      try {
        const w = openWebhook(d.keys, row.wh);
        url = new URL(w.url);
        secret = w.secret;
      } catch {
        r = { status: null, errorClass: 'gone' }; // a box that does not open: never sent, never retried
        await record(row, r).catch(() => undefined);
        return;
      }
      const body = JSON.stringify(row.body);
      // fresh timestamp and signature per attempt; one webhook-id per message (R5)
      r = await sendAttempt(url, webhookHeaders(secret, `msg_${row.id}`, body, now()), body, d.send ?? {});
    }
    await record(row, r);
  };

  const round = async (): Promise<number> => {
    let rows: Claimed[];
    try { rows = await claim(); } catch (err) {
      log('warn', 'webhook claim failed', { code: (err as { code?: unknown }).code ?? null });
      return 0;
    }
    const mine: Promise<void>[] = [];
    for (const row of rows) {
      busy.add(row.project_id);
      const p = deliver(row)
        .catch((err: unknown) => log('warn', 'webhook record failed', { code: (err as { code?: unknown }).code ?? null }))
        .finally(() => { busy.delete(row.project_id); sends.delete(p); if (started) kick(); });
      sends.add(p);
      mine.push(p);
    }
    await Promise.all(mine);
    return rows.length;
  };

  /** start a claim now (coalesced: one claim at a time, one more if woken meanwhile) */
  const kick = (): void => {
    if (claiming) { again = true; return; }
    claiming = (async () => {
      let n = 0;
      do {
        again = false;
        let rows: Claimed[] = [];
        try { rows = await claim(); } catch (err) { log('warn', 'webhook claim failed', { code: (err as { code?: unknown }).code ?? null }); }
        n += rows.length;
        for (const row of rows) {
          busy.add(row.project_id);
          const p = deliver(row)
            .catch((err: unknown) => log('warn', 'webhook record failed', { code: (err as { code?: unknown }).code ?? null }))
            .finally(() => { busy.delete(row.project_id); sends.delete(p); if (started) kick(); });
          sends.add(p);
        }
      } while (again && started);
      return n;
    })().finally(() => { claiming = null; if (again && started) kick(); }); // a wake that landed after the loop's last check
  };

  const poll = (): void => {
    if (!started) return;
    kick();
    timer = setTimeout(poll, d.pollMs ?? POLL_MS);
    timer.unref();
  };

  return {
    start() { if (started) return; started = true; poll(); },
    async stop() {
      started = false;
      if (timer) clearTimeout(timer);
      timer = null;
      await claiming?.catch(() => undefined);
      await Promise.allSettled([...sends]);
    },
    wake() { if (started) kick(); },
    round,
    running: () => started,
    inFlight: () => busy.size,
  };
}

/** The System row's data (§8b "Webhook sender", R6): `running` on the jobs leader, `off` when no sender runs here
 *  (jobs off, or not the leader: deliveries stay `pending`), `no_key` without `STEWARD_CONSOLE_SECRET_KEY`; plus the
 *  in-flight count of the cap and the pending rows (incl. those under an unknown key id, which are never claimed). */
export interface SenderStatus { state: 'running' | 'off' | 'no_key'; inFlight: number; cap: number; pending: number; pendingUnknownKey: number }

export async function senderStatus(pool: Pool, sender: WebhookSender | null, keys: SecretKeys | undefined): Promise<SenderStatus> {
  const known = keys ? [keys.currentId, ...keys.previousIds] : [];
  const r = (await pool.query(
    `SELECT count(*)::int AS pending,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM project_webhooks w WHERE w.project_id = d.project_id AND NOT (w.key_id = ANY($1::text[]))))::int AS unknown
       FROM webhook_deliveries d WHERE d.status = 'pending'`, [known])).rows[0] as { pending: number; unknown: number };
  return {
    state: !keys ? 'no_key' : sender?.running() ? 'running' : 'off',
    inFlight: sender?.inFlight() ?? 0, cap: SENDER_CAP, pending: r.pending, pendingUnknownKey: r.unknown,
  };
}
