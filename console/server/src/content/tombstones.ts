/** Content tombstones (phase-4 plan D14, K11, K15, review M2, N8c): deleted content stays deleted, also for runs that
 *  show up after the delete.
 *  - A run delete tombstones every run id of the run's subtree; a session delete stores a session tombstone and
 *    tombstones every run of the session found then (`delete.ts`).
 *  - At ingest, inside the write transaction and before the content statement, the tombstones are INHERITED: a `run`
 *    span whose parent span belongs to a tombstoned run, or whose session has a session tombstone and whose start (app
 *    clock, corrected by the batch's skew estimate) is at or before that delete, gets its own tombstone, and content
 *    already stored for it is deleted. Applied to a FIXED POINT over the batch's run spans (a child and a grandchild in
 *    one batch, in either order), never in batch order.
 *  - A content item is refused `CONTENT_DELETED` when its run is tombstoned, or its session is and its run (by its
 *    stored run span, else by the item's own time) started at or before that delete.
 *  Concurrency: every writer of tombstones or content holds the project row (deletes `FOR UPDATE`, ingest `FOR SHARE`);
 *  two ingests both holding `FOR SHARE` serialise per run on a transaction advisory lock (`lockRuns`), taken in sorted
 *  order, only when the project has tombstones at all. */

import type { Pool, PoolClient } from 'pg';

export interface Tombstone { deletedAt: Date; actorLabel: string }

/** true when the project has any run or session tombstone (read after the project row lock: none can appear meanwhile) */
export async function hasTombstones(c: PoolClient, projectId: string): Promise<boolean> {
  const r = await c.query<{ x: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM content_tombstones WHERE project_id = $1) OR EXISTS (SELECT 1 FROM content_session_tombstones WHERE project_id = $1) AS x`, [projectId]);
  return r.rows[0]!.x;
}

/** one transaction advisory lock per run id, sorted (ingest vs ingest: a tombstone and content for the same run) */
export async function lockRuns(c: PoolClient, projectId: string, runIds: readonly string[]): Promise<void> {
  const ids = [...new Set(runIds)].sort();
  if (ids.length === 0) return;
  // unnest yields the (sorted) array in order, one lock per row
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1 || '/' || r, 0)) FROM unnest($2::text[]) AS x (r)`, [projectId, ids]);
}

/** D14 inheritance over the candidate runs (the batch's run spans and the runs of its content items), to a fixed
 *  point; writes the new tombstones and deletes content already stored for them; returns the newly tombstoned run ids */
export async function inheritTombstones(c: PoolClient, projectId: string, candidates: readonly string[], skewMs: number): Promise<string[]> {
  const ids = [...new Set(candidates)];
  if (ids.length === 0) return [];
  const runs = (await c.query<{ run_id: string; session_id: string | null; started_at: Date; parent_run: string | null }>(
    `SELECT r.span_id AS run_id, r.session_id, r.started_at, CASE WHEN p.kind IN ('run', 'tool') THEN p.run_id END AS parent_run
       FROM spans r LEFT JOIN spans p ON p.project_id = r.project_id AND p.span_id = r.parent_span_id
      WHERE r.project_id = $1 AND r.span_id = ANY($2::text[]) AND r.kind = 'run'`, [projectId, ids])).rows;
  if (runs.length === 0) return [];
  const touch = [...new Set([...runs.map((r) => r.run_id), ...runs.flatMap((r) => (r.parent_run ? [r.parent_run] : []))])];
  const tomb = new Map<string, Tombstone>((await c.query<{ run_id: string; deleted_at: Date; actor_label: string }>(
    `SELECT run_id, deleted_at, actor_label FROM content_tombstones WHERE project_id = $1 AND run_id = ANY($2::text[])`, [projectId, touch])).rows
    .map((t) => [t.run_id, { deletedAt: t.deleted_at, actorLabel: t.actor_label }]));
  const sessions = [...new Set(runs.flatMap((r) => (r.session_id ? [r.session_id] : [])))];
  const stomb = new Map<string, Tombstone>(sessions.length === 0 ? [] : (await c.query<{ session_id: string; deleted_at: Date; actor_label: string }>(
    `SELECT session_id, deleted_at, actor_label FROM content_session_tombstones WHERE project_id = $1 AND session_id = ANY($2::text[])`, [projectId, sessions])).rows
    .map((t) => [t.session_id, { deletedAt: t.deleted_at, actorLabel: t.actor_label }]));
  const added = new Map<string, Tombstone>();
  for (let changed = true; changed;) {
    changed = false;
    for (const r of runs) {
      if (tomb.has(r.run_id)) continue;
      const fromParent = r.parent_run !== null ? tomb.get(r.parent_run) : undefined;
      const s = r.session_id !== null ? stomb.get(r.session_id) : undefined;
      const fromSession = s !== undefined && r.started_at.getTime() - skewMs <= s.deletedAt.getTime() ? s : undefined;
      const t = fromParent ?? fromSession;
      if (t) { tomb.set(r.run_id, t); added.set(r.run_id, t); changed = true; }
    }
  }
  if (added.size === 0) return [];
  const rows = [...added.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  await c.query(
    `INSERT INTO content_tombstones (project_id, run_id, deleted_at, actor_label, scope)
     SELECT $1, r, d, a, 'inherited' FROM unnest($2::text[], $3::timestamptz[], $4::text[]) AS x (r, d, a) ON CONFLICT DO NOTHING`,
    [projectId, rows.map(([r]) => r), rows.map(([, t]) => t.deletedAt), rows.map(([, t]) => t.actorLabel)]);
  await c.query(`DELETE FROM content WHERE project_id = $1 AND run_id = ANY($2::text[])`, [projectId, rows.map(([r]) => r)]);
  return rows.map(([r]) => r);
}

/** for each item: is its content deleted (run tombstone, or session tombstone with the run started at or before it)? */
export async function deletedItems(c: Pool | PoolClient, projectId: string, items: readonly { runId: string; sessionId: string | null; ts: number }[], skewMs: number): Promise<boolean[]> {
  if (items.length === 0) return [];
  const r = await c.query<{ o: string; deleted: boolean }>(
    `SELECT x.o, (t.run_id IS NOT NULL)
              OR (st.session_id IS NOT NULL AND (coalesce(extract(epoch FROM rs.started_at) * 1000, x.ts) - $5::float8) <= extract(epoch FROM st.deleted_at) * 1000) AS deleted
       FROM unnest($2::text[], $3::text[], $4::float8[]) WITH ORDINALITY AS x (run_id, session_id, ts, o)
       LEFT JOIN content_tombstones t ON t.project_id = $1 AND t.run_id = x.run_id
       LEFT JOIN content_session_tombstones st ON st.project_id = $1 AND st.session_id = x.session_id
       LEFT JOIN spans rs ON rs.project_id = $1 AND rs.span_id = x.run_id AND rs.kind = 'run'
      ORDER BY x.o`,
    [projectId, items.map((i) => i.runId), items.map((i) => i.sessionId), items.map((i) => i.ts), skewMs]);
  return r.rows.map((x) => x.deleted);
}
