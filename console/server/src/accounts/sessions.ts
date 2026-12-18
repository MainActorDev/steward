/** Sessions (design §Accounts): 32 random bytes in the cookie `__Host-steward_session`, stored as SHA-256, 7-day
 *  sliding expiry written at most once a minute, a new session at every login, deleted at logout, when the user is
 *  disabled or resets their password, and by "sign out everyone". */

import type { Pool, PoolClient } from 'pg';
import type { CookieSerializeOptions } from '@fastify/cookie';
import { newToken, sha256 } from './tokens.ts';
import type { Role } from './users.ts';

export const SESSION_COOKIE = '__Host-steward_session';
export const SESSION_TTL_MS = 7 * 24 * 3_600_000;
export const TOUCH_EVERY_MS = 60_000;

export const SESSION_COOKIE_OPTIONS: CookieSerializeOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: SESSION_TTL_MS / 1000 };
export const CLEAR_COOKIE_OPTIONS: CookieSerializeOptions = { ...SESSION_COOKIE_OPTIONS, maxAge: 0 };

export interface SessionUser { sessionId: Buffer; userId: string; email: string; name: string; role: Role; lastSeenAt: Date }

/** creates a session and returns the cookie value (the only place it exists unhashed) */
export async function createSession(client: PoolClient, userId: string, now: Date): Promise<string> {
  const token = newToken();
  await client.query('INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at) VALUES ($1, $2, $3, $3, $4)', [sha256(token), userId, now, new Date(now.getTime() + SESSION_TTL_MS)]);
  return token;
}

export async function findSession(db: Pool | PoolClient, token: string, now: Date): Promise<SessionUser | null> {
  if (token.length === 0 || token.length > 128) return null;
  const r = await db.query(
    `SELECT s.id, s.user_id, s.last_seen_at, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.expires_at > $2 AND u.disabled_at IS NULL`,
    [sha256(token), now],
  );
  const x = r.rows[0];
  return x ? { sessionId: x.id, userId: x.user_id, email: x.email, name: x.name, role: x.role, lastSeenAt: x.last_seen_at } : null;
}

/** the live stream's heartbeat re-check (phase-3 plan P9): the session still exists, has not expired and its user is
 *  enabled; one indexed read by the session's primary key */
export async function sessionAlive(db: Pool | PoolClient, id: Buffer, now: Date): Promise<boolean> {
  const r = await db.query(`SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.expires_at > $2 AND u.disabled_at IS NULL`, [id, now]);
  return (r.rowCount ?? 0) > 0;
}

/** slides the expiry when the last write is over a minute old; true when it wrote (the cookie is then re-sent) */
export async function touchSession(db: Pool | PoolClient, s: SessionUser, now: Date): Promise<boolean> {
  if (now.getTime() - s.lastSeenAt.getTime() < TOUCH_EVERY_MS) return false;
  const r = await db.query('UPDATE sessions SET last_seen_at = $2, expires_at = $3 WHERE id = $1', [s.sessionId, now, new Date(now.getTime() + SESSION_TTL_MS)]);
  return (r.rowCount ?? 0) > 0;
}

export async function deleteSessionByToken(db: Pool | PoolClient, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE id = $1', [sha256(token)]);
}

export async function deleteSession(db: Pool | PoolClient, id: Buffer): Promise<void> {
  await db.query('DELETE FROM sessions WHERE id = $1', [id]);
}

/** every session of a user, except `keep` (the caller's own, after a password change) */
export async function deleteUserSessions(client: PoolClient, userId: string, keep: Buffer | null = null): Promise<number> {
  const r = await client.query('DELETE FROM sessions WHERE user_id = $1 AND ($2::bytea IS NULL OR id <> $2)', [userId, keep]);
  return r.rowCount ?? 0;
}

export async function deleteAllSessions(client: PoolClient): Promise<number> {
  return (await client.query('DELETE FROM sessions')).rowCount ?? 0;
}
