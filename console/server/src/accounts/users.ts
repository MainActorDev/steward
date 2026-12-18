/** Users: created by an admin (invite) or by the first-admin claim; email unique case-insensitively (`email_key`). */

import type { Pool, PoolClient } from 'pg';
import { HttpProblem } from '../http/problem.ts';

export type Role = 'admin' | 'member';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  disabled: boolean;
  /** false until the user accepts an invite (or uses a reset link) */
  active: boolean;
  createdAt: Date;
}

export interface UserWithHash extends User { passwordHash: string | null }

const COLS = 'id, email, name, role, disabled_at, password_hash, created_at';

function toUser(r: Record<string, unknown>): UserWithHash {
  return {
    id: r['id'] as string, email: r['email'] as string, name: r['name'] as string, role: r['role'] as Role,
    disabled: r['disabled_at'] !== null, active: r['password_hash'] !== null, createdAt: r['created_at'] as Date,
    passwordHash: r['password_hash'] as string | null,
  };
}

export const publicUser = ({ passwordHash: _hash, ...u }: UserWithHash): User => u;

export async function findUserByEmail(db: Pool | PoolClient, email: string): Promise<UserWithHash | null> {
  const r = await db.query(`SELECT ${COLS} FROM users WHERE email_key = lower($1)`, [email]);
  return r.rows[0] ? toUser(r.rows[0]) : null;
}

export async function getUser(db: Pool | PoolClient, id: string, lock = false): Promise<UserWithHash | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const r = await db.query(`SELECT ${COLS} FROM users WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  return r.rows[0] ? toUser(r.rows[0]) : null;
}

/** people sort by name as the Users page shows them (sketch A): locale-aware, ignoring case and accents; the email
 *  (case-folded) breaks ties. In JS, not SQL: the database's collation depends on how its cluster was initialised. */
const NAME_ORDER = new Intl.Collator('en', { sensitivity: 'base' });

export async function listUsers(db: Pool | PoolClient): Promise<User[]> {
  const r = await db.query(`SELECT ${COLS} FROM users ORDER BY email_key`);
  const users = r.rows.map((x) => publicUser(toUser(x)));
  // Array.prototype.sort is stable: equal names keep the email order of the query
  return users.sort((a, b) => NAME_ORDER.compare(a.name, b.name));
}

export async function insertUser(client: PoolClient, u: { email: string; name: string; role: Role; passwordHash?: string | null }, now: Date): Promise<UserWithHash> {
  try {
    const r = await client.query(
      `INSERT INTO users (email, name, role, password_hash, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5) RETURNING ${COLS}`,
      [u.email, u.name, u.role, u.passwordHash ?? null, now],
    );
    return toUser(r.rows[0]);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpProblem(409, 'EMAIL_TAKEN', 'a user with this email exists');
    throw err;
  }
}

export async function setPassword(client: PoolClient, userId: string, hash: string, now: Date): Promise<void> {
  await client.query('UPDATE users SET password_hash = $2, updated_at = $3 WHERE id = $1', [userId, hash, now]);
}

/** enabled admins other than `exceptId` (the last-admin guard, E19) */
export async function otherEnabledAdmins(client: PoolClient, exceptId: string): Promise<number> {
  const r = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL AND id <> $1", [exceptId]);
  return r.rows[0]!.n;
}

export async function enabledAdminExists(db: Pool | PoolClient): Promise<boolean> {
  const r = await db.query("SELECT 1 FROM users WHERE role = 'admin' AND disabled_at IS NULL LIMIT 1");
  return r.rowCount !== null && r.rowCount > 0;
}

/** serialises every change to the set of enabled admins: the claim and user edits (two admins demoting each other) */
export const ADMINS_LOCK_KEY = 0x53_54_41_44; // 'STAD'

export async function lockAdmins(client: PoolClient): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock($1)', [ADMINS_LOCK_KEY]);
}
