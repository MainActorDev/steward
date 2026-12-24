/** The errors page (phase-3 plan §9.5, D7/M1, N3): the last 24 h by `received_at` (two-clock rule), each failure
 *  counted ONCE, at the span that failed.
 *  (a) model and tool spans with status `error` or `denied` whose code IS DISTINCT FROM 'ABORTED' (a stop the app asked
 *      for is the run's "aborted" status, not an error; `<>` would also drop a failed span that sent no code, since
 *      `NULL <> 'ABORTED'` is NULL), grouped by (kind, name, code); a null code is its own group ("(no code)");
 *  (b) run and workflow spans with status `error`, kept only when no other span of their subtree carries the same code
 *      (a provider failure is a failed model span AND a failed run with that code: `contracts/events/v1/errors.jsonl`);
 *  (c) the derived ABANDONED group: runs still open whose `received_at` is 24–48 h old, i.e. that became abandoned
 *      inside the window. */

import type { Pool, PoolClient } from 'pg';
import type { ErrorGroup, ErrorsResponse } from './schemas.ts';
import { HIDDEN_EVAL_CAP, isEval, notEval, num, spanLabel } from './sql.ts';
import { childrenOf, subtreeIds } from './subtree.ts';

type Db = Pool | PoolClient;

export const ERROR_GROUPS_MAX = 100;
const H = 3_600_000;

interface Group { kind: string; name: string; error_code: string | null; otlp: boolean; count: string; runs: string; first_seen: Date; last_seen: Date; sample_run_id: string; sample_span_id: string | null }

/** stage 8.2 (D24): spans of `eval:` sessions (eval case runs) are left out unless `includeEval`; `evalRuns` counts
 *  the eval runs received in the window, capped at 1,000 (W17), in both states (owner ruling G5, 8.3) */
export async function listErrors(db: Db, projectId: string, now: Date, includeEval = false): Promise<ErrorsResponse> {
  const from = new Date(now.getTime() - 24 * H);
  const prod = (a: string): string => (includeEval ? '' : ` AND ${notEval(a)}`);
  // (a) failed model/tool spans, counted at the span; stage 9.2 (phase-9 §2): and generic OTLP `span` rows (an HTTP
  // call that errored), which no other group would show
  const spans = await db.query<Group>(
    `SELECT kind, ${spanLabel('s')} AS name, error_code, (s.attrs->>'source' = 'otlp') IS TRUE AS otlp, count(*) AS count, count(DISTINCT run_id) AS runs,
            min(started_at) AS first_seen, max(started_at) AS last_seen,
            (array_agg(run_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_span_id
       FROM spans s WHERE s.project_id = $1 AND s.received_at >= $2 AND s.kind IN ('model', 'tool', 'span') AND s.status IN ('error', 'denied')
        AND s.error_code IS DISTINCT FROM 'ABORTED'${prod('s')}
      GROUP BY 1, 2, 3, 4`, [projectId, from]);

  // (b) failed runs/workflows of the window, kept only when no other span of their subtree carries the same code
  const failedRuns = await db.query<{ span_id: string; trace_id: string; kind: string; name: string; error_code: string | null; started_at: Date; otlp: boolean }>(
    `SELECT span_id, trace_id, kind, name, error_code, started_at, (attrs->>'source' = 'otlp') IS TRUE AS otlp FROM spans
      WHERE project_id = $1 AND received_at >= $2 AND kind IN ('run', 'workflow') AND status = 'error' AND error_code IS DISTINCT FROM 'ABORTED'${prod('spans')}`, [projectId, from]);
  const runGroups = new Map<string, { kind: string; name: string; code: string | null; otlp: boolean; ids: { id: string; at: Date }[] }>();
  if (failedRuns.rows.length) {
    const traces = [...new Set(failedRuns.rows.map((r) => r.trace_id))];
    const inTraces = await db.query<{ span_id: string; parent_span_id: string | null; run_id: string; kind: string; status: string; error_code: string | null; parent_run_id: string | null }>(
      `SELECT s.span_id, s.parent_span_id, s.run_id, s.kind, s.status, s.error_code, CASE WHEN p.kind IN ('run', 'tool') THEN p.run_id END AS parent_run_id
         FROM spans s LEFT JOIN spans p ON s.kind = 'run' AND p.project_id = s.project_id AND p.span_id = s.parent_span_id
        WHERE s.project_id = $1 AND s.trace_id = ANY($2::text[]) AND (s.kind = 'run' OR s.status IN ('error', 'denied'))`, [projectId, traces]);
    const kids = childrenOf(inTraces.rows.filter((s) => s.kind === 'run').map((s) => ({ runId: s.span_id, parentRunId: s.parent_run_id })));
    // a failed workflow's subtree: its stage runs (runs whose parent span is the workflow span) and theirs
    const workflows = new Set(failedRuns.rows.filter((r) => r.kind === 'workflow').map((r) => r.span_id));
    const wfKids = new Map<string, string[]>();
    for (const s of inTraces.rows) {
      if (s.kind !== 'run' || s.parent_span_id === null || !workflows.has(s.parent_span_id)) continue;
      wfKids.set(s.parent_span_id, [...(wfKids.get(s.parent_span_id) ?? []), s.span_id]);
    }
    const failedBy = new Map<string, { span_id: string; kind: string; code: string | null }[]>();
    for (const s of inTraces.rows) {
      if (s.status !== 'error' && s.status !== 'denied') continue;
      const l = failedBy.get(s.run_id);
      const e = { span_id: s.span_id, kind: s.kind, code: s.error_code };
      if (l) l.push(e); else failedBy.set(s.run_id, [e]);
    }
    for (const r of failedRuns.rows) {
      const sub = subtreeIds(r.span_id, r.kind === 'workflow' ? mergeKids(kids, wfKids) : kids);
      const carried = sub.some((id) => (failedBy.get(id) ?? []).some((f) => f.span_id !== r.span_id && f.code === r.error_code));
      if (carried) continue;
      const key = `${r.kind}\u0000${r.name}\u0000${r.error_code ?? ''}\u0000${r.error_code === null ? 'null' : ''}\u0000${r.otlp}`;
      const g = runGroups.get(key) ?? { kind: r.kind, name: r.name, code: r.error_code, otlp: r.otlp, ids: [] };
      g.ids.push({ id: r.span_id, at: r.started_at });
      runGroups.set(key, g);
    }
  }

  // (c) runs that became abandoned inside the window
  const abandoned = await db.query<Group>(
    `SELECT 'run' AS kind, name, 'ABANDONED' AS error_code, false AS otlp, count(*) AS count, count(*) AS runs, min(started_at) AS first_seen, max(started_at) AS last_seen,
            (array_agg(span_id ORDER BY started_at DESC, span_id))[1] AS sample_run_id, NULL AS sample_span_id
       FROM spans WHERE project_id = $1 AND kind = 'run' AND status = 'open' AND received_at >= $2 AND received_at < $3${prod('spans')}
      GROUP BY name`, [projectId, new Date(now.getTime() - 48 * H), from]);
  const evalN = num((await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM (SELECT 1 FROM spans s WHERE s.project_id = $1 AND s.kind = 'run' AND s.received_at >= $2 AND ${isEval('s')} LIMIT ${HIDDEN_EVAL_CAP + 1}) x`,
    [projectId, from])).rows[0]!.n);

  const groups: ErrorGroup[] = [
    ...spans.rows.map((g) => toGroup(g, false)),
    ...[...runGroups.values()].map((g) => {
      const sorted = [...g.ids].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? -1 : 1));
      return { kind: g.kind, name: g.name, errorCode: g.code, count: g.ids.length, runs: g.ids.length, firstSeen: sorted[sorted.length - 1]!.at.toISOString(),
        lastSeen: sorted[0]!.at.toISOString(), sampleRunId: sorted[0]!.id, sampleSpanId: sorted[0]!.id, derived: false,
        source: g.otlp ? 'otlp' as const : 'steward' as const };
    }),
    ...abandoned.rows.map((g) => toGroup(g, true)),
  ].sort((a, b) => b.count - a.count || (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0));
  return {
    from: from.toISOString(), to: now.toISOString(), groups: groups.slice(0, ERROR_GROUPS_MAX), truncated: groups.length > ERROR_GROUPS_MAX,
    evalRuns: { count: Math.min(evalN, HIDDEN_EVAL_CAP), capped: evalN > HIDDEN_EVAL_CAP, included: includeEval },
  };
}

function mergeKids(a: Map<string, string[]>, b: Map<string, string[]>): Map<string, string[]> {
  if (b.size === 0) return a;
  const m = new Map(a);
  for (const [k, v] of b) m.set(k, [...(m.get(k) ?? []), ...v]);
  return m;
}

const toGroup = (g: Group, derived: boolean): ErrorGroup => ({
  kind: g.kind, name: g.name, errorCode: g.error_code, count: num(g.count), runs: num(g.runs),
  firstSeen: g.first_seen.toISOString(), lastSeen: g.last_seen.toISOString(), sampleRunId: g.sample_run_id,
  sampleSpanId: derived ? null : g.sample_span_id, derived, source: g.otlp ? 'otlp' : 'steward',
});
