/** The background project purge (phase-9 plan §5.1 D19, r3-q3; stage 9.2): the eval-purge pattern for a project the
 *  delete route queued (more than 200,000 telemetry rows). On the jobs leader only: claim the oldest queue row
 *  `FOR UPDATE SKIP LOCKED`, delete the project's rows in the next range of heap blocks of one of its big tables (the
 *  block cursor; then a final pass by `project_id`, below) with `SET LOCAL statement_timeout = 60 s`, COMMIT, pause, repeat; when every big table is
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

export interface PurgeBatch { projectId: string; rows: number; done: boolean; phase: 'blocks' | 'final' }

/** one batch: rows deleted (0 with `done` = the project row went; null = nothing queued). Phase `blocks`: delete the
 *  project's rows in the next `BLOCKS_PER_BATCH` heap blocks of the current big table and save the cursor in the same
 *  transaction. Phase `final` (the cursor passed the end of every big table): delete by `project_id`, `batchRows` at a
 *  time, in every table until none is left — a row can sit behind the cursor (an UPDATE's new version in an earlier
 *  block, a write that slipped in while the delete was queued) — and only then delete the project row. */
export async function purgeProjectBatch(pool: Pool, o: { batchRows?: number; blocks?: number } = {}): Promise<PurgeBatch | null> {
  const c = await pool.connect();
  let broken = false;
  let claimed: string | null = null;
  try {
    await c.query('BEGIN');
    await c.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const q = (await c.query<{ project_id: string; cursor_table: number; cursor_block: string }>(
      `SELECT project_id, cursor_table, cursor_block FROM project_purge ORDER BY queued_at, project_id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
    if (!q) { await c.query('COMMIT'); return null; }
    claimed = q.project_id;
    const table = BLOCK_TABLES[q.cursor_table];
    if (table !== undefined) {
      const from = BigInt(q.cursor_block);
      const size = BigInt((await c.query<{ n: string }>(`SELECT (pg_relation_size($1::regclass) / current_setting('block_size')::bigint)::text AS n`, [table])).rows[0]!.n);
      if (from >= size) {
        await c.query('UPDATE project_purge SET cursor_table = cursor_table + 1, cursor_block = 0 WHERE project_id = $1', [claimed]);
        await c.query('COMMIT');
        return { projectId: claimed, rows: 0, done: false, phase: 'blocks' };
      }
      const to = from + BigInt(o.blocks ?? BLOCKS_PER_BATCH);
      const n = (await c.query(`DELETE FROM ${table} WHERE ctid >= $2::tid AND ctid < $3::tid AND project_id = $1`, [claimed, `(${from},0)`, `(${to},0)`])).rowCount ?? 0;
      await c.query('UPDATE project_purge SET cursor_block = $2, last_error = NULL, last_error_at = NULL WHERE project_id = $1', [claimed, to.toString()]);
      await c.query('COMMIT');
      return { projectId: claimed, rows: n, done: false, phase: 'blocks' };
    }
    for (const t of PURGE_TABLES) {
      const n = (await c.query(`DELETE FROM ${t} WHERE ctid = ANY (ARRAY(SELECT ctid FROM ${t} WHERE project_id = $1 LIMIT $2))`, [claimed, o.batchRows ?? BATCH_ROWS])).rowCount ?? 0;
      if (n > 0) {
        await c.query('UPDATE project_purge SET last_error = NULL, last_error_at = NULL WHERE project_id = $1', [claimed]);
        await c.query('COMMIT');
        return { projectId: claimed, rows: n, done: false, phase: 'final' };
      }
    }
    const name = (await c.query<{ name: string }>('SELECT name FROM projects WHERE id = $1', [claimed])).rows[0]?.name ?? null;
    await c.query('DELETE FROM projects WHERE id = $1', [claimed]);
    await audit(c, SYSTEM_ACTOR, { action: 'project_purged', targetType: 'project', targetId: claimed, detail: { name } });
    await c.query('COMMIT');
    return { projectId: claimed, rows: 0, done: true, phase: 'final' };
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

export function createProjectPurger(o: { pool: Pool; log?: (level: 'info' | 'warn', msg: string, extra?: Record<string, unknown>) => void; pollMs?: number; pauseMs?: number; batchRows?: number; blocks?: number }): ProjectPurger {
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let busy: Promise<unknown> = Promise.resolve();
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const drain = async (): Promise<{ batches: number; rows: number; projects: number }> => {
    const total = { batches: 0, rows: 0, projects: 0 };
    for (;;) {
      const b = await purgeProjectBatch(o.pool, { ...(o.batchRows ? { batchRows: o.batchRows } : {}), ...(o.blocks ? { blocks: o.blocks } : {}) });
      if (b === null) return total;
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
