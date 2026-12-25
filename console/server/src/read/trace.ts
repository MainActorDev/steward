/** One run's trace (phase-3 plan §9.5, M2): scoped to the run's SUBTREE, not to the first N spans of its trace id (an app
 *  that reuses a trace id, or a workflow resumed many times, puts hundreds of runs into one trace). Steps: the run span
 *  by primary key; the run spans of its trace with each one's parent run; the subtree ids in TypeScript; the spans of
 *  those runs (first 5,000 by start, `truncated` beyond); usage of the model spans by primary key. The header numbers
 *  come from the same per-run queries as the runs list, so list and trace agree. */

import type { Pool, PoolClient } from 'pg';
import { HttpProblem } from '../http/problem.ts';
import { addUsage, runCols, toRunRow, type RunSpan } from './runs.ts';
import type { SpanRow, TraceResponse } from './schemas.ts';
import { iso, money, num } from './sql.ts';
import { childrenOf, foldSubtree, subtreeIds, ZERO, type RunNumbers } from './subtree.ts';

type Db = Pool | PoolClient;

export const TRACE_MAX_SPANS = 5_000;

/** the subtree's numbers per run: calls by kind and (9.4, §21.11 gap 6) every span, read through `spans_trace`
 *  (read-trace.test.ts EXPLAIN); `$3` = the subtree's run ids */
export const SUBTREE_COUNTS_SQL = `SELECT run_id, count(*) FILTER (WHERE kind = 'model') AS model_calls, count(*) FILTER (WHERE kind = 'tool') AS tool_calls, count(*) AS spans
       FROM spans WHERE project_id = $1 AND trace_id = $2 AND run_id = ANY($3::text[]) GROUP BY run_id`;

const nat = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** 9.4 (§21.11 gap 7): the OTLP mapper's per-span loss counts (`attrs.otlp`), typed, for an OTLP span that has them */
function otlpLoss(attrs: Record<string, unknown> | null): { otlp?: NonNullable<SpanRow['otlp']> } {
  const o = attrs?.['otlp'];
  if (attrs?.['source'] !== 'otlp' || typeof o !== 'object' || o === null) return {};
  const r = o as Record<string, unknown>;
  return { otlp: { droppedAttributes: nat(r['droppedAttributes']), truncatedValues: nat(r['truncatedValues']), nestedTooDeep: nat(r['nestedTooDeep']) } };
}

const derive = (status: string, receivedAt: Date, now: Date): string =>
  status !== 'open' ? status : now.getTime() - receivedAt.getTime() <= 24 * 3_600_000 ? 'running' : 'abandoned';

export async function readTrace(db: Db, projectId: string, runId: string, now: Date): Promise<TraceResponse> {
  const head = await db.query<RunSpan>(`SELECT ${runCols('$3')} FROM spans s WHERE s.project_id = $1 AND s.span_id = $2 AND s.kind = 'run'`, [projectId, runId, now]);
  const run = head.rows[0];
  if (!run) throw new HttpProblem(404, 'NOT_FOUND', 'no such run in this project (never received, or older than the project\'s span retention)');

  const links = await db.query<{ span_id: string; parent_run_id: string | null; status: string; received_at: Date }>(
    `SELECT r.span_id, CASE WHEN p.kind IN ('run', 'tool') THEN p.run_id END AS parent_run_id, r.status, r.received_at
       FROM spans r LEFT JOIN spans p ON p.project_id = r.project_id AND p.span_id = r.parent_span_id
      WHERE r.project_id = $1 AND r.trace_id = $2 AND r.kind = 'run'`, [projectId, run.trace_id]);
  const parent = new Map(links.rows.map((l) => [l.span_id, l.parent_run_id]));
  const kids = childrenOf(links.rows.map((l) => ({ runId: l.span_id, parentRunId: l.parent_run_id })));
  const ids = subtreeIds(runId, kids);
  const runDerived = new Map(links.rows.map((l) => [l.span_id, derive(l.status, l.received_at, now)]));

  const spans = await db.query<{
    span_id: string; parent_span_id: string | null; run_id: string; kind: string; name: string; status: string; error_code: string | null;
    started_at: Date; ended_at: Date | null; received_at: Date; agent_id: string | null; agent_version: string | null; session_id: string | null; attrs: Record<string, unknown>;
  }>(`SELECT span_id, parent_span_id, run_id, kind, name, status, error_code, started_at, ended_at, received_at, agent_id, agent_version, session_id, attrs
        FROM spans WHERE project_id = $1 AND trace_id = $2 AND run_id = ANY($3::text[]) ORDER BY started_at, span_id LIMIT ${TRACE_MAX_SPANS + 1}`,
  [projectId, run.trace_id, ids]);
  const truncated = spans.rows.length > TRACE_MAX_SPANS;
  const rows = spans.rows.slice(0, TRACE_MAX_SPANS);

  const modelIds = rows.filter((s) => s.kind === 'model').map((s) => s.span_id);
  const usage = new Map<string, SpanRow['usage']>();
  if (modelIds.length) {
    const u = await db.query(`SELECT span_id, provider, model_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced
      FROM usage WHERE project_id = $1 AND span_id = ANY($2::text[])`, [projectId, modelIds]);
    for (const x of u.rows) {
      usage.set(x.span_id, { provider: x.provider, modelId: x.model_id, model: x.model, inputTokens: num(x.input_tokens), cacheReadTokens: num(x.cache_read_tokens),
        cacheWriteTokens: num(x.cache_write_tokens), outputTokens: num(x.output_tokens), costUsd: money(x.cost_usd), priced: x.priced });
    }
  }

  // stage 6.2 (§6.4, W4): the approvals of this page's tool spans, ONE query by the (project_id, span_id) unique index
  const toolIds = rows.filter((s) => s.kind === 'tool').map((s) => s.span_id);
  const approvals = new Map<string, NonNullable<SpanRow['approval']>>();
  if (toolIds.length) {
    // 6.3: + who decided and the expiry (the run page's "Approved by X" / "m:ss left" notes); never args or the reason
    const a = await db.query<{ span_id: string; id: string; state: NonNullable<SpanRow['approval']>['state']; outcome: 'too_late' | null; decider_label: string | null; expires_at: Date; decided_app_gone: boolean }>(
      `SELECT span_id, id, CASE WHEN state = 'pending' AND expires_at <= now() THEN 'expired' ELSE state END AS state, outcome, decider_label, expires_at, decided_app_gone
         FROM approvals WHERE project_id = $1 AND span_id = ANY($2::text[])`, [projectId, toolIds]);
    for (const x of a.rows) approvals.set(x.span_id, { id: x.id, state: x.state, outcome: x.outcome, decidedBy: x.decider_label, expiresAt: x.expires_at.toISOString(), decidedAppGone: x.decided_app_gone });
  }

  // header numbers over the whole subtree (not the possibly truncated span list): the runs list's queries (P4)
  const own = new Map<string, RunNumbers>();
  // 9.4 (§21.11 gap 6): the same statement counts every span of the subtree (S4's "This trace has {n} spans")
  const counts = await db.query<{ run_id: string; model_calls: string; tool_calls: string; spans: string }>(SUBTREE_COUNTS_SQL, [projectId, run.trace_id, ids]);
  for (const c of counts.rows) own.set(c.run_id, { ...ZERO, modelCalls: num(c.model_calls), toolCalls: num(c.tool_calls) });
  const spanTotal = counts.rows.reduce((a, c) => a + num(c.spans), 0);
  await addUsage(db, projectId, own);
  const numbers = foldSubtree(runId, kids, own);

  let current: TraceResponse['run']['current'] = null;
  if (run.status === 'running' && rows.length) {
    const last = rows.reduce((a, b) => (b.started_at >= a.started_at ? b : a));
    const kind = (['model', 'tool', 'run', 'workflow'].includes(last.kind) ? last.kind : 'run') as NonNullable<TraceResponse['run']['current']>['kind'];
    const label = last.kind === 'tool' ? (last.attrs['tool'] as string | undefined) ?? null
      : last.kind === 'model' ? ((last.attrs['served'] as { model?: string } | undefined)?.model ?? (last.attrs['requestedModel'] as string | undefined) ?? null) : null;
    current = { kind, name: last.name, label, startedAt: last.started_at.toISOString() };
  }

  return {
    run: toRunRow(run, parent.get(runId) ?? null, numbers, current),
    spans: rows.map((s) => {
      // an open span takes its run's derived status (P1); a span left open in a run that has ended will never end: abandoned
      let status = s.status;
      if (status === 'open') {
        const rs = runDerived.get(s.run_id) ?? derive('open', s.received_at, now);
        status = rs === 'running' || rs === 'abandoned' ? rs : 'abandoned';
      }
      return {
        spanId: s.span_id, parentSpanId: s.parent_span_id, runId: s.run_id, kind: s.kind, name: s.name, status, errorCode: s.error_code,
        startedAt: s.started_at.toISOString(), endedAt: iso(s.ended_at), receivedAt: s.received_at.toISOString(),
        agentId: s.agent_id, agentVersion: s.agent_version, sessionId: s.session_id, attrs: s.attrs ?? {}, usage: usage.get(s.span_id) ?? null,
        ...(approvals.has(s.span_id) ? { approval: approvals.get(s.span_id)! } : {}),
        ...otlpLoss(s.attrs),
      };
    }),
    truncated,
    spanTotal,
  };
}
