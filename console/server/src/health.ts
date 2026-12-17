/** `/healthz`: the process is up (never touches the database). `/readyz`: Postgres answers AND every migration this
 *  build knows is applied; else 503 problem (DB_UNAVAILABLE / DB_BUSY / NOT_READY). */

import type { Pool } from 'pg';
import { HttpProblem } from './http/problem.ts';
import { toDbProblem } from './db/pool.ts';

export async function readiness(pool: Pool, knownIds: readonly number[]): Promise<{ migrations: number }> {
  let applied: number[];
  try {
    applied = (await pool.query<{ id: number }>('SELECT id FROM schema_migrations')).rows.map((r) => r.id);
  } catch (err) {
    if ((err as { code?: unknown }).code === '42P01') throw new HttpProblem(503, 'NOT_READY', 'migrations have not run', { 'retry-after': '5' });
    throw toDbProblem(err) ?? err;
  }
  const pending = knownIds.filter((id) => !applied.includes(id));
  if (pending.length > 0) throw new HttpProblem(503, 'NOT_READY', `${pending.length} migration(s) pending`, { 'retry-after': '5' });
  const unknown = applied.filter((id) => !knownIds.includes(id));
  if (unknown.length > 0) throw new HttpProblem(503, 'NOT_READY', 'the database is newer than this build', { 'retry-after': '5' });
  return { migrations: applied.length };
}
