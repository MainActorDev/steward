/** Projects (design §Data model): an admin creates them; every project-owned table references `projects(id) ON DELETE
 *  CASCADE`, so deleting a project deletes its data; the audit row keeps the key ids, labels and row counts (E23). */

import type { Pool, PoolClient } from 'pg';
import { HttpProblem } from '../http/problem.ts';

export interface Project { id: string; name: string; retentionSpansDays: number; retentionUsageDays: number | null; createdAt: Date; updatedAt: Date }

const COLS = 'id, name, retention_spans_days, retention_usage_days, created_at, updated_at';
const toProject = (r: Record<string, unknown>): Project => ({
  id: r['id'] as string, name: r['name'] as string, retentionSpansDays: r['retention_spans_days'] as number,
  retentionUsageDays: r['retention_usage_days'] as number | null, createdAt: r['created_at'] as Date, updatedAt: r['updated_at'] as Date,
});

export async function listProjects(db: Pool | PoolClient): Promise<Project[]> {
  return (await db.query(`SELECT ${COLS} FROM projects ORDER BY id`)).rows.map(toProject);
}

/** `GET /api/projects` (phase-3 plan §8): each project with its newest `received_at` (`spans_received`) and its active
 *  key count */
export async function listProjectsWithStats(db: Pool | PoolClient): Promise<(Project & { lastEventAt: Date | null; activeKeys: number })[]> {
  const r = await db.query(`SELECT ${COLS},
      (SELECT max(s.received_at) FROM spans s WHERE s.project_id = p.id) AS last_event_at,
      (SELECT count(*) FROM project_keys k WHERE k.project_id = p.id AND k.revoked_at IS NULL)::int AS active_keys
    FROM projects p ORDER BY id`);
  return r.rows.map((x) => ({ ...toProject(x), lastEventAt: x['last_event_at'] as Date | null, activeKeys: x['active_keys'] as number }));
}

export async function getProject(db: Pool | PoolClient, id: string, lock = false): Promise<Project | null> {
  const r = await db.query(`SELECT ${COLS} FROM projects WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  return r.rows[0] ? toProject(r.rows[0]) : null;
}

export async function insertProject(c: PoolClient, p: { id: string; name: string; retentionSpansDays?: number | undefined; retentionUsageDays?: number | null | undefined }, now: Date): Promise<Project> {
  try {
    const r = await c.query(
      `INSERT INTO projects (id, name, retention_spans_days, retention_usage_days, created_at, updated_at) VALUES ($1, $2, COALESCE($3, 365), $4, $5, $5) RETURNING ${COLS}`,
      [p.id, p.name, p.retentionSpansDays ?? null, p.retentionUsageDays ?? null, now],
    );
    return toProject(r.rows[0]);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpProblem(409, 'PROJECT_EXISTS', 'a project with this id exists');
    throw err;
  }
}

export async function updateProject(c: PoolClient, id: string, p: { name: string; retentionSpansDays: number; retentionUsageDays: number | null }, now: Date): Promise<Project> {
  const r = await c.query(`UPDATE projects SET name = $2, retention_spans_days = $3, retention_usage_days = $4, updated_at = $5 WHERE id = $1 RETURNING ${COLS}`, [id, p.name, p.retentionSpansDays, p.retentionUsageDays, now]);
  return toProject(r.rows[0]);
}

/** row counts per project-owned table (every table with a `project_id` column), for the deletion audit row and the
 *  delete preview (phase-3 plan §9.5) */
export async function projectRowCounts(c: Pool | PoolClient, id: string): Promise<Record<string, number>> {
  const tables = await c.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'project_id' ORDER BY table_name`,
  );
  const out: Record<string, number> = {};
  for (const { t } of tables.rows) {
    const q = await c.query<{ n: string }>(`SELECT count(*) AS n FROM ${'"' + t.replace(/"/g, '""') + '"'} WHERE project_id = $1`, [id]);
    out[t] = Number(q.rows[0]!.n);
  }
  return out;
}

export async function deleteProject(c: PoolClient, id: string): Promise<void> {
  await c.query('DELETE FROM projects WHERE id = $1', [id]);
}
