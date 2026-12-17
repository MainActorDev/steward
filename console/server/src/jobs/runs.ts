/** `job_runs`: one row per run of a job (backup, restore check, retention), written by the instance that holds the
 *  jobs lock. A run starts as `running` and ends `ok`, `failed` or `skipped` with its details. The scheduler reads its
 *  state from here (last attempt of any outcome, last good run), so a restart keeps the throttles (E37, N2). */

import type { Pool } from 'pg';

export type JobName = 'backup' | 'restore_check' | 'retention';
export type JobResult = 'ok' | 'failed' | 'skipped';

export interface JobState { lastAttempt: Date | null; lastGood: Date | null }

export interface RunOutcome { result: JobResult; details: Record<string, unknown> }

export async function jobState(pool: Pool, job: JobName): Promise<JobState> {
  const r = await pool.query<{ attempt: Date | null; good: Date | null }>(
    `SELECT max(started_at) AS attempt, max(started_at) FILTER (WHERE result = 'ok') AS good FROM job_runs WHERE job = $1`, [job]);
  return { lastAttempt: r.rows[0]?.attempt ?? null, lastGood: r.rows[0]?.good ?? null };
}

/** the newest successful run's details (the restore check reads the last dump's file and counts from it) */
export async function lastGoodDetails(pool: Pool, job: JobName): Promise<Record<string, unknown> | null> {
  const r = await pool.query<{ details: Record<string, unknown> }>(
    `SELECT details FROM job_runs WHERE job = $1 AND result = 'ok' ORDER BY started_at DESC LIMIT 1`, [job]);
  return r.rows[0]?.details ?? null;
}

/** a crash leaves `running` rows behind; the next lock holder closes them as failed */
export async function closeInterrupted(pool: Pool, now: Date): Promise<number> {
  const r = await pool.query(
    `UPDATE job_runs SET result = 'failed', ended_at = $1, details = details || '{"error":"interrupted (the server stopped during the run)"}' WHERE result = 'running'`, [now]);
  return r.rowCount ?? 0;
}

/** records a run around `work`: the row exists (`running`) before the work starts, so a crash is visible */
export async function recordRun(pool: Pool, job: JobName, now: () => Date, work: () => Promise<RunOutcome>): Promise<RunOutcome & { startedAt: Date }> {
  const startedAt = now();
  await pool.query(`INSERT INTO job_runs (job, started_at, result) VALUES ($1, $2, 'running')`, [job, startedAt]);
  const t0 = performance.now();
  let outcome: RunOutcome;
  try {
    outcome = await work();
  } catch (err) {
    outcome = { result: 'failed', details: { error: err instanceof Error ? err.message : String(err) } };
  }
  const durationMs = Math.round(performance.now() - t0);
  await pool.query(`UPDATE job_runs SET result = $3, ended_at = $4, duration_ms = $5, details = $6 WHERE job = $1 AND started_at = $2`,
    [job, startedAt, outcome.result, now(), durationMs, JSON.stringify({ ...outcome.details, durationMs })]);
  return { ...outcome, details: { ...outcome.details, durationMs }, startedAt };
}
