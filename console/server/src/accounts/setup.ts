/** The first admin (design §Accounts): on a start with logins on and no enabled admin, a one-time claim token is
 *  printed (E33 writer) and its SHA-256 stored; a later such start replaces the unused token. `POST /api/auth/setup`
 *  accepts it once. Every claim runs under the admins lock, so two concurrent claims make exactly one admin. */

import type { Pool } from 'pg';
import { tx } from '../db/pool.ts';
import { HttpProblem } from '../http/problem.ts';
import { audit, userLabel } from './audit.ts';
import { printClaimToken, type ClaimWriter } from './claim-output.ts';
import { hashPassword } from './passwords.ts';
import { newToken, sha256 } from './tokens.ts';
import { enabledAdminExists, insertUser, lockAdmins, publicUser, type User } from './users.ts';

/** prints a new claim token when there is no enabled admin; returns whether it did */
export async function ensureClaimToken(pool: Pool, publicUrl: string, write?: ClaimWriter): Promise<boolean> {
  const token = await tx(pool, async (c) => {
    await lockAdmins(c);
    if (await enabledAdminExists(c)) return null;
    await c.query('DELETE FROM setup_tokens WHERE used_at IS NULL');
    const t = newToken();
    await c.query('INSERT INTO setup_tokens (token_sha256) VALUES ($1)', [sha256(t)]);
    return t;
  });
  if (token === null) return false;
  printClaimToken(token, publicUrl, write);
  return true;
}

const unusedToken = async (db: Pool, token: string): Promise<boolean> =>
  ((await db.query('SELECT 1 FROM setup_tokens WHERE token_sha256 = $1 AND used_at IS NULL', [sha256(token)])).rowCount ?? 0) > 0;

export interface ClaimInput { token: string; email: string; name: string; password: string }

export async function claim(pool: Pool, input: ClaimInput, now: Date, requestId: string): Promise<User> {
  // cheap refusals first, so nobody without a valid token makes the server hash
  if (await enabledAdminExists(pool)) throw new HttpProblem(409, 'ALREADY_CLAIMED', 'the Console already has an admin');
  if (!(await unusedToken(pool, input.token))) throw new HttpProblem(410, 'TOKEN_USED_OR_EXPIRED', 'the claim token is unknown or already used');
  const hash = await hashPassword(input.password);
  return tx(pool, async (c) => {
    await lockAdmins(c);
    if (await enabledAdminExists(c)) throw new HttpProblem(409, 'ALREADY_CLAIMED', 'the Console already has an admin');
    const t = await c.query<{ id: string }>('SELECT id FROM setup_tokens WHERE token_sha256 = $1 AND used_at IS NULL', [sha256(input.token)]);
    if (!t.rows[0]) throw new HttpProblem(410, 'TOKEN_USED_OR_EXPIRED', 'the claim token is unknown or already used');
    await c.query('UPDATE setup_tokens SET used_at = $2 WHERE id = $1', [t.rows[0].id, now]);
    const u = await insertUser(c, { email: input.email, name: input.name, role: 'admin', passwordHash: hash }, now);
    await audit(c, { kind: 'user', userId: u.id, label: userLabel(u), role: 'admin' }, { action: 'setup_claimed', targetType: 'user', targetId: u.id, requestId });
    return publicUser(u);
  });
}
