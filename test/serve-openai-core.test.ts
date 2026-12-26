/** steward serve S3 chunk A (plan §6.3, §13d): the OpenAI Responses adapter's core — error bodies, request parsing,
 *  the Response object and usage mapping — and `GET /v1/models` on a real server. The official client drives the
 *  adapter in chunk B (`test/serve-openai.test.ts`). */

import { describe, expect, it, afterEach } from 'vitest';
import { closeServeApps, serveApp } from './helpers/serve-app.ts';
import { OPENAI_ERRORS, openaiError, type OpenAIErrorCode } from '../src/serve/openai/errors.ts';
import { parseResponsesRequest, REFUSED_PARAMS } from '../src/serve/openai/responses.ts';
import { responseObject, responseUsage } from '../src/serve/openai/response-object.ts';
import type { ServeDefinition } from '../src/serve/define.ts';
import type { RunRow } from '../src/serve/store.ts';

afterEach(closeServeApps);

const def = (extra: Record<string, unknown> = {}): Pick<ServeDefinition, 'agents'> => ({
  agents: {
    support: { systemPrompt: 'p', model: 'm', description: 'Order help' },
    open: { systemPrompt: 'p', model: 'm', callerParams: ['instructions', 'temperature', 'top_p', 'max_output_tokens'], ...extra },
  },
});

describe('OpenAI error bodies', () => {
  it('every code has a status, an OpenAI type and a fixed message; param only where given', () => {
    for (const [code, e] of Object.entries(OPENAI_ERRORS)) {
      expect(e.status, code).toBeGreaterThanOrEqual(400);
      expect(['invalid_request_error', 'authentication_error', 'permission_error', 'not_found_error', 'rate_limit_error', 'server_error'], code).toContain(e.type);
      expect(e.message.length, code).toBeGreaterThan(10);
    }
    expect(openaiError('model_not_found', 'model')).toEqual({ status: 404, body: { error: { message: OPENAI_ERRORS.model_not_found.message, type: 'invalid_request_error', param: 'model', code: 'model_not_found' } } });
    expect(openaiError('rate_limit_exceeded').body.error.param).toBeNull();
  });

  it('maps the native problem codes (§13d) to OpenAI codes', async () => {
    const { fromProblem } = await import('../src/serve/openai/errors.ts');
    const map: Record<string, OpenAIErrorCode> = {
      UNAUTHENTICATED: 'invalid_api_key', RATE_LIMITED: 'rate_limit_exceeded', SERVE_BUSY: 'server_busy', BUDGET_EXCEEDED: 'budget_exceeded',
      VALIDATION: 'invalid_request', IDEMPOTENCY_MISMATCH: 'idempotency_mismatch', RUN_ACTIVE: 'conversation_locked', NOT_FOUND: 'not_found',
      AGENT_UNAVAILABLE: 'model_unavailable', SERVE_DRAINING: 'server_shutting_down', INTERNAL: 'server_error',
    };
    for (const [p, c] of Object.entries(map)) expect(fromProblem(p), p).toBe(c);
    expect(fromProblem('SOMETHING_NEW')).toBe('server_error');
  });
});

describe('parseResponsesRequest', () => {
  const ok = (b: unknown, d = def()) => { const r = parseResponsesRequest(b, d); if (!r.ok) throw new Error(JSON.stringify(r)); return r.request; };
  const err = (b: unknown, d = def()) => { const r = parseResponsesRequest(b, d); if (r.ok) throw new Error('accepted'); return [r.code, r.param]; };

  it('model is the agent; an unknown one is model_not_found', () => {
    expect(ok({ model: 'support', input: 'hi' })).toMatchObject({ agent: 'support', input: 'hi', stream: false, background: false, store: true });
    expect(err({ model: 'nope', input: 'hi' })).toEqual(['model_not_found', 'model']);
    expect(err({ model: 7, input: 'hi' })).toEqual(['invalid_request', 'model']);
  });

  it('input: a string, or user/assistant message items (string or input_text parts) — the last user message is the turn, the rest history', () => {
    const r = ok({ model: 'support', input: [
      { role: 'user', content: 'first' }, { role: 'assistant', content: [{ type: 'output_text', text: 'reply' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'second ' }, { type: 'input_text', text: 'part' }] },
    ] });
    expect([r.input, r.history]).toEqual(['second part', [{ role: 'user', content: 'first' }, { role: 'assistant', content: 'reply' }]]);
    expect(err({ model: 'support', input: [{ type: 'function_call_output', call_id: 'c', output: 'x' }] })).toEqual(['unsupported_input', 'input']);
    expect(err({ model: 'support', input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'data:' }] }] })).toEqual(['invalid_image_data', 'input[0].content[0].image_url']);
    expect(err({ model: 'support', input: [{ role: 'system', content: 'x' }] })).toEqual(['unsupported_input', 'input']);
    expect(err({ model: 'support', input: [{ role: 'assistant', content: 'only' }] })).toEqual(['invalid_request', 'input']);
    expect(err({ model: 'support', input: '' })).toEqual(['invalid_request', 'input']);
  });

  it('every refused parameter answers unsupported_parameter with its name, unless the agent opts in', () => {
    const values: Record<string, unknown> = { instructions: 'x', tools: [{ type: 'function', name: 'f' }], tool_choice: 'auto', temperature: 0.2, top_p: 0.5, max_output_tokens: 10, reasoning: { effort: 'low' }, text: { format: { type: 'json_object' } } };
    for (const p of REFUSED_PARAMS) {
      const param = p === 'text.format' ? 'text' : p;
      expect(err({ model: 'support', input: 'hi', [param]: values[param] }), p).toEqual(['unsupported_parameter', p]);
    }
    // the agent's opt-in list: instructions and sampling params pass through; tools never (they would need client-run function calls)
    expect(ok({ model: 'open', input: 'hi', instructions: 'be brief', temperature: 0.2, top_p: 0.5, max_output_tokens: 16 })).toMatchObject({ instructions: 'be brief', params: { temperature: 0.2, top_p: 0.5, max_tokens: 16 } });
    expect(err({ model: 'open', input: 'hi', tools: [] })).toEqual(['unsupported_parameter', 'tools']);
    expect(err({ model: 'open', input: 'hi', temperature: 'hot' })).toEqual(['invalid_request', 'temperature']);
    // text without a format is fine (a plain-text answer is what serve gives)
    expect(ok({ model: 'support', input: 'hi', text: { format: { type: 'text' } } }).agent).toBe('support');
    // review M3: every other key of text is refused, never ignored: verbosity is OpenAI's and can't be honored yet
    expect(err({ model: 'support', input: 'hi', text: { verbosity: 'low' } })).toEqual(['unsupported_parameter', 'text.verbosity']);
    expect(err({ model: 'open', input: 'hi', text: { format: { type: 'text' }, verbosity: 'medium' } })).toEqual(['unsupported_parameter', 'text.verbosity']);
    expect(err({ model: 'support', input: 'hi', text: { foo: 1 } })).toEqual(['unknown_parameter', 'text.foo']);
    expect(err({ model: 'support', input: 'hi', text: { format: { type: 'text', extra: 1 } } })).toEqual(['unknown_parameter', 'text.format.extra']);
    expect(ok({ model: 'support', input: 'hi', text: {} }).agent).toBe('support');
  });

  it('accepted and ignored: user, parallel_tool_calls, truncation disabled; metadata kept; store:false + background refused', () => {
    expect(ok({ model: 'support', input: 'hi', user: 'u1', parallel_tool_calls: true, truncation: 'disabled', metadata: { a: 'b' } })).toMatchObject({ metadata: { a: 'b' } });
    expect(err({ model: 'support', input: 'hi', truncation: 'auto' })).toEqual(['unsupported_parameter', 'truncation']);
    expect(err({ model: 'support', input: 'hi', store: false, background: true })).toEqual(['unsupported_parameter', 'store']);
    expect(err({ model: 'support', input: 'hi', metadata: { a: 1 } })).toEqual(['invalid_request', 'metadata']);
    // an unknown field is OpenAI's unknown_parameter ("Unknown parameter: 'x'."); unsupported_parameter stays for known
    // parameters serve refuses (tools, reasoning, …)
    expect(err({ model: 'support', input: 'hi', frobnicate: 1 })).toEqual(['unknown_parameter', 'frobnicate']);
    expect(openaiError('unknown_parameter', 'frobnicate').body.error).toEqual({ message: "Unknown parameter: 'frobnicate'.", type: 'invalid_request_error', param: 'frobnicate', code: 'unknown_parameter' });
    // a name that is not a plain identifier is never put in the message (the param field still carries it)
    expect(openaiError('unknown_parameter', "x'; <b>").body.error.message).toBe('Unknown parameter.');
    expect(ok({ model: 'support', input: 'hi', previous_response_id: 'run_x' })).toMatchObject({ previousResponseId: 'run_x' });
  });

  it('include: accepted only when empty (serve honors no include value yet); a known value is refused by name, an unknown one by index only', () => {
    expect(ok({ model: 'support', input: 'hi', include: [] }).agent).toBe('support');
    expect(ok({ model: 'support', input: 'hi', include: null }).agent).toBe('support');
    const known = parseResponsesRequest({ model: 'support', input: 'hi', include: ['reasoning.encrypted_content'] }, def());
    expect(known).toEqual({ ok: false, code: 'unsupported_parameter', param: 'include[0]', value: 'reasoning.encrypted_content' });
    expect(openaiError('unsupported_parameter', 'include[0]', 'reasoning.encrypted_content').body.error.message).toBe('This include value is not supported by this server: reasoning.encrypted_content');
    // a value outside OpenAI's list is never echoed (fixed text only)
    const odd = parseResponsesRequest({ model: 'support', input: 'hi', include: ['message.output_text.logprobs', '<x>'] }, def());
    expect(odd).toEqual({ ok: false, code: 'unsupported_parameter', param: 'include[0]', value: 'message.output_text.logprobs' });
    const weird = parseResponsesRequest({ model: 'support', input: 'hi', include: ['<x>'] }, def());
    expect(weird).toEqual({ ok: false, code: 'unsupported_parameter', param: 'include[0]' });
    expect(openaiError('unsupported_parameter', 'include[0]', '<x>').body.error.message).toBe(OPENAI_ERRORS.unsupported_parameter.message);
    expect(err({ model: 'support', input: 'hi', include: 'reasoning.encrypted_content' })).toEqual(['invalid_request', 'include']);
  });

  it('service_tier: auto or default only (the Response says default)', () => {
    for (const v of ['auto', 'default', null]) expect(ok({ model: 'support', input: 'hi', service_tier: v }).agent).toBe('support');
    for (const v of ['flex', 'priority', 'scale', 5]) expect(err({ model: 'support', input: 'hi', service_tier: v }), String(v)).toEqual(['unsupported_parameter', 'service_tier']);
    expect(ok({ model: 'support', input: 'hi', conversation: { id: 'sess_y' } })).toMatchObject({ conversation: 'sess_y' });
    expect(ok({ model: 'support', input: 'hi', conversation: 'sess_z' })).toMatchObject({ conversation: 'sess_z' });
    expect(err({ model: 'support', input: 'hi', previous_response_id: 'run_x', conversation: 'sess_y' })).toEqual(['invalid_request', 'conversation']);
  });
});

describe('callerParams in the entry', () => {
  it('takes the four opt-in names once each; tools and unknown names refuse startup', async () => {
    const { checkServeDefinition } = await import('../src/serve/entry.ts');
    const { MockProvider } = await import('../src/provider/index.ts');
    const entry = (callerParams: unknown) => ({ provider: new MockProvider([]), agents: { a: { systemPrompt: 'p', model: 'mock-model', callerParams } } });
    expect(checkServeDefinition(entry(['instructions', 'temperature', 'top_p', 'max_output_tokens']), 'e.ts').agents['a']).toBeDefined();
    for (const bad of [['tools'], ['temperature', 'temperature'], ['seed'], 'temperature']) {
      expect(() => checkServeDefinition(entry(bad), 'e.ts'), JSON.stringify(bad)).toThrow(/SERVE_ENTRY_INVALID|agents\.a\.callerParams/);
    }
  });
});

describe('the Response object', () => {
  const row: RunRow = {
    id: 'run_00000000000000000000000001', sessionId: 'sess_00000000000000000000000001', agent: 'support', agentVersion: null, caller: 'static', status: 'succeeded', mode: 'wait', stored: true,
    inputBytes: 2, answer: 'hello', redactions: 0, errorCode: null, stopReason: 'answered', usage: { input: 100, cacheRead: 30, cacheWrite: 5, output: 7 }, costUsd: 0.01, priced: true, hops: 1,
    metadata: { a: 'b' }, inputMessageId: null, previousResponseId: null, resumableStream: false, applied: null, createdAt: Date.UTC(2026, 0, 1), startedAt: Date.UTC(2026, 0, 1), endedAt: Date.UTC(2026, 0, 1, 0, 0, 1),
  };

  it('usage: input_tokens = uncached + cache read + cache write; cached_tokens = cache read; cache_write_tokens (required by OpenAI\'s types) = cache write', () => {
    expect(responseUsage(row.usage)).toEqual({ input_tokens: 135, input_tokens_details: { cached_tokens: 30, cache_write_tokens: row.usage!.cacheWrite }, output_tokens: 7, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 142 });
    expect(responseUsage(null)).toBeNull();
  });

  it('a finished run is a completed Response with one assistant message', () => {
    const r = responseObject(row, { answer: 'hello', previousResponseId: null });
    expect(r).toMatchObject({
      id: row.id, object: 'response', created_at: 1767225600, status: 'completed', model: 'support', previous_response_id: null,
      output: [{ type: 'message', id: `msg_${row.id.slice(4)}`, status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: 'hello', annotations: [] }] }],
      error: null, incomplete_details: null, metadata: { a: 'b' }, conversation: { id: row.sessionId }, service_tier: 'default',
    });
  });

  it('failed, cancelled, running and a hold cut map to OpenAI statuses; error messages are fixed text', () => {
    const failed = responseObject({ ...row, status: 'failed', errorCode: 'PROVIDER_UNAVAILABLE', answer: null }, { answer: null, previousResponseId: null });
    expect(failed).toMatchObject({ status: 'failed', output: [], error: { code: 'server_error', message: 'The response failed on the server.' } });
    expect(JSON.stringify(failed)).not.toContain('PROVIDER');
    expect(responseObject({ ...row, status: 'cancelled', answer: null }, { answer: null, previousResponseId: null }).status).toBe('cancelled');
    expect(responseObject({ ...row, status: 'running', answer: null, endedAt: null, usage: null }, { answer: null, previousResponseId: null })).toMatchObject({ status: 'in_progress', usage: null, output: [] });
    expect(responseObject({ ...row, status: 'queued', answer: null }, { answer: null, previousResponseId: null }).status).toBe('queued');
    const cut = responseObject({ ...row, status: 'failed', errorCode: 'SERVE_HOLD_MAX', stopReason: 'hold-max', stored: false, sessionId: null, metadata: null }, { answer: 'partial', previousResponseId: null });
    expect(cut).toMatchObject({ status: 'incomplete', incomplete_details: { reason: null }, steward: { stopReason: 'max_hold' }, output: [{ content: [{ text: 'partial' }] }], conversation: null });
    expect(JSON.stringify(cut)).not.toContain('"reason":"max_hold"');
  });
});

describe('GET /v1/models', () => {
  it('lists the agents as models owned by steward, behind auth', async () => {
    const app = await serveApp([], { openaiRoutes: true, agents: { writer: { systemPrompt: 'w', model: 'scripted-model' } } });
    const r = await app.call('GET', '/v1/models');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ object: 'list', data: [
      { id: 'support', object: 'model', created: 0, owned_by: 'steward' },
      { id: 'writer', object: 'model', created: 0, owned_by: 'steward' },
    ] });
    const anon = await fetch(`${app.base}/v1/models`);
    expect(anon.status).toBe(401);
  });
});
