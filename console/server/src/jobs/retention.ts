/** Retention (A11, design §Data model): hourly, deletes rows older than their class's age, measured on the Console's
 *  clock (`received_at`, `last_seen_at`, `at`, never the app's `ts`). Deletes run in batches of 5,000 rows, each its own
 *  statement under a 60 s timeout, so a large backlog never holds long locks. Kept: `audit_log` (forever), `usage`
 *  while a project's `retention_usage_days` is NULL, unused setup tokens (replaced at the next start without an admin).
 *  Stage 5.2 (D16): `usage` of the current UTC month is kept for projects with a budget limit (USAGE_CUTOFF). */

import type { Pool } from 'pg';
import type { RunOutcome } from './runs.ts';

export const BATCH = 5_000;
export const STATEMENT_TIMEOUT_MS = 60_000;

/** stage 5.2 (phase-5 plan D16, R4, N3): a project with a budget limit keeps its current UTC month of `usage` (else
 *  month-to-date spend shrinks and a stopped app starts again); a project without limits keeps its exact promise */
export const USAGE_CUTOFF = `CASE WHEN p.budget_soft_usd IS NOT NULL OR p.budget_hard_usd IS NOT NULL
    THEN least($1::timestamptz - make_interval(days => p.retention_usage_days), date_trunc('month', $1::timestamptz AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    ELSE $1::timestamptz - make_interval(days => p.retention_usage_days) END`;

/** class → a SELECT of `ctid`s to delete (at most $2 rows; $1 = now) */
export const CLASSES: Record<string, { table: string; select: string }> = {
  spans: { table: 'spans', select: `SELECT s.ctid FROM spans s JOIN projects p ON p.id = s.project_id WHERE s.received_at < $1::timestamptz - make_interval(days => p.retention_spans_days) LIMIT $2` },
  usage: { table: 'usage', select: `SELECT u.ctid FROM usage u JOIN projects p ON p.id = u.project_id WHERE p.retention_usage_days IS NOT NULL AND u.received_at < ${USAGE_CUTOFF} LIMIT $2` },
  unknown_events: { table: 'unknown_events', select: `SELECT ctid FROM unknown_events WHERE received_at < $1::timestamptz - interval '30 days' LIMIT $2` },
  ingest_rejections: { table: 'ingest_rejections', select: `SELECT ctid FROM ingest_rejections WHERE last_seen_at < $1::timestamptz - interval '30 days' LIMIT $2` },
  login_events: { table: 'login_events', select: `SELECT ctid FROM login_events WHERE at < $1::timestamptz - interval '90 days' LIMIT $2` },
  sessions: { table: 'sessions', select: `SELECT ctid FROM sessions WHERE expires_at < $1::timestamptz LIMIT $2` },
  invites: { table: 'invites', select: `SELECT ctid FROM invites WHERE COALESCE(used_at, expires_at) < $1::timestamptz - interval '1 day' LIMIT $2` },
  reset_tokens: { table: 'reset_tokens', select: `SELECT ctid FROM reset_tokens WHERE COALESCE(used_at, expires_at) < $1::timestamptz - interval '1 day' LIMIT $2` },
  setup_tokens: { table: 'setup_tokens', select: `SELECT ctid FROM setup_tokens WHERE used_at < $1::timestamptz - interval '1 day' LIMIT $2` },
  job_runs: { table: 'job_runs', select: `SELECT ctid FROM job_runs WHERE started_at < $1::timestamptz - interval '90 days' AND result <> 'running' LIMIT $2` },
  // stage 4.2 (K19): content per project by received_at; tombstones kept as long as the project keeps content (≥ 30 days)
  content: { table: 'content', select: `SELECT c.ctid FROM content c JOIN projects p ON p.id = c.project_id WHERE c.received_at < $1::timestamptz - make_interval(days => p.retention_content_days) LIMIT $2` },
  content_tombstones: { table: 'content_tombstones', select: `SELECT t.ctid FROM content_tombstones t JOIN projects p ON p.id = t.project_id WHERE t.deleted_at < $1::timestamptz - make_interval(days => greatest(30, p.retention_content_days)) LIMIT $2` },
  content_session_tombstones: { table: 'content_session_tombstones', select: `SELECT t.ctid FROM content_session_tombstones t JOIN projects p ON p.id = t.project_id WHERE t.deleted_at < $1::timestamptz - make_interval(days => greatest(30, p.retention_content_days)) LIMIT $2` },
  redaction_blame: { table: 'redaction_blame', select: `SELECT ctid FROM redaction_blame WHERE minute < $1::timestamptz - interval '2 days' LIMIT $2` },
  // stage 5.2 (phase-5 plan §7, §15): webhook deliveries 30 days by created_at (Console time); alerts kept forever
  webhook_deliveries: { table: 'webhook_deliveries', select: `SELECT ctid FROM webhook_deliveries WHERE created_at < $1::timestamptz - interval '30 days' LIMIT $2` },
  redaction_pool_busy: { table: 'redaction_pool_busy', select: `SELECT ctid FROM redaction_pool_busy WHERE minute < $1::timestamptz - interval '2 days' LIMIT $2` },
  // stage 6.2 (phase-6 plan D20, p9): approval rows (args, edited args, reason) follow the project's content retention
  // capped at 30 days, and 30 days when content storage is off; measured from when the row ended (decided, cancelled,
  // expired: `coalesce(decided_at, expires_at)`, so an unread expired row counts from its expiry)
  approvals: { table: 'approvals', select: `SELECT a.ctid FROM approvals a JOIN projects p ON p.id = a.project_id
    WHERE coalesce(a.decided_at, a.expires_at) < $1::timestamptz - make_interval(days => CASE WHEN p.content_enabled THEN least(30, p.retention_content_days) ELSE 30 END) LIMIT $2` },
  // stage 8.2 (phase-8 plan D9): eval case details (judge text) follow the approvals rule — the project's content
  // retention capped at 30 days, 30 days when content storage is off — by received_at (Console time)
  eval_case_details: { table: 'eval_case_details', select: `SELECT d.ctid FROM eval_case_details d JOIN projects p ON p.id = d.project_id
    WHERE d.received_at < $1::timestamptz - make_interval(days => CASE WHEN p.content_enabled THEN least(30, p.retention_content_days) ELSE 30 END) LIMIT $2` },
  // stage 8.2 (OQ3 (b)): eval case rows follow the project's span retention; run rows (eval_runs) are kept forever
  // stage 9.2 (phase-9 plan §7): OTLP daily counters kept 400 days (UTC days)
  otlp_daily: { table: 'otlp_daily', select: `SELECT ctid FROM otlp_daily WHERE day < ($1::timestamptz AT TIME ZONE 'UTC')::date - 400 LIMIT $2` },
  eval_results: { table: 'eval_results', select: `SELECT x.ctid FROM eval_results x JOIN projects p ON p.id = x.project_id WHERE x.received_at < $1::timestamptz - make_interval(days => p.retention_spans_days) LIMIT $2` },
};

async function deleteBatched(pool: Pool, table: string, select: string, now: Date, batch: number): Promise<{ rows: number; batches: number }> {
  let rows = 0;
  let batches = 0;
  for (;;) {
    const c = await pool.connect();
    let n: number;
    try {
      await c.query('BEGIN');
      await c.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
      n = (await c.query(`DELETE FROM ${table} WHERE ctid = ANY (ARRAY(${select}))`, [now, batch])).rowCount ?? 0;
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    rows += n;
    batches += 1;
    if (n < batch) return { rows, batches };
  }
}

/** drops `exporter_stats` entries (per exporter process, E6) not seen for 30 days */
async function pruneExporterStats(pool: Pool, now: Date): Promise<number> {
  const r = await pool.query(
    `UPDATE project_keys k SET exporter_stats = COALESCE((SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(k.exporter_stats) e
        WHERE (e.value ->> 'at')::timestamptz >= $1::timestamptz - interval '30 days'), '{}'::jsonb)
      WHERE EXISTS (SELECT 1 FROM jsonb_each(k.exporter_stats) e WHERE (e.value ->> 'at') IS NULL OR (e.value ->> 'at')::timestamptz < $1::timestamptz - interval '30 days')`,
    [now]);
  return r.rowCount ?? 0;
}

export async function runRetention(pool: Pool, now: Date, batch = BATCH): Promise<RunOutcome> {
  const deleted: Record<string, number> = {};
  let batches = 0;
  for (const [name, c] of Object.entries(CLASSES)) {
    const r = await deleteBatched(pool, c.table, c.select, now, batch);
    deleted[name] = r.rows;
    batches += r.batches;
  }
  const exporterStatsKeys = await pruneExporterStats(pool, now);
  return { result: 'ok', details: { deleted, batches, exporterStatsKeys } };
}
