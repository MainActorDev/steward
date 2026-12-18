/** Sessions (phase-3 plan §9.5): one row per session id, newest activity first, keyset pages on
 *  (`max(started_at)`, `session_id`). `runs` and `errors` count run spans (sub-runs included); tokens and cost sum the
 *  usage rows of that session (`usage_session`), so nothing is counted twice. A session's detail lists every run span
 *  of it, oldest first, with own numbers and `parentRunId` (a session can hold a parent and its child). */

import type { Pool, PoolClient } from 'pg';
import { HttpProblem } from '../http/problem.ts';
import { decodeCursor, encodeCursor, filterHash } from './cursor.ts';
import { runCols, toRunRows, type RunSpan } from './runs.ts';
import type { SessionResponse, SessionRow, SessionsResponse } from './schemas.ts';
import { fromMicros, money, num, Params, toMicros } from './sql.ts';

type Db = Pool | PoolClient;

export const SESSION_MAX_RUNS = 500;
const SESSIONS_FILTER = filterHash({});

interface AggRow { session_id: string; runs: string; first_started_at: Date; last_started_at: Date; agents: string[] | null; errors: string; t_us: string }

const AGG = `s.session_id, count(*) AS runs, min(s.started_at) AS first_started_at, max(s.started_at) AS last_started_at,
  array_agg(DISTINCT s.agent_id ORDER BY s.agent_id) FILTER (WHERE s.agent_id IS NOT NULL) AS agents,
  count(*) FILTER (WHERE s.status = 'error') AS errors, ${toMicros('max(s.started_at)')}::text AS t_us`;

async function usageBySession(db: Db, projectId: string, ids: string[]): Promise<Map<string, { tokens: number; costUsd: number | null; unpriced: number }>> {
  const out = new Map<string, { tokens: number; costUsd: number | null; unpriced: number }>();
  if (ids.length === 0) return out;
  const r = await db.query<{ session_id: string; tokens: string | null; cost_usd: string | null; unpriced: string }>(
    `SELECT session_id, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost_usd,
            count(*) FILTER (WHERE NOT priced) AS unpriced FROM usage WHERE project_id = $1 AND session_id = ANY($2::text[]) GROUP BY session_id`, [projectId, ids]);
  for (const x of r.rows) out.set(x.session_id, { tokens: num(x.tokens), costUsd: money(x.cost_usd), unpriced: num(x.unpriced) });
  return out;
}

const toSessionRow = (a: AggRow, u: { tokens: number; costUsd: number | null; unpriced: number } | undefined): SessionRow => ({
  sessionId: a.session_id, runs: num(a.runs), firstStartedAt: a.first_started_at.toISOString(), lastStartedAt: a.last_started_at.toISOString(),
  agents: a.agents ?? [], errors: num(a.errors), tokens: u?.tokens ?? 0, costUsd: u?.costUsd ?? null, unpricedCalls: u?.unpriced ?? 0,
});

export async function listSessions(db: Db, projectId: string, q: { cursor?: string | undefined; limit: number }): Promise<SessionsResponse> {
  const cur = q.cursor !== undefined ? decodeCursor(q.cursor, 'sessions', SESSIONS_FILTER) : null;
  const p = new Params();
  const pid = p.add(projectId);
  let having = '';
  if (cur) {
    const t = fromMicros(p.add(cur.t));
    const id = p.add(cur.id);
    having = cur.d === 'older'
      ? `HAVING max(s.started_at) <= ${t} AND (max(s.started_at) < ${t} OR (max(s.started_at) = ${t} AND s.session_id > ${id}))`
      : `HAVING max(s.started_at) >= ${t} AND (max(s.started_at) > ${t} OR (max(s.started_at) = ${t} AND s.session_id < ${id}))`;
  }
  const newer = cur?.d === 'newer';
  const order = newer ? 'ORDER BY max(s.started_at) ASC, s.session_id DESC' : 'ORDER BY max(s.started_at) DESC, s.session_id ASC';
  const page = await db.query<AggRow>(`SELECT ${AGG} FROM spans s WHERE s.project_id = ${pid} AND s.kind = 'run' AND s.session_id IS NOT NULL
    GROUP BY s.session_id ${having} ${order} LIMIT ${p.add(q.limit + 1)}`, p.values);
  const more = page.rows.length > q.limit;
  let rows = page.rows.slice(0, q.limit);
  if (newer) rows = rows.reverse();
  const cursorOf = (r: AggRow, d: 'older' | 'newer'): string => encodeCursor({ k: 'sessions', d, t: r.t_us, id: r.session_id, f: SESSIONS_FILTER });
  let next: string | null = null;
  let prev: string | null = null;
  if (rows.length > 0) {
    if (newer) { next = cursorOf(rows[rows.length - 1]!, 'older'); prev = more ? cursorOf(rows[0]!, 'newer') : null; }
    else { next = more ? cursorOf(rows[rows.length - 1]!, 'older') : null; prev = cur ? cursorOf(rows[0]!, 'newer') : null; }
  }
  const usage = await usageBySession(db, projectId, rows.map((r) => r.session_id));
  let runsWithoutSession: number | null = null;
  if (!cur) {
    runsWithoutSession = num((await db.query<{ n: string }>(`SELECT count(*) AS n FROM spans WHERE project_id = $1 AND kind = 'run' AND session_id IS NULL`, [projectId])).rows[0]!.n);
  }
  return { sessions: rows.map((r) => toSessionRow(r, usage.get(r.session_id))), runsWithoutSession, next, prev };
}

export async function readSession(db: Db, projectId: string, sessionId: string, now: Date): Promise<SessionResponse> {
  const agg = await db.query<AggRow>(`SELECT ${AGG} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.session_id = $2 GROUP BY s.session_id`, [projectId, sessionId]);
  if (!agg.rows[0]) throw new HttpProblem(404, 'NOT_FOUND', 'no such session in this project');
  const usage = await usageBySession(db, projectId, [sessionId]);
  const runs = await db.query<RunSpan>(`SELECT ${runCols('$3')} FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.session_id = $2
    ORDER BY s.started_at, s.span_id LIMIT ${SESSION_MAX_RUNS + 1}`, [projectId, sessionId, now]);
  const truncated = runs.rows.length > SESSION_MAX_RUNS;
  return {
    session: toSessionRow(agg.rows[0], usage.get(sessionId)),
    runs: await toRunRows(db, projectId, runs.rows.slice(0, SESSION_MAX_RUNS), { subtree: false, current: true }),
    truncated,
  };
}
