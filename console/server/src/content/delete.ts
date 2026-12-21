/** Content deletes (phase-4 plan K18, D9, D14, owner Q1 = yes). Every delete runs in one transaction that first takes
 *  the project row `FOR UPDATE` (ingest takes it `FOR SHARE`), so content cannot land between a delete and its
 *  tombstone; the previews run the same queries without changing anything.
 *  - a run: the content of the run's SUBTREE (the trace's run spans, `read/subtree.ts`: a sub-run's content goes too, a
 *    sibling run in the same trace keeps its content), and a tombstone per run id of the subtree;
 *  - a session: the content of the session's runs (found in `spans` and `content`), a tombstone per run and a session
 *    tombstone (runs of the session that start after it are stored again, D14);
 *  - the whole project (Q1): every content item, and a tombstone per run id that had content (re-sent content of those
 *    runs is refused). */

import type { Pool, PoolClient } from 'pg';
import { childrenOf, subtreeIds } from '../read/subtree.ts';

type Db = Pool | PoolClient;

export interface DeleteCounts { items: number; bytes: number; runs: number }
/** a preview (4.3): the counts, the values redacted in them (the run peek's "Redacted"), and the delete that already ran
 *  for the run or session (the peek's and session drawer's "Deleted by …"; a session's later runs may hold new content) */
export interface Preview extends DeleteCounts { redactions: number; deleted: { at: string; by: string; scope: string } | null }
export type Scope = 'run' | 'session' | 'project';

/** the run ids a run delete covers (root first), or null when neither a run span nor content names the run */
export async function runSubtree(db: Db, projectId: string, runId: string): Promise<string[] | null> {
  const head = await db.query<{ trace_id: string }>(`SELECT trace_id FROM spans WHERE project_id = $1 AND span_id = $2 AND kind = 'run'`, [projectId, runId]);
  const traceId = head.rows[0]?.trace_id;
  if (traceId === undefined) {
    const c = await db.query(`SELECT 1 FROM content WHERE project_id = $1 AND run_id = $2 LIMIT 1`, [projectId, runId]);
    return c.rows.length > 0 ? [runId] : null;
  }
  const links = await db.query<{ span_id: string; parent_run_id: string | null }>(
    `SELECT r.span_id, CASE WHEN p.kind IN ('run', 'tool') THEN p.run_id END AS parent_run_id
       FROM spans r LEFT JOIN spans p ON p.project_id = r.project_id AND p.span_id = r.parent_span_id
      WHERE r.project_id = $1 AND r.trace_id = $2 AND r.kind = 'run'`, [projectId, traceId]);
  return subtreeIds(runId, childrenOf(links.rows.map((l) => ({ runId: l.span_id, parentRunId: l.parent_run_id }))));
}

/** the run ids of a session: its run spans and the runs of its content */
export async function sessionRuns(db: Db, projectId: string, sessionId: string): Promise<string[]> {
  const r = await db.query<{ run_id: string }>(
    `SELECT span_id AS run_id FROM spans WHERE project_id = $1 AND session_id = $2 AND kind = 'run'
     UNION SELECT DISTINCT run_id FROM content WHERE project_id = $1 AND session_id = $2 ORDER BY 1`, [projectId, sessionId]);
  return r.rows.map((x) => x.run_id);
}

type Counted = { items: number; bytes: number; redactions: number };
const SUMS = `count(*) AS n, coalesce(sum(stored_bytes), 0) AS b, coalesce(sum(redactions_sdk + redactions_console), 0) AS r`;
const counted = (row: { n: string; b: string; r: string }): Counted => ({ items: Number(row.n), bytes: Number(row.b), redactions: Number(row.r) });

async function countRuns(db: Db, projectId: string, runIds: readonly string[]): Promise<Counted> {
  const r = await db.query<{ n: string; b: string; r: string }>(`SELECT ${SUMS} FROM content WHERE project_id = $1 AND run_id = ANY($2::text[])`, [projectId, runIds]);
  return counted(r.rows[0]!);
}

async function countSession(db: Db, projectId: string, sessionId: string, runIds: readonly string[]): Promise<Counted> {
  const r = await db.query<{ n: string; b: string; r: string }>(
    `SELECT ${SUMS} FROM content WHERE project_id = $1 AND (session_id = $2 OR run_id = ANY($3::text[]))`, [projectId, sessionId, runIds]);
  return counted(r.rows[0]!);
}

const deletedOf = (row: { deleted_at: Date; actor_label: string; scope: string } | undefined): Preview['deleted'] =>
  (row ? { at: row.deleted_at.toISOString(), by: row.actor_label, scope: row.scope } : null);

export async function previewRun(db: Db, projectId: string, runId: string): Promise<Preview | null> {
  const ids = await runSubtree(db, projectId, runId);
  if (ids === null) return null;
  const t = await db.query<{ deleted_at: Date; actor_label: string; scope: string }>(
    `SELECT deleted_at, actor_label, scope FROM content_tombstones WHERE project_id = $1 AND run_id = $2`, [projectId, runId]);
  return { ...(await countRuns(db, projectId, ids)), runs: ids.length, deleted: deletedOf(t.rows[0]) };
}

export async function previewSession(db: Db, projectId: string, sessionId: string): Promise<Preview> {
  const ids = await sessionRuns(db, projectId, sessionId);
  const t = await db.query<{ deleted_at: Date; actor_label: string; scope: string }>(
    `SELECT deleted_at, actor_label, 'session' AS scope FROM content_session_tombstones WHERE project_id = $1 AND session_id = $2`, [projectId, sessionId]);
  return { ...(await countSession(db, projectId, sessionId, ids)), runs: ids.length, deleted: deletedOf(t.rows[0]) };
}

export async function previewProject(db: Db, projectId: string): Promise<DeleteCounts> {
  const r = await db.query<{ n: string; b: string; runs: string }>(
    `SELECT count(*) AS n, coalesce(sum(stored_bytes), 0) AS b, count(DISTINCT run_id) AS runs FROM content WHERE project_id = $1`, [projectId]);
  return { items: Number(r.rows[0]!.n), bytes: Number(r.rows[0]!.b), runs: Number(r.rows[0]!.runs) };
}

async function tombstone(c: PoolClient, projectId: string, runIds: readonly string[], at: Date, actor: string, scope: Scope): Promise<void> {
  const ids = [...new Set(runIds)].sort();
  if (ids.length === 0) return;
  // the first delete of a run stays its delete (a later one does not move deleted_at)
  await c.query(`INSERT INTO content_tombstones (project_id, run_id, deleted_at, actor_label, scope)
    SELECT $1, r, $3, $4, $5 FROM unnest($2::text[]) AS x (r) ON CONFLICT DO NOTHING`, [projectId, ids, at, actor, scope]);
}

/** the caller holds the project row FOR UPDATE */
export async function deleteRunContent(c: PoolClient, projectId: string, runId: string, at: Date, actor: string): Promise<(DeleteCounts & { runIds: string[] }) | null> {
  const ids = await runSubtree(c, projectId, runId);
  if (ids === null) return null;
  const d = await c.query<{ b: number }>(`DELETE FROM content WHERE project_id = $1 AND run_id = ANY($2::text[]) RETURNING stored_bytes AS b`, [projectId, ids]);
  await tombstone(c, projectId, ids, at, actor, 'run');
  return { items: d.rows.length, bytes: d.rows.reduce((s, x) => s + x.b, 0), runs: ids.length, runIds: ids };
}

export async function deleteSessionContent(c: PoolClient, projectId: string, sessionId: string, at: Date, actor: string): Promise<DeleteCounts & { runIds: string[] }> {
  const ids = await sessionRuns(c, projectId, sessionId);
  const d = await c.query<{ b: number }>(`DELETE FROM content WHERE project_id = $1 AND (session_id = $2 OR run_id = ANY($3::text[])) RETURNING stored_bytes AS b`, [projectId, sessionId, ids]);
  await tombstone(c, projectId, ids, at, actor, 'session');
  await c.query(`INSERT INTO content_session_tombstones (project_id, session_id, deleted_at, actor_label) VALUES ($1, $2, $3, $4)
    ON CONFLICT (project_id, session_id) DO UPDATE SET deleted_at = excluded.deleted_at, actor_label = excluded.actor_label`, [projectId, sessionId, at, actor]);
  return { items: d.rows.length, bytes: d.rows.reduce((s, x) => s + x.b, 0), runs: ids.length, runIds: ids };
}

export async function purgeProjectContent(c: PoolClient, projectId: string, at: Date, actor: string): Promise<DeleteCounts> {
  const d = await c.query<{ b: number; run_id: string }>(`DELETE FROM content WHERE project_id = $1 RETURNING stored_bytes AS b, run_id`, [projectId]);
  const runs = [...new Set(d.rows.map((x) => x.run_id))];
  await tombstone(c, projectId, runs, at, actor, 'project');
  return { items: d.rows.length, bytes: d.rows.reduce((s, x) => s + x.b, 0), runs: runs.length };
}
