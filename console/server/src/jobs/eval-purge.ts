/** The eval purge (phase-8 plan D10, D27; review W6, p13): deletes the loose case rows (`eval_results`,
 *  `eval_case_details`) of runs whose project or suite was deleted. The delete requests only queue run ids in
 *  `eval_purge_runs` (one short transaction); this loop, on the jobs leader only, purges them in batches of
 *  `BATCH_RUNS` runs per transaction (≤ 25 × 1,000 case rows: p13's slowest batch 0.73 s at a project-year), pausing
 *  between batches so it never hogs the database, and polls for new work every `POLL_MS`.
 *
 *  Each batch: claim the queue's oldest rows `FOR UPDATE SKIP LOCKED` (a second purger, e.g. during a leader hand-over,
 *  takes other rows instead of waiting), delete their case rows by the PK prefix `(project_id, run_id)`, delete the
 *  queue rows, COMMIT. A crash or a lost connection mid-batch rolls the whole batch back: the queue rows are still
 *  there and the next pass repeats it (deletes are idempotent). With jobs off (`STEWARD_CONSOLE_JOBS=off`) nothing
 *  purges; the System page says so. */

import type { Pool, PoolClient } from 'pg';

export const BATCH_RUNS = 25;
export const PAUSE_MS = 50;
export const POLL_MS = 30_000;
const STATEMENT_TIMEOUT_MS = 60_000;

export interface PurgeHooks {
  /** test seam: runs inside the batch after the case rows are deleted, before the queue rows and COMMIT */
  afterCaseDelete?: (c: PoolClient) => Promise<void>;
}

/** one batch; returns how many queued runs it purged (0 = nothing claimable) */
export async function purgeBatch(pool: Pool, o: { batchRuns?: number; hooks?: PurgeHooks } = {}): Promise<{ runs: number; caseRows: number }> {
  const c = await pool.connect();
  let broken = false;
  try {
    await c.query('BEGIN');
    await c.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const q = (await c.query<{ project_id: string; run_id: string }>(
      `SELECT project_id, run_id FROM eval_purge_runs ORDER BY queued_at, project_id, run_id LIMIT $1 FOR UPDATE SKIP LOCKED`, [o.batchRuns ?? BATCH_RUNS])).rows;
    if (q.length === 0) { await c.query('COMMIT'); return { runs: 0, caseRows: 0 }; }
    const p = q.map((x) => x.project_id);
    const r = q.map((x) => x.run_id);
    const keys = `SELECT * FROM unnest($1::text[], $2::uuid[]) AS k (project_id, run_id)`;
    const a = (await c.query(`DELETE FROM eval_results x USING (${keys}) k WHERE x.project_id = k.project_id AND x.run_id = k.run_id`, [p, r])).rowCount ?? 0;
    const b = (await c.query(`DELETE FROM eval_case_details x USING (${keys}) k WHERE x.project_id = k.project_id AND x.run_id = k.run_id`, [p, r])).rowCount ?? 0;
    await o.hooks?.afterCaseDelete?.(c);
    await c.query(`DELETE FROM eval_purge_runs x USING (${keys}) k WHERE x.project_id = k.project_id AND x.run_id = k.run_id`, [p, r]);
    await c.query('COMMIT');
    return { runs: q.length, caseRows: a + b };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => { broken = true; });
    throw err;
  } finally {
    c.release(broken);
  }
}

/** ruling on 31: the loop writes no job_runs rows, so its last failure is shown on System — the error's code only
 *  (an SQLSTATE such as `57014`, a Node code such as `ECONNREFUSED`, else `ERROR`), never message text */
export interface PurgeError { at: string; code: string }
export const errorCode = (err: unknown): string => {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === 'string' && (/^[0-9A-Z]{5}$/.test(c) || /^E[A-Z0-9_]{2,40}$/.test(c)) ? c : 'ERROR';
};

export interface EvalPurger {
  start(): void;
  /** the last failed batch on this instance; cleared by the next batch that commits (an empty pass included) */
  lastError(): PurgeError | null;
  running(): boolean;
  /** stop the loop and wait for the batch in flight */
  stop(): Promise<void>;
  /** run batches until the queue is empty (tests; the loop calls the same) */
  drain(): Promise<{ runs: number; caseRows: number; batches: number }>;
}

export function createEvalPurger(o: { pool: Pool; log?: (level: 'info' | 'warn', msg: string, extra?: Record<string, unknown>) => void; pollMs?: number; pauseMs?: number; batchRuns?: number; hooks?: PurgeHooks }): EvalPurger {
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let busy: Promise<unknown> = Promise.resolve();
  let lastError: PurgeError | null = null;
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const drain = async (): Promise<{ runs: number; caseRows: number; batches: number }> => {
    const total = { runs: 0, caseRows: 0, batches: 0 };
    for (;;) {
      let b: { runs: number; caseRows: number };
      try {
        b = await purgeBatch(o.pool, { ...(o.batchRuns ? { batchRuns: o.batchRuns } : {}), ...(o.hooks ? { hooks: o.hooks } : {}) });
      } catch (err) {
        lastError = { at: new Date().toISOString(), code: errorCode(err) };
        throw err;
      }
      lastError = null;
      if (b.runs === 0) return total;
      total.runs += b.runs; total.caseRows += b.caseRows; total.batches++;
      await sleep(o.pauseMs ?? PAUSE_MS);
    }
  };
  const loop = (): void => {
    if (!running) return;
    busy = drain().then((t) => { if (t.runs > 0) o.log?.('info', 'eval purge: case rows of deleted runs removed', t); },
      (err: unknown) => o.log?.('warn', `eval purge batch failed (retried next pass): ${errorCode(err)}`))
      .finally(() => { if (running) { timer = setTimeout(loop, o.pollMs ?? POLL_MS); timer.unref(); } });
  };
  return {
    start: () => { if (running) return; running = true; loop(); },
    lastError: () => lastError,
    running: () => running,
    stop: async () => { running = false; if (timer) clearTimeout(timer); timer = null; await busy.catch(() => undefined); },
    drain,
  };
}
