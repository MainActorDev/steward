/** The background project purge (phase-9 plan §5.1 D19, r3-q3; stage 9.2): the eval-purge pattern for a project the
 *  delete route queued (more than 200,000 telemetry rows). On the jobs leader only: claim the oldest queue row
 *  `FOR UPDATE SKIP LOCKED`, delete the project's rows in the next range of heap blocks of one of its big tables (the
 *  block cursor; sweeps repeat until one is clean, below) with `SET LOCAL statement_timeout = 60 s`, COMMIT, pause, repeat; when every big table is
 *  empty, delete the project row (the released cascade removes the small tables and the queue row) and audit
 *  `project_purged`. A failure stores its code (never message text) on the queue row and the next pass repeats the
 *  batch (deletes are idempotent; the cursor moves only with a committed batch). */

import type { Pool } from 'pg';
import { audit, SYSTEM_ACTOR } from '../accounts/audit.ts';
import { errorCode } from './eval-purge.ts';

export const BATCH_ROWS = 20_000;
export const PURGE_TABLES = ['spans', 'usage', 'content', 'content_tombstones', 'content_session_tombstones', 'ingest_rejections', 'unknown_events'] as const;
const STATEMENT_TIMEOUT_MS = 60_000;
export const POLL_MS = 30_000;
export const PAUSE_MS = 20;

/** the big tables, walked by a block cursor (see BLOCKS_PER_BATCH) */
export const BLOCK_TABLES = ['spans', 'usage', 'content'] as const;
/** heap blocks per batch (8 KiB each: 8 MiB). Measured at the 10× project-year (bench §14, `build-9.2/PROGRESS.md`):
 *  a range of 1,024 blocks is one TID Range Scan reading at most 8 MiB and deleting at most the rows on those pages
 *  (~30–60 rows per span page), whatever was deleted before. The earlier "first n rows of the project" batch rescanned
 *  everything already deleted (p95 3.1 s, max 6.9 s at the 10× year). */
export const BLOCKS_PER_BATCH = 1_024;

/** sweeps per job run before the purge stops with `PURGE_NOT_CLEAN` and retries on the next run */
export const MAX_SWEEPS = 5;
/** a purge that deleted at most this many rows frees the id without waiting for a vacuum: measured on the full seed
 *  with autovacuum off, the project row's cascade took 130–135 ms at 220,000 rows and 174–201 ms at 2,200,000
 *  (`bench/purge-cascade.ts`, `build-9.2/PROGRESS.md`); at the 10× year (40 M rows) it seq-scanned the whole table
 *  (2.9–3.7 s), so larger purges wait for the vacuum autovacuum runs anyway */
export const NO_WAIT_ROWS = 2_000_000;
/** after this long waiting, the purge runs `VACUUM (ANALYZE)` itself (a big table's autovacuum threshold may never
 *  be reached by one project's rows) */
export const VACUUM_WAIT_MS = 60 * 60_000;
const VACUUMED_SINCE = `SELECT count(*) = 3 AND coalesce(bool_and(greatest(last_vacuum, last_autovacuum) > $1), false) AS ok
  FROM pg_stat_user_tables WHERE schemaname = current_schema() AND relname IN ('spans', 'usage', 'content')`;
/** the small tables: deleted by `project_id` once a sweep of the big ones came back clean */
const SMALL_TABLES = PURGE_TABLES.filter((t) => !(BLOCK_TABLES as readonly string[]).includes(t));

export interface PurgeBatch { projectId: string; rows: number; done: boolean; phase: 'blocks' | 'final' | 'not-clean' | 'waiting-vacuum'; sweep: number }

/** one batch (null = nothing queued). A sweep walks `spans`, `usage`, `content` in ranges of `BLOCKS_PER_BATCH` heap
 *  blocks, the cursor saved in each batch's transaction. At the end of a sweep: clean (0 rows deleted and no write to
 *  the project during it — `sweep_dirty`, set by the 0010 triggers) → the small tables by `project_id`, then the
 *  project row (the id is free); not clean → the next sweep (a row can land behind the cursor: an UPDATE's new version
 *  in an earlier block, a write that slipped in while the delete was queued); after `MAX_SWEEPS` not clean → the
 *  error code on the queue row, the project stays hidden, and the next job run starts again. */
export async function purgeProjectBatch(pool: Pool, o: { batchRows?: number; blocks?: number; vacuumWaitMs?: number; noWaitRows?: number } = {}): Promise<PurgeBatch | null> {
  const c = await pool.connect();
  let broken = false;
  let claimed: string | null = null;
  try {
    await c.query('BEGIN');
    await c.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const q = (await c.query<{ project_id: string; cursor_table: number; cursor_block: string; sweep: number; sweep_deleted: string; sweep_dirty: boolean; sweep_started_at: Date; purged_rows: string; vacuum_wait_since: Date | null }>(
      `SELECT project_id, cursor_table, cursor_block, sweep, sweep_deleted, sweep_dirty, sweep_started_at, purged_rows, vacuum_wait_since
         FROM project_purge ORDER BY queued_at, project_id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
    if (!q) { await c.query('COMMIT'); return null; }
    claimed = q.project_id;
    const sweep = q.sweep;
    const table = BLOCK_TABLES[q.cursor_table];
    if (table !== undefined) {
      const from = BigInt(q.cursor_block);
      const size = BigInt((await c.query<{ n: string }>(`SELECT (pg_relation_size($1::regclass) / current_setting('block_size')::bigint)::text AS n`, [table])).rows[0]!.n);
      if (from >= size) {
        await c.query('UPDATE project_purge SET cursor_table = cursor_table + 1, cursor_block = 0 WHERE project_id = $1', [claimed]);
        await c.query('COMMIT');
        return { projectId: claimed, rows: 0, done: false, phase: 'blocks', sweep };
      }
      const to = from + BigInt(o.blocks ?? BLOCKS_PER_BATCH);
      const n = (await c.query(`DELETE FROM ${table} WHERE ctid >= $2::tid AND ctid < $3::tid AND project_id = $1`, [claimed, `(${from},0)`, `(${to},0)`])).rowCount ?? 0;
      await c.query('UPDATE project_purge SET cursor_block = $2, sweep_deleted = sweep_deleted + $3, purged_rows = purged_rows + $3, last_error = NULL, last_error_at = NULL WHERE project_id = $1', [claimed, to.toString(), n]);
      await c.query('COMMIT');
      return { projectId: claimed, rows: n, done: false, phase: 'blocks', sweep };
    }
    const clean = q.sweep_deleted === '0' && !q.sweep_dirty;
    if (!clean) {
      if (sweep >= MAX_SWEEPS) {
        await c.query(`UPDATE project_purge SET cursor_table = 0, cursor_block = 0, sweep = 1, sweep_deleted = 0, sweep_dirty = false, sweep_started_at = now(), last_error = 'EPURGE_NOT_CLEAN', last_error_at = now() WHERE project_id = $1`, [claimed]);
        await c.query('COMMIT');
        return { projectId: claimed, rows: 0, done: false, phase: 'not-clean', sweep };
      }
      await c.query('UPDATE project_purge SET cursor_table = 0, cursor_block = 0, sweep = sweep + 1, sweep_deleted = 0, sweep_dirty = false, sweep_started_at = now() WHERE project_id = $1', [claimed]);
      await c.query('COMMIT');
      return { projectId: claimed, rows: 0, done: false, phase: 'blocks', sweep: sweep + 1 };
    }
    // the clean sweep's end: a big purge waits for a vacuum of the three tables that finished after this sweep started,
    // so the project row's cascade plans on fresh statistics (its per-constraint cached plans never see a SET LOCAL)
    if (BigInt(q.purged_rows) > BigInt(o.noWaitRows ?? NO_WAIT_ROWS) && !(await c.query<{ ok: boolean }>(VACUUMED_SINCE, [q.sweep_started_at])).rows[0]!.ok) {
      const since = q.vacuum_wait_since ?? (await c.query<{ now: Date }>('UPDATE project_purge SET vacuum_wait_since = now() WHERE project_id = $1 RETURNING vacuum_wait_since AS now', [claimed])).rows[0]!.now;
      await c.query('COMMIT');
      if (Date.now() - since.getTime() >= (o.vacuumWaitMs ?? VACUUM_WAIT_MS)) {
        // on its own connection, outside a transaction, without the pool's statement timeout. A role that may not
        // vacuum a table (PG ≤ 16: neither its owner, the database's owner nor a superuser; PG 17 adds the MAINTAIN
        // privilege) gets only a WARNING and the table is skipped, so the result is checked the same way the wait
        // is: if no vacuum finished since the clean sweep started, the queue row says so (System: the operator must
        // run VACUUM) and the next attempt is an hour later. As deployed the Console's role owns the database and
        // every table, so this does not happen (test/project-purge-role.test.ts).
        const v = await pool.connect();
        try { await v.query('SET statement_timeout = 0'); await v.query('VACUUM (ANALYZE) spans, usage, content'); } finally { await v.query('RESET statement_timeout').catch(() => undefined); v.release(); }
        if (!(await pool.query<{ ok: boolean }>(VACUUMED_SINCE, [q.sweep_started_at])).rows[0]!.ok) {
          await pool.query(`UPDATE project_purge SET last_error = 'EPURGE_VACUUM_DENIED', last_error_at = now(), vacuum_wait_since = now() WHERE project_id = $1`, [claimed]);
        }
      }
      return { projectId: claimed, rows: 0, done: false, phase: 'waiting-vacuum', sweep };
    }
    for (const t of SMALL_TABLES) {
      const n = (await c.query(`DELETE FROM ${t} WHERE ctid = ANY (ARRAY(SELECT ctid FROM ${t} WHERE project_id = $1 LIMIT $2))`, [claimed, o.batchRows ?? BATCH_ROWS])).rowCount ?? 0;
      if (n > 0) {
        await c.query('COMMIT');
        return { projectId: claimed, rows: n, done: false, phase: 'final', sweep };
      }
    }
    const name = (await c.query<{ name: string }>('SELECT name FROM projects WHERE id = $1', [claimed])).rows[0]?.name ?? null;
    await c.query('DELETE FROM projects WHERE id = $1', [claimed]);
    await audit(c, SYSTEM_ACTOR, { action: 'project_purged', targetType: 'project', targetId: claimed, detail: { name } });
    await c.query('COMMIT');
    return { projectId: claimed, rows: 0, done: true, phase: 'final', sweep };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => { broken = true; });
    if (claimed !== null && !broken) {
      await pool.query('UPDATE project_purge SET last_error = $2, last_error_at = now() WHERE project_id = $1', [claimed, errorCode(err)]).catch(() => undefined);
    }
    throw err;
  } finally {
    c.release(broken);
  }
}

export interface ProjectPurger { start(): void; stop(): Promise<void>; drain(): Promise<{ batches: number; rows: number; projects: number }> }

export function createProjectPurger(o: { pool: Pool; log?: (level: 'info' | 'warn', msg: string, extra?: Record<string, unknown>) => void; pollMs?: number; pauseMs?: number; batchRows?: number; blocks?: number; vacuumWaitMs?: number; noWaitRows?: number }): ProjectPurger {
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let busy: Promise<unknown> = Promise.resolve();
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const drain = async (): Promise<{ batches: number; rows: number; projects: number }> => {
    const total = { batches: 0, rows: 0, projects: 0 };
    for (;;) {
      const b = await purgeProjectBatch(o.pool, { ...(o.batchRows ? { batchRows: o.batchRows } : {}), ...(o.blocks ? { blocks: o.blocks } : {}), ...(o.vacuumWaitMs !== undefined ? { vacuumWaitMs: o.vacuumWaitMs } : {}), ...(o.noWaitRows !== undefined ? { noWaitRows: o.noWaitRows } : {}) });
      if (b === null) return total;
      if (b.phase === 'waiting-vacuum') return total; // the project stays hidden; the next run looks again
      if (b.phase === 'not-clean') { o.log?.('warn', 'project purge: not clean after the sweep limit (retried next run)', { projectId: b.projectId }); return total; }
      total.batches += 1; total.rows += b.rows;
      if (b.done) { total.projects += 1; o.log?.('info', 'project purge: project deleted', { projectId: b.projectId }); }
      await sleep(o.pauseMs ?? PAUSE_MS);
    }
  };
  const loop = (): void => {
    if (!running) return;
    busy = drain().catch((err: unknown) => o.log?.('warn', `project purge batch failed (retried next pass): ${errorCode(err)}`))
      .finally(() => { if (running) { timer = setTimeout(loop, o.pollMs ?? POLL_MS); timer.unref(); } });
  };
  return {
    start: () => { if (running) return; running = true; loop(); },
    stop: async () => { running = false; if (timer) clearTimeout(timer); timer = null; await busy.catch(() => undefined); },
    drain,
  };
}
