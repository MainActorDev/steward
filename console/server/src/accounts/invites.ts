/** Invites (design §Accounts): an admin creates a user and gets a one-time link (24 h) to pass on; accepting it sets
 *  the password. Stored as SHA-256; single use is the conditional UPDATE (`used_at IS NULL`). */

import type { Pool, PoolClient } from 'pg';
import { tx } from '../db/pool.ts';
import { HttpProblem } from '../http/problem.ts';
import { audit, userLabel, type Actor } from './audit.ts';
import { hashPassword } from './passwords.ts';
import { INVITE_TTL_MS, inviteLink, newToken, sha256 } from './tokens.ts';
import { getUser, setPassword } from './users.ts';

export interface IssuedLink { url: string; expiresAt: Date }

/** replaces the user's unused invites with a new one (call inside the caller's transaction) */
export async function issueInvite(c: PoolClient, actor: Actor, userId: string, publicUrl: string, now: Date, requestId: string): Promise<IssuedLink> {
  await c.query('DELETE FROM invites WHERE user_id = $1 AND used_at IS NULL', [userId]);
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  await c.query('INSERT INTO invites (token_sha256, user_id, created_by_label, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)', [sha256(token), userId, actor.label, now, expiresAt]);
  await audit(c, actor, { action: 'invite_issued', targetType: 'user', targetId: userId, detail: { expiresAt: expiresAt.toISOString() }, requestId });
  return { url: inviteLink(publicUrl, token), expiresAt };
}

const GONE = (): HttpProblem => new HttpProblem(410, 'TOKEN_USED_OR_EXPIRED', 'the link is unknown, already used or expired');

export async function acceptInvite(pool: Pool, token: string, password: string, now: Date, requestId: string): Promise<void> {
  const valid = await pool.query('SELECT 1 FROM invites WHERE token_sha256 = $1 AND used_at IS NULL AND expires_at > $2', [sha256(token), now]);
  if (!valid.rowCount) throw GONE();
  const hash = await hashPassword(password);
  await tx(pool, async (c) => {
    const r = await c.query<{ user_id: string }>('UPDATE invites SET used_at = $2 WHERE token_sha256 = $1 AND used_at IS NULL AND expires_at > $2 RETURNING user_id', [sha256(token), now]);
    const userId = r.rows[0]?.user_id;
    if (!userId) throw GONE();
    const u = await getUser(c, userId);
    if (!u) throw GONE();
    await setPassword(c, userId, hash, now);
    await audit(c, { kind: 'user', userId, label: userLabel(u), role: u.role }, { action: 'invite_accepted', targetType: 'user', targetId: userId, requestId });
  });
}
