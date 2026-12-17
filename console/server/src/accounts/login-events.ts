/** The only writer of `login_events` (plan E28): sign-in, failed sign-in and sign-out, kept 90 days (pruned by the
 *  retention job, stage 1.5). A row holds the time, outcome, the user id when the email matched a user, the email as
 *  typed, the client IP and the request id. Never a password. */

import type { Pool, PoolClient } from 'pg';

export interface LoginEvent {
  outcome: 'login' | 'login_failed' | 'logout';
  userId: string | null;
  emailTyped: string | null;
  ip: string | null;
  requestId: string | null;
}

export async function recordLoginEvent(db: Pool | PoolClient, e: LoginEvent): Promise<void> {
  await db.query('INSERT INTO login_events (outcome, user_id, email_typed, ip, request_id) VALUES ($1, $2, $3, $4, $5)', [e.outcome, e.userId, e.emailTyped, e.ip, e.requestId]);
}
