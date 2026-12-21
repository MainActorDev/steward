/** Content test helpers (stage 4.2): hand-made events and content items (schema v1), a poster for the body's `content`
 *  array, and the project switch. Ids are 16/32 lower-case hex; `id(n)` makes a stable one from a number. */

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';

export const id16 = (n: number | string): string => (typeof n === 'number' ? n.toString(16) : Buffer.from(n).toString('hex')).padStart(16, '0').slice(-16);
export const TRACE = 'a'.repeat(32);
export const T0 = Date.parse('2027-06-01T12:00:00Z');

export interface Env { projectId: string; traceId?: string; ts?: number; sessionId?: string }

const base = (e: Env, spanId: string, runId: string, parentSpanId?: string) => ({
  v: 1, ts: e.ts ?? Date.now(), projectId: e.projectId, traceId: e.traceId ?? TRACE, spanId, runId,
  ...(parentSpanId ? { parentSpanId } : {}), ...(e.sessionId ? { sessionId: e.sessionId } : {}),
});

export const runStart = (e: Env, runId: string, parentSpanId?: string) => ({ ...base(e, runId, runId, parentSpanId), type: 'run.start', name: 'agent.run' });
export const runEnd = (e: Env, runId: string, parentSpanId?: string) => ({ ...base(e, runId, runId, parentSpanId), type: 'run.end', name: 'agent.run', ms: 5, status: 'ok', hops: 1 });
export const toolStart = (e: Env, spanId: string, runId: string) => ({ ...base(e, spanId, runId, runId), type: 'tool.start', name: 'tool', hop: 0, tool: 'spawn', argBytes: 2 });
export const modelEnd = (e: Env, spanId: string, runId: string) => ({
  ...base(e, spanId, runId, runId), type: 'model.end', name: 'model', ms: 5, status: 'ok', hop: 0, requestedModel: 'm',
  usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 }, cost: { usd: 0.001, priced: true },
});

export interface ItemOver { kind?: string; seq?: number; role?: string | undefined; text?: string; toolCalls?: { id: string; name: string; arguments: string }[]; [k: string]: unknown }

export const item = (e: Env, spanId: string, runId: string, o: ItemOver = {}) => {
  const text = o.text ?? 'hello';
  return {
    ...base(e, spanId, runId), type: 'content', kind: 'model.output', seq: 0, role: 'assistant', text,
    bytes: Buffer.byteLength(text), truncated: false, redactions: 0, sanitized: 0, ...o,
  };
};

export function post(app: FastifyInstance, key: string, events: unknown[], content?: unknown[], extra: Record<string, unknown> = {}): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    payload: JSON.stringify({ events, ...(content !== undefined ? { content } : {}), ...extra }),
  });
}

export async function setContent(pool: Pool, projectId: string, on: boolean, rules: { name: string; pattern: string; flags: string }[] = []): Promise<void> {
  await pool.query(`UPDATE projects SET content_enabled = $2, redaction_rules = $3::jsonb WHERE id = $1`, [projectId, on, JSON.stringify(rules)]);
}

/** every column of `content` incl. received_at, hashed: equal = byte-identical */
export async function contentHash(pool: Pool): Promise<string> {
  return (await pool.query<{ h: string | null }>(`SELECT md5(string_agg(x, '|' ORDER BY x COLLATE "C")) AS h FROM (
    SELECT concat_ws(',', project_id, span_id, kind, seq, trace_id, run_id, session_id, role, text, tool_calls::text, tool_call_id, error, bytes, stored_bytes,
      truncated, redactions_sdk, redactions_console, prefix::text, ts, received_at) AS x FROM content) t`)).rows[0]!.h ?? 'empty';
}

export async function contentRows(pool: Pool, projectId?: string): Promise<{ span_id: string; run_id: string; kind: string; seq: number; text: string; tool_calls: unknown; truncated: boolean; redactions_console: number }[]> {
  return (await pool.query(`SELECT span_id, run_id, kind, seq, text, tool_calls, truncated, redactions_console FROM content ${projectId ? 'WHERE project_id = $1' : ''} ORDER BY span_id, kind, seq`, projectId ? [projectId] : [])).rows;
}
