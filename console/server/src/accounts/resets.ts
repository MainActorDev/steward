/** Password resets (design §Accounts): `steward-console admin reset <email>` in the container prints a one-time link
 *  (1 h); using it sets the password and signs the user out everywhere. Stored as SHA-256, single use. */

import type { Pool } from 'pg';
import { tx } from '../db/pool.ts';
import { HttpProblem } from '../http/problem.ts';
import { audit, CLI_ACTOR, userLabel } from './audit.ts';
import { hashPassword } from './passwords.ts';
import { deleteUserSessions } from './sessions.ts';
import { newToken, RESET_TTL_MS, resetLink, sha256 } from './tokens.ts';
import { findUserByEmail, getUser, setPassword } from './users.ts';
import type { IssuedLink } from './invites.ts';

/** null when no user has that email */
export async function issueReset(pool: Pool, email: string, publicUrl: string, now: Date): Promise<IssuedLink | null> {
  return tx(pool, async (c) => {
    const u = await findUserByEmail(c, email);
    if (!u) return null;
    await c.query('DELETE FROM reset_tokens WHERE user_id = $1 AND used_at IS NULL', [u.id]);
    const token = newToken();
    const expiresAt = new Date(now.getTime() + RESET_TTL_MS);
    await c.query('INSERT INTO reset_tokens (token_sha256, user_id, created_by_label, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)', [sha256(token), u.id, CLI_ACTOR.label, now, expiresAt]);
    await audit(c, CLI_ACTOR, { action: 'password_reset_issued', targetType: 'user', targetId: u.id, detail: { expiresAt: expiresAt.toISOString() } });
    return { url: resetLink(publicUrl, token), expiresAt };
  });
}

const GONE = (): HttpProblem => new HttpProblem(410, 'TOKEN_USED_OR_EXPIRED', 'the link is unknown, already used or expired');

export async function useReset(pool: Pool, token: string, password: string, now: Date, requestId: string): Promise<void> {
  const valid = await pool.query('SELECT 1 FROM reset_tokens WHERE token_sha256 = $1 AND used_at IS NULL AND expires_at > $2', [sha256(token), now]);
  if (!valid.rowCount) throw GONE();
  const hash = await hashPassword(password);
  await tx(pool, async (c) => {
    const r = await c.query<{ user_id: string }>('UPDATE reset_tokens SET used_at = $2 WHERE token_sha256 = $1 AND used_at IS NULL AND expires_at > $2 RETURNING user_id', [sha256(token), now]);
    const userId = r.rows[0]?.user_id;
    if (!userId) throw GONE();
    const u = await getUser(c, userId);
    if (!u) throw GONE();
    await setPassword(c, userId, hash, now);
    const signedOut = await deleteUserSessions(c, userId);
    await audit(c, { kind: 'user', userId, label: userLabel(u), role: u.role }, { action: 'password_reset', targetType: 'user', targetId: userId, detail: { sessionsDeleted: signedOut }, requestId });
  });
}
