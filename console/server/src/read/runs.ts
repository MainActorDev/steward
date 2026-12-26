/** The runs list (phase-3 plan §9.5, D1, P1–P6): top-level finished runs (abandoned included) newest first by app time,
 *  keyset pages with microsecond cursors and a bounded range, plus the "running now" group on page 1. Row numbers
 *  cover each run's subtree, computed with two set-based queries per page (P4) and folded in TypeScript. */

import type { Pool, PoolClient } from 'pg';
import { decodeCursor, encodeCursor, filterHash, type Cursor } from './cursor.ts';
import type { RunRow, RunsResponse } from './schemas.ts';
import { fromMicros, HIDDEN_EVAL_CAP, isEval, iso, money, notEval, notRunning, num, Params, runStatus, toMicros, topLevel } from './sql.ts';
import { childrenOf, foldSubtree, subtreeIds, ZERO, type RunNumbers } from './subtree.ts';

type Db = Pool | PoolClient;

export const RUN_STATUSES = ['ok', 'error', 'aborted', 'abandoned'] as const;
export const RUNNING_MAX = 50;

/** the columns of a run span every run read selects (alias `s`; `now` = the request-time placeholder) */
export const runCols = (now: string): string => `s.span_id, s.trace_id, s.parent_span_id, s.name, ${runStatus('s', now)} AS status, s.error_code,
  s.agent_id, s.agent_version, s.session_id, s.started_at, s.ended_at, s.received_at,
  CASE WHEN jsonb_typeof(s.attrs->'hops') = 'number' THEN (s.attrs->>'hops')::numeric::int END AS hops, ${toMicros('s.started_at')}::text AS t_us,
  CASE WHEN s.attrs->>'source' = 'otlp' THEN 'otlp' ELSE 'steward' END AS source,
  CASE WHEN s.attrs->>'source' = 'otlp' AND jsonb_typeof(s.attrs->'service.name') = 'string' THEN s.attrs->>'service.name' END AS service_name,
  s.serve_key_id, (SELECT k.label FROM project_keys k WHERE k.id = s.serve_key_id AND k.project_id = s.project_id) AS serve_key_label`;

export interface RunSpan {
  span_id: string; trace_id: string; parent_span_id: string | null; name: string; status: string; error_code: string | null;
  agent_id: string | null; agent_version: string | null; session_id: string | null;
  started_at: Date; ended_at: Date | null; received_at: Date; hops: number | null; t_us: string;
  /** 9.4 (§21.11 gaps 4, 5): how the run's root span arrived, and its OTLP resource's `service.name` */
  source: 'steward' | 'otlp'; service_name: string | null;
  /** steward serve S4: the validated serve key that started the run (null: none) and its label */
  serve_key_id: string | null; serve_key_label: string | null;
}

export interface TraceFacts {
  /** own numbers per run id */
  own: Map<string, RunNumbers>;
  /** parent run id per run (null: top-level by D1) */
  parent: Map<string, string | null>;
}

/** P4 (a)+(b): per-run model/tool counts and each run's parent run over whole traces, then usage per run id */
export async function traceFacts(db: Db, projectId: string, traceIds: string[]): Promise<TraceFacts> {
  const own = new Map<string, RunNumbers>();
  const parent = new Map<string, string | null>();
  if (traceIds.length === 0) return { own, parent };
  const counts = await db.query<{ run_id: string; model_calls: string; tool_calls: string; is_run: boolean; parent_run_id: string | null }>(
    `SELECT s.run_id, count(*) FILTER (WHERE s.kind = 'model') AS model_calls, count(*) FILTER (WHERE s.kind = 'tool') AS tool_calls,
            bool_or(s.kind = 'run' AND s.span_id = s.run_id) AS is_run,
            max(CASE WHEN s.kind = 'run' AND s.span_id = s.run_id THEN
                  (SELECT CASE WHEN p.kind IN ('run', 'tool') THEN p.run_id END FROM spans p WHERE p.project_id = s.project_id AND p.span_id = s.parent_span_id) END) AS parent_run_id
       FROM spans s WHERE s.project_id = $1 AND s.trace_id = ANY($2::text[]) GROUP BY s.trace_id, s.run_id`,
    [projectId, traceIds]);
  for (const r of counts.rows) {
    own.set(r.run_id, { ...ZERO, modelCalls: num(r.model_calls), toolCalls: num(r.tool_calls) });
    if (r.is_run) parent.set(r.run_id, r.parent_run_id);
  }
  await addUsage(db, projectId, own);
  return { own, parent };
}

/** P4 (b): usage per run id (`usage_run`), added into `own` */
export async function addUsage(db: Db, projectId: string, own: Map<string, RunNumbers>): Promise<void> {
  const ids = [...own.keys()];
  if (ids.length === 0) return;
  const u = await db.query<{ run_id: string; tokens: string | null; cost_usd: string | null; unpriced: string; unpriced_model: string | null }>(
    `SELECT run_id, sum(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens) AS tokens, sum(cost_usd) AS cost_usd,
            count(*) FILTER (WHERE NOT priced) AS unpriced, min(model COLLATE "C") FILTER (WHERE NOT priced) AS unpriced_model
       FROM usage WHERE project_id = $1 AND run_id = ANY($2::text[]) GROUP BY run_id`, [projectId, ids]);
  for (const r of u.rows) {
    const o = own.get(r.run_id)!;
    own.set(r.run_id, { ...o, tokens: num(r.tokens), costUsd: money(r.cost_usd), unpricedCalls: num(r.unpriced), unpricedModel: r.unpriced_model });
  }
}

type Current = RunRow['current'];
const KINDS = new Set(['model', 'tool', 'run', 'workflow']);

/** the newest started span of each run in these traces (the running group's "current" step) */
async function newestSpans(db: Db, projectId: string, traceIds: string[]): Promise<Map<string, NonNullable<Current>>> {
  const out = new Map<string, NonNullable<Current>>();
  if (traceIds.length === 0) return out;
  const r = await db.query<{ run_id: string; kind: string; name: string; label: string | null; started_at: Date }>(
    `SELECT DISTINCT ON (s.run_id) s.run_id, s.kind, s.name, s.started_at,
            CASE s.kind WHEN 'tool' THEN s.attrs->>'tool' WHEN 'model' THEN coalesce(s.attrs->'served'->>'model', s.attrs->>'requestedModel') END AS label
       FROM spans s WHERE s.project_id = $1 AND s.trace_id = ANY($2::text[]) ORDER BY s.run_id, s.started_at DESC, s.span_id DESC`, [projectId, traceIds]);
  for (const x of r.rows) {
    out.set(x.run_id, { kind: (KINDS.has(x.kind) ? x.kind : 'run') as NonNullable<Current>['kind'], name: x.name, label: x.label, startedAt: x.started_at.toISOString() });
  }
  return out;
}

export interface RowOptions { subtree: boolean; current: boolean }

/** run spans → RunRows with numbers (subtree or own) and, for running rows, the current step */
export async function toRunRows(db: Db, projectId: string, rows: RunSpan[], o: RowOptions): Promise<RunRow[]> {
  if (rows.length === 0) return [];
  const traces = [...new Set(rows.map((r) => r.trace_id))];
  const facts = await traceFacts(db, projectId, traces);
  const kids = childrenOf([...facts.parent].map(([runId, parentRunId]) => ({ runId, parentRunId })));
  const newest = o.current && rows.some((r) => r.status === 'running') ? await newestSpans(db, projectId, traces) : null;
  return rows.map((r) => {
    const n = o.subtree ? foldSubtree(r.span_id, kids, facts.own) : (facts.own.get(r.span_id) ?? ZERO);
    let current: Current = null;
    if (newest && r.status === 'running') {
      for (const id of o.subtree ? subtreeIds(r.span_id, kids) : [r.span_id]) {
        const c = newest.get(id);
        if (c && (!current || c.startedAt > current.startedAt)) current = c;
      }
    }
    return toRunRow(r, facts.parent.get(r.span_id) ?? null, n, current);
  });
}

export function toRunRow(r: RunSpan, parentRunId: string | null, n: RunNumbers, current: Current): RunRow {
  return {
    runId: r.span_id, traceId: r.trace_id, parentSpanId: r.parent_span_id, name: r.name, parentRunId,
    status: r.status, errorCode: r.error_code, agentId: r.agent_id, agentVersion: r.agent_version, sessionId: r.session_id,
    startedAt: r.started_at.toISOString(), endedAt: iso(r.ended_at), receivedAt: r.received_at.toISOString(),
    durationMs: r.ended_at ? Math.max(0, r.ended_at.getTime() - r.started_at.getTime()) : null,
    hops: r.hops, source: r.source, serviceName: r.service_name,
    serveKey: r.serve_key_id === null ? null : { id: r.serve_key_id, label: r.serve_key_label ?? r.serve_key_id },
    modelCalls: n.modelCalls, toolCalls: n.toolCalls, tokens: n.tokens, costUsd: n.costUsd, unpricedCalls: n.unpricedCalls, unpricedModel: n.unpricedModel,
    current,
  };
}

export interface RunsQuery { status?: string[] | undefined; agent?: string | undefined; agentVersion?: string | undefined; q?: string | undefined; cursor?: string | undefined; limit: number; includeEval?: boolean | undefined; serveKey?: string | undefined }

// `agentVersion` and (stage 8.2, W20a) `includeEval` enter the hash only when set (an undefined key is left out), so a
// cursor made by a released client without them keeps its hash
// steward serve S4: `serveKey` likewise
export const runsFilterHash = (q: Pick<RunsQuery, 'status' | 'agent' | 'agentVersion' | 'q' | 'includeEval' | 'serveKey'>): string =>
  filterHash({ status: q.status ? [...new Set(q.status)].sort() : null, agent: q.agent ?? null, q: q.q ?? null, agentVersion: q.agentVersion, includeEval: q.includeEval ? true : undefined, serveKey: q.serveKey });

/** D24/W17: how many runs matching `filters` (a WHERE over `s` using the first `values.length` parameters, eval filter
 *  excluded) are eval runs started in [from, to]; capped at 1,000 so the count never grows with eval volume (p17:
 *  16–18 ms within a page's range). `from`/`to` null = unbounded. */
export async function hiddenEvalCount(db: Db, filters: string, values: unknown[], from: Date | null, to: Date | null): Promise<{ count: number; capped: boolean }> {
  const n = values.length;
  const r = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM (SELECT 1 FROM spans s WHERE ${filters} AND ${isEval('s')}
        AND ($${n + 1}::timestamptz IS NULL OR s.started_at >= $${n + 1}::timestamptz) AND ($${n + 2}::timestamptz IS NULL OR s.started_at <= $${n + 2}::timestamptz)
      LIMIT ${HIDDEN_EVAL_CAP + 1}) x`, [...values, from, to]);
  const c = num(r.rows[0]!.n);
  return { count: Math.min(c, HIDDEN_EVAL_CAP), capped: c > HIDDEN_EVAL_CAP };
}

export async function listRuns(db: Db, projectId: string, q: RunsQuery, now: Date): Promise<RunsResponse> {
  const f = runsFilterHash(q);
  const cur: Cursor | null = q.cursor !== undefined ? decodeCursor(q.cursor, 'runs', f) : null;
  const p = new Params();
  const pid = p.add(projectId);
  const nowP = p.add(now);
  // the request's filters (no cursor, no eval filter): also the scope of the hidden-eval count
  let filters = `s.project_id = ${pid} AND s.kind = 'run' AND ${topLevel('s')} AND ${notRunning('s', nowP)}`;
  if (q.status && q.status.length) {
    const st = p.add([...new Set(q.status)]);
    filters += ` AND (s.status = ANY(${st}::text[]) OR ('abandoned' = ANY(${st}::text[]) AND s.status = 'open' AND s.received_at < ${nowP}::timestamptz - interval '24 hours'))`;
  }
  if (q.agent !== undefined) filters += ` AND s.agent_id = ${p.add(q.agent)}`;
  // D16: inside the same spans_runs walk as the agent filter (p6: worst case 3.1 ms at 365,000 runs)
  if (q.agentVersion !== undefined) filters += ` AND s.agent_version = ${p.add(q.agentVersion)}`;
  // steward serve S4 (§11 row 2): one serve key's runs; `kind = 'run'` and `=` imply the partial index spans_serve_key
  if (q.serveKey !== undefined) filters += ` AND s.serve_key_id = ${p.add(q.serveKey)}`;
  if (q.q !== undefined) {
    const qq = p.add(q.q);
    filters += ` AND (strpos(lower(s.span_id), lower(${qq})) > 0 OR strpos(lower(coalesce(s.session_id, '')), lower(${qq})) > 0 OR strpos(lower(coalesce(s.agent_id, '')), lower(${qq})) > 0)`;
  }
  const filterValues = p.values.length;
  let where = filters;
  if (cur) {
    const t = fromMicros(p.add(cur.t));
    const id = p.add(cur.id);
    // P6: the redundant bound puts the cursor into the index range (L1)
    where += cur.d === 'older'
      ? ` AND s.started_at <= ${t} AND (s.started_at < ${t} OR (s.started_at = ${t} AND s.span_id > ${id}))`
      : ` AND s.started_at >= ${t} AND (s.started_at > ${t} OR (s.started_at = ${t} AND s.span_id < ${id}))`;
  }
  // D24 (W17): eval sessions hidden by default — with `kind = 'run'` the predicate text of `spans_runs_prod`, so the
  // default list stays an index walk however many eval runs a project holds
  if (!q.includeEval) where += ` AND ${notEval('s')}`;
  const newer = cur?.d === 'newer';
  const order = newer ? 'ORDER BY s.started_at ASC, s.span_id DESC' : 'ORDER BY s.started_at DESC, s.span_id ASC';
  const page = await db.query<RunSpan>(`SELECT ${runCols(nowP)} FROM spans s WHERE ${where} ${order} LIMIT ${p.add(q.limit + 1)}`, p.values);
  const more = page.rows.length > q.limit;
  let rows = page.rows.slice(0, q.limit);
  if (newer) rows = rows.reverse();

  const cursorOf = (r: RunSpan, d: 'older' | 'newer'): string => encodeCursor({ k: 'runs', d, t: r.t_us, id: r.span_id, f });
  let next: string | null = null;
  let prev: string | null = null;
  if (rows.length > 0) {
    if (newer) { next = cursorOf(rows[rows.length - 1]!, 'older'); prev = more ? cursorOf(rows[0]!, 'newer') : null; }
    else { next = more ? cursorOf(rows[rows.length - 1]!, 'older') : null; prev = cur ? cursorOf(rows[0]!, 'newer') : null; }
  }

  let running: RunSpan[] | null = null;
  let runningTotal: number | null = null;
  if (!cur) {
    // not narrowed by the filters, as the sketch draws it (variant-a.js:62); eval runs hidden unless asked for (D24).
    // steward serve S5 (contract §22.2, sketch serve.js B.running): the caller filter is the exception, it narrows
    // running and finished rows alike
    const r = await db.query<RunSpan & { total: string }>(
      `SELECT ${runCols('$2')}, count(*) OVER () AS total FROM spans s
        WHERE s.project_id = $1 AND s.kind = 'run' AND ${topLevel('s')} AND s.status = 'open' AND s.received_at >= $2::timestamptz - interval '24 hours'
          ${q.includeEval ? '' : `AND ${notEval('s')}`}${q.serveKey !== undefined ? ' AND s.serve_key_id = $3' : ''}
        ORDER BY s.started_at DESC, s.span_id ASC LIMIT ${RUNNING_MAX}`, q.serveKey !== undefined ? [projectId, now, q.serveKey] : [projectId, now]);
    running = r.rows;
    runningTotal = r.rows.length ? num(r.rows[0]!.total) : 0;
  }
  const all = await toRunRows(db, projectId, [...rows, ...(running ?? [])], { subtree: true, current: true });
  // W17: counted over the page's time range — its oldest row to its newest (page 1: to now); an empty page counts
  // every eval run (a project with only eval runs: the empty state points at the toggle). Owner ruling G5 (8.3): in
  // both states, so the toggle reads "312 eval runs hidden" or "including 312 eval runs"
  const from = rows.length ? rows[rows.length - 1]!.started_at : null;
  const to = rows.length && (cur || newer) ? rows[0]!.started_at : null;
  const evalRuns = { ...(await hiddenEvalCount(db, filters, p.values.slice(0, filterValues), from, to)), included: !!q.includeEval };
  return { runs: all.slice(0, rows.length), running: running ? all.slice(rows.length) : null, runningTotal, next, prev, evalRuns };
}

export async function listAgents(db: Db, projectId: string): Promise<string[]> {
  const r = await db.query<{ agent_id: string }>(`SELECT DISTINCT agent_id FROM spans WHERE project_id = $1 AND kind = 'run' AND agent_id IS NOT NULL ORDER BY 1 LIMIT 200`, [projectId]);
  return r.rows.map((x) => x.agent_id);
}
