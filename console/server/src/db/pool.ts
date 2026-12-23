/** The request pool (plan E24): 20 connections, at most 2 s waiting for one, statement_timeout 10 s.
 *  Migrations, jobs and the restore check use their own clients and timeouts. Database errors that mean
 *  "come back later" become 503 problems: pool wait exceeded, statement timeout, too many connections and (7.2, D21) a
 *  deadlock → DB_BUSY; Postgres unreachable → DB_UNAVAILABLE. */

import { Pool, type PoolClient } from 'pg';
import { HttpProblem } from '../http/problem.ts';

export interface PoolOptions { max?: number; waitMs?: number; statementTimeoutMs?: number }

export function createPool(connectionString: string, o: PoolOptions = {}): Pool {
  const pool = new Pool({
    connectionString,
    max: o.max ?? 20,
    connectionTimeoutMillis: o.waitMs ?? 2_000,
    statement_timeout: o.statementTimeoutMs ?? 10_000,
    application_name: 'steward-console',
  });
  // an idle client losing its connection (Postgres restart) must not crash the process
  pool.on('error', () => undefined);
  return pool;
}

/** pg-pool's message when no client frees up within connectionTimeoutMillis */
const POOL_WAIT_EXCEEDED = 'timeout exceeded when trying to connect';
const NETWORK_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE']);

/** Maps an error from pg to a 503 problem, or null when it is not a "database unavailable" error. */
export function toDbProblem(err: unknown): HttpProblem | null {
  if (err instanceof HttpProblem) return err;
  const e = err as { message?: unknown; code?: unknown } | null;
  const message = typeof e?.message === 'string' ? e.message : '';
  const code = typeof e?.code === 'string' ? e.code : '';
  // 40P01 (phase-7 plan D21): a deadlock is transient, the client may retry; the lock-first orders make it unexpected
  if (message === POOL_WAIT_EXCEEDED || code === '57014' /* statement timeout */ || code === '53300' /* too many connections */ || code === '40P01' /* deadlock */) {
    return new HttpProblem(503, 'DB_BUSY', 'the database is busy; retry shortly', { 'retry-after': '2' });
  }
  if (NETWORK_CODES.has(code) || code.startsWith('08') || code === '57P01' || code === '57P02' || code === '57P03' || /Connection terminated/i.test(message)) {
    return new HttpProblem(503, 'DB_UNAVAILABLE', 'the database is unavailable; retry shortly', { 'retry-after': '1' });
  }
  return null;
}

async function connect(pool: Pool): Promise<PoolClient> {
  try { return await pool.connect(); } catch (err) { throw toDbProblem(err) ?? err; }
}

/** Runs `fn` with one client from the pool (explicit client passing). */
export async function withClient<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connect(pool);
  try { return await fn(client); } finally { client.release(); }
}

/** Runs `fn` in one transaction on one client; rolls back on any error. */
export async function tx<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connect(pool);
  let broken = false;
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { broken = true; });
    throw err;
  } finally {
    client.release(broken);
  }
}
