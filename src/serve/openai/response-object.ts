/** steward serve — a run as an OpenAI Response object (plan §6.3, §6.2a adapter row).
 *
 *  Status: `queued`, `running`/`waiting_approval` → `in_progress`, `succeeded` → `completed`, `cancelled`, a hold cut
 *  (`SERVE_HOLD_MAX`) or a restart cut (`interrupted`) → `incomplete` with `incomplete_details: { reason: null }` and the
 *  vendor field `steward: { stopReason }` (OpenAI's `reason` enum has no value for either; the Python client's strict
 *  validation refuses one it doesn't know), any other end → `failed` with a fixed-text error. Server-run tool calls are
 *  never output items: the client would try to run them. */

import type { AppliedRequest, RunRow, RunUsage } from '../store.ts';

export interface ResponseUsage {
  input_tokens: number;
  /** both required by OpenAI's types (the Python client's model_validate refuses a usage without cache_write_tokens) */
  input_tokens_details: { cached_tokens: number; cache_write_tokens: number };
  output_tokens: number;
  output_tokens_details: { reasoning_tokens: number };
  total_tokens: number;
}

/** `input_tokens` counts everything sent (uncached + cache read + cache write); `cached_tokens` is the cache read,
 *  `cache_write_tokens` the cache write */
export function responseUsage(u: RunUsage | null): ResponseUsage | null {
  if (u === null) return null;
  const input = u.input + u.cacheRead + u.cacheWrite;
  return { input_tokens: input, input_tokens_details: { cached_tokens: u.cacheRead, cache_write_tokens: u.cacheWrite }, output_tokens: u.output, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: input + u.output };
}

export type ResponseStatus = 'queued' | 'in_progress' | 'completed' | 'failed' | 'cancelled' | 'incomplete';

/** the steward stop reasons an `incomplete` Response names in `steward.stopReason` */
const INCOMPLETE: Readonly<Record<string, string>> = Object.freeze({ SERVE_HOLD_MAX: 'max_hold', SERVE_RESTARTED: 'restarted' });

const FAILED_MESSAGE = 'The response failed on the server.';

export function responseStatus(row: RunRow): ResponseStatus {
  switch (row.status) {
    case 'queued': return 'queued';
    case 'running': case 'waiting_approval': return 'in_progress';
    case 'succeeded': return 'completed';
    case 'cancelled': return 'cancelled';
    case 'interrupted': return 'incomplete';
    default: return row.errorCode !== null && Object.hasOwn(INCOMPLETE, row.errorCode) ? 'incomplete' : 'failed';
  }
}

export interface ResponseObjectOptions {
  /** the answer text (an unstored run's lives in memory only); null when there is none yet */
  answer: string | null;
  previousResponseId: string | null;
  /** echoed for an unstored run, whose metadata is never stored */
  metadata?: Record<string, string>;
  /** review L1: an unstored run's applied params and instructions (held in memory only) */
  applied?: AppliedRequest | null;
}

/** the id of a run's one message output item (the same in the stream's events and in the Response) */
export function messageItemId(runId: string): string {
  return `msg_${runId.slice(runId.indexOf('_') + 1)}`;
}

export function responseObject(row: RunRow, o: ResponseObjectOptions): Record<string, unknown> {
  const status = responseStatus(row);
  // a stored run reads its stored answer (redacted whole, as every other copy: review H2); an unstored one, or a stored
  // one still going, the answer in memory
  const text = row.stored ? (row.answer ?? o.answer) : (o.answer ?? row.answer);
  const done = status !== 'queued' && status !== 'in_progress';
  const output = text !== null && text !== '' && status !== 'failed'
    ? [{ type: 'message', id: messageItemId(row.id), status: status === 'completed' ? 'completed' : 'incomplete', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }]
    : [];
  const stopCode = row.status === 'interrupted' ? 'SERVE_RESTARTED' : row.errorCode;
  // review L1: the values that reached the model (the caller's opted-in ones over the agent's own); the caller's
  // instructions only, never the agent's prompt
  const applied = row.applied ?? o.applied ?? null;
  const num = (k: string): number | null => (typeof applied?.params[k] === 'number' ? applied.params[k] as number : null);
  return {
    id: row.id,
    object: 'response',
    created_at: Math.floor(row.createdAt / 1_000),
    status,
    model: row.agent,
    output,
    previous_response_id: o.previousResponseId,
    conversation: row.stored && row.sessionId !== null ? { id: row.sessionId } : null,
    usage: done ? responseUsage(row.usage) : null,
    error: status === 'failed' ? { code: 'server_error', message: FAILED_MESSAGE } : null,
    incomplete_details: status === 'incomplete' ? { reason: null } : null,
    ...(status === 'incomplete' && stopCode !== null && Object.hasOwn(INCOMPLETE, stopCode) ? { steward: { stopReason: INCOMPLETE[stopCode] } } : {}),
    metadata: o.metadata ?? row.metadata ?? {},
    instructions: applied?.instructions ?? null,
    max_output_tokens: num('max_tokens'),
    parallel_tool_calls: false,
    temperature: num('temperature'),
    tool_choice: 'auto',
    tools: [],
    top_p: num('top_p'),
    text: { format: { type: 'text' } },
    truncation: 'disabled',
    // `auto` and `default` are the only tiers accepted; serve has one
    service_tier: 'default',
    background: row.mode === 'background',
    store: row.stored,
  };
}
