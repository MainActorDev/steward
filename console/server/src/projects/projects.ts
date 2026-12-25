/** Projects (design §Data model): an admin creates them; every project-owned table references `projects(id) ON DELETE
 *  CASCADE`, so deleting a project deletes its data; the audit row keeps the key ids, labels and row counts (E23). */

import type { Pool, PoolClient } from 'pg';
import { HttpProblem } from '../http/problem.ts';

/** a project redaction rule (K13): compiled with `gu` plus `flags` */
export interface RedactionRule { name: string; pattern: string; flags: '' | 'i' }

export interface Project {
  id: string; name: string; retentionSpansDays: number; retentionUsageDays: number | null; createdAt: Date; updatedAt: Date;
  /** stage 4.2 (K15, D20): the content switch, content retention (≤ span retention, D7) and the redaction rules, which
   *  members see (patterns are not secret); the last rule that failed (timed out or crashed a worker) and when */
  contentEnabled: boolean; retentionContentDays: number; redactionRules: RedactionRule[];
  redactionFailedAt: Date | null; redactionFailedRule: string | null;
}

const COLS = 'id, name, retention_spans_days, retention_usage_days, created_at, updated_at, content_enabled, retention_content_days, redaction_rules, redaction_failed_at, redaction_failed_rule';
const toProject = (r: Record<string, unknown>): Project => ({
  id: r['id'] as string, name: r['name'] as string, retentionSpansDays: r['retention_spans_days'] as number,
  retentionUsageDays: r['retention_usage_days'] as number | null, createdAt: r['created_at'] as Date, updatedAt: r['updated_at'] as Date,
  contentEnabled: r['content_enabled'] as boolean, retentionContentDays: r['retention_content_days'] as number,
  redactionRules: (r['redaction_rules'] ?? []) as RedactionRule[],
  redactionFailedAt: (r['redaction_failed_at'] ?? null) as Date | null, redactionFailedRule: (r['redaction_failed_rule'] ?? null) as string | null,
});

/** D7: content days above span days → 400 naming both */
export function checkContentDays(retentionContentDays: number, retentionSpansDays: number): void {
  if (retentionContentDays > retentionSpansDays) {
    throw new HttpProblem(400, 'RETENTION_CONTENT_TOO_LONG', `retentionContentDays (${retentionContentDays}) must not exceed retentionSpansDays (${retentionSpansDays}): content is reachable only through its span`);
  }
}

export async function listProjects(db: Pool | PoolClient): Promise<Project[]> {
  // phase-9 D19 (site 1): a project queued for the background purge is gone from every list
  return (await db.query(`SELECT ${COLS} FROM projects WHERE deleting_at IS NULL ORDER BY id`)).rows.map(toProject);
}

/** `GET /api/projects` (phase-3 plan §8): each project with its newest `received_at` (`spans_received`) and its active
 *  key count */
export async function listProjectsWithStats(db: Pool | PoolClient): Promise<(Project & { lastEventAt: Date | null; activeKeys: number })[]> {
  const r = await db.query(`SELECT ${COLS},
      (SELECT max(s.received_at) FROM spans s WHERE s.project_id = p.id) AS last_event_at,
      (SELECT count(*) FROM project_keys k WHERE k.project_id = p.id AND k.revoked_at IS NULL)::int AS active_keys
    FROM projects p WHERE p.deleting_at IS NULL ORDER BY id`);
  return r.rows.map((x) => ({ ...toProject(x), lastEventAt: x['last_event_at'] as Date | null, activeKeys: x['active_keys'] as number }));
}

export async function getProject(db: Pool | PoolClient, id: string, lock = false): Promise<Project | null> {
  // phase-9 D19 (site 2): a project being deleted reads as missing (every route answers 404)
  const r = await db.query(`SELECT ${COLS} FROM projects WHERE id = $1 AND deleting_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id]);
  return r.rows[0] ? toProject(r.rows[0]) : null;
}

export async function insertProject(c: PoolClient, p: { id: string; name: string; retentionSpansDays?: number | undefined; retentionUsageDays?: number | null | undefined; retentionContentDays?: number | undefined }, now: Date): Promise<Project> {
  const spanDays = p.retentionSpansDays ?? 365;
  // K15: content days default to min(30, span days) (a 7-day project gets 7, never a CHECK failure)
  const contentDays = p.retentionContentDays ?? Math.min(30, spanDays);
  checkContentDays(contentDays, spanDays);
  // phase-9 D19: the id is still held by a project the background purge has not finished
  if ((await c.query('SELECT 1 FROM projects WHERE id = $1 AND deleting_at IS NOT NULL', [p.id])).rowCount) {
    throw new HttpProblem(409, 'PROJECT_DELETING', 'a project with this id is still being deleted; try again later');
  }
  try {
    const r = await c.query(
      `INSERT INTO projects (id, name, retention_spans_days, retention_usage_days, retention_content_days, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING ${COLS}`,
      [p.id, p.name, spanDays, p.retentionUsageDays ?? null, contentDays, now],
    );
    return toProject(r.rows[0]);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpProblem(409, 'PROJECT_EXISTS', 'a project with this id exists');
    throw err;
  }
}

export interface ProjectChange { name: string; retentionSpansDays: number; retentionUsageDays: number | null; retentionContentDays: number; contentEnabled: boolean }

export async function updateProject(c: PoolClient, id: string, p: ProjectChange, now: Date): Promise<Project> {
  checkContentDays(p.retentionContentDays, p.retentionSpansDays);
  const r = await c.query(
    `UPDATE projects SET name = $2, retention_spans_days = $3, retention_usage_days = $4, retention_content_days = $5, content_enabled = $6, updated_at = $7
      WHERE id = $1 RETURNING ${COLS}`,
    [id, p.name, p.retentionSpansDays, p.retentionUsageDays, p.retentionContentDays, p.contentEnabled, now]);
  return toProject(r.rows[0]);
}

/** phase-8 D10: the loose eval case tables and the purge queue are never counted with `count(*)` (one project-year
 *  is 1.46 M case rows: 2 s on first touch, p13); the preview shows `approxEvalCases` = `sum(cases)` over the
 *  project's runs instead (the purge queue is counted only on the System page) */
export const UNCOUNTED_TABLES: ReadonlySet<string> = new Set(['eval_results', 'eval_case_details', 'eval_purge_runs', 'project_purge']);

/** about how many eval case rows the project's runs hold (D10: `sum(cases)` over its own runs only, W20b) */
export async function approxEvalCases(c: Pool | PoolClient, id: string): Promise<number> {
  return Number((await c.query<{ n: string }>('SELECT coalesce(sum(cases), 0)::bigint AS n FROM eval_runs WHERE project_id = $1', [id])).rows[0]!.n);
}

/** row counts per project-owned table (every table with a `project_id` column but `UNCOUNTED_TABLES`), for the
 *  deletion audit row and the delete preview (phase-3 plan §9.5) */
export async function projectRowCounts(c: Pool | PoolClient, id: string): Promise<Record<string, number>> {
  const tables = await c.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'project_id' ORDER BY table_name`,
  );
  const out: Record<string, number> = {};
  for (const { t } of tables.rows) {
    if (UNCOUNTED_TABLES.has(t)) continue;
    const q = await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${'"' + t.replace(/"/g, '""') + '"'} WHERE project_id = $1`, [id]);
    out[t] = Number(q.rows[0]!.n);
  }
  return out;
}

/** phase-8 D10: the eval case tables are loose (no FK). In the delete's transaction, under the post's `evals:` lock (a
 *  post in flight finishes first), every run of the project is queued in `eval_purge_runs`; the jobs leader then
 *  purges the case rows in small batches. The run ids are UUIDs, so a project re-created under the same id never has
 *  its own rows touched by the pending purge. */
/** phase-9 D19: above this many `spans` + `usage` + `content` rows the delete runs in the background (rv-s1: the
 *  cascade takes ~4 s per 1 M spans, over the 10 s request limit at a 10× project-year) */
export const BACKGROUND_DELETE_ROWS = 200_000;

/** phase-9 D19: mark the project deleting, revoke its keys (ingest answers 401 at once), drop its queued webhook
 *  messages (the status CHECK has no "cancelled"), queue the purge; the jobs leader deletes its rows in batches.
 *  `rows` = the spans + usage + content rows the route counted (stored as `queued_rows`: System's "rows left") */
export async function queueProjectDelete(c: PoolClient, id: string, rows: number): Promise<void> {
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1::text, 0))`, [id]);
  await c.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT project_id, id, cases FROM eval_runs WHERE project_id = $1 ON CONFLICT DO NOTHING`, [id]);
  await c.query('UPDATE projects SET deleting_at = now() WHERE id = $1', [id]);
  await c.query('UPDATE project_keys SET revoked_at = now() WHERE project_id = $1 AND revoked_at IS NULL', [id]);
  await c.query(`DELETE FROM webhook_deliveries WHERE project_id = $1 AND status IN ('pending', 'sending')`, [id]);
  await c.query('INSERT INTO project_purge (project_id, queued_rows) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, rows]);
}

export async function deleteProject(c: PoolClient, id: string): Promise<void> {
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1::text, 0))`, [id]);
  await c.query(`INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT project_id, id, cases FROM eval_runs WHERE project_id = $1 ON CONFLICT DO NOTHING`, [id]);
  await c.query('DELETE FROM projects WHERE id = $1', [id]);
}
