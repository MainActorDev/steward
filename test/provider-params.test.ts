/** Per-call model params (S2 owner decision: Console agent params are applied, not dead): `opts.params` on
 *  `Provider.complete` (additive), sent by `runLoop` on every model call (`LoopDeps.params`), mapped per adapter into
 *  the real request body. Bodies are read by a local HTTP server — no fetch mocks. */

import { describe, expect, it, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OpenAICompatProvider, AnthropicProvider, MockProvider, ModelRouter, type Provider, type ProviderMessage, type ProviderResponse, type ProviderTool } from '../src/provider/index.ts';
import { checkParams, intersectSpecs, PARAMS_BY_KIND, type ModelParams } from '../src/provider/params.ts';
import { runLoop } from '../src/loop.ts';

const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); }))); });

/** a local model endpoint: records each JSON body, answers in the shape asked for */
async function endpoint(kind: 'openai' | 'anthropic'): Promise<{ url: string; bodies: Array<Record<string, unknown>> }> {
  const bodies: Array<Record<string, unknown>> = [];
  const s = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString(); });
    req.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      bodies.push(body);
      if (kind === 'anthropic') {
        if (body['stream'] !== true) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' })); return; }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(['{"type":"message_start","message":{"usage":{"input_tokens":3,"output_tokens":0}}}', '{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}', '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}', '{"type":"content_block_stop","index":0}', '{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}'].map((d) => `data: ${d}\n\n`).join(''));
        return;
      }
      if (body['stream'] === true) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    });
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, bodies };
}

const msgs: ProviderMessage[] = [{ role: 'user', content: 'hi' }];
const PARAMS: ModelParams = { temperature: 0.3, top_p: 0.9, max_tokens: 50, seed: 7, stop: 'END', top_k: 5, presence_penalty: 5, frequency_penalty: null };
const pick = (b: Record<string, unknown>, keys: string[]): Record<string, unknown> => Object.fromEntries(keys.filter((k) => k in b).map((k) => [k, b[k]]));
const KEYS = ['temperature', 'top_p', 'top_k', 'max_tokens', 'seed', 'stop', 'stop_sequences', 'presence_penalty', 'frequency_penalty'];

describe('checkParams / intersectSpecs', () => {
  it('splits accepted, unknown and invalid keys; null means unset', () => {
    expect(checkParams(PARAMS_BY_KIND.openai, PARAMS)).toEqual({ accepted: { temperature: 0.3, top_p: 0.9, max_tokens: 50, seed: 7, stop: 'END' }, unknown: ['top_k'], invalid: ['presence_penalty'] });
    expect(checkParams(PARAMS_BY_KIND.anthropic, { temperature: 1.5, max_tokens: 2.5, top_k: '3', stop: '' })).toEqual({ accepted: {}, unknown: [], invalid: ['temperature', 'max_tokens', 'top_k', 'stop'] });
    expect(checkParams(PARAMS_BY_KIND['claude-cli'], { temperature: 0.1 })).toEqual({ accepted: {}, unknown: ['temperature'], invalid: [] });
  });
  it('a chain accepts what every member accepts, with the narrowest range', () => {
    const both = intersectSpecs([PARAMS_BY_KIND.openai, PARAMS_BY_KIND.anthropic]);
    expect(Object.keys(both).sort()).toEqual(['max_tokens', 'stop', 'temperature', 'top_p']);
    expect(both['temperature']).toEqual({ type: 'number', min: 0, max: 1 });
  });
});

describe('adapters map accepted params into the real request body', () => {
  it('OpenAI-compatible: accepted keys only, streaming and not; params override the constructor temperature', async () => {
    const ep = await endpoint('openai');
    const p = new OpenAICompatProvider({ baseUrl: ep.url, apiKey: 'k', model: 'm', temperature: 1 });
    await p.complete(msgs, [], { remainingMs: 5_000, params: PARAMS });
    await p.complete(msgs, [], { remainingMs: 5_000, params: PARAMS, onDelta: () => {} });
    await p.complete(msgs, [], { remainingMs: 5_000 });
    const want = { temperature: 0.3, top_p: 0.9, max_tokens: 50, seed: 7, stop: 'END' };
    expect(ep.bodies.map((b) => pick(b, KEYS))).toEqual([want, want, { temperature: 1 }]);
  });

  it('Anthropic: accepted keys, stop → stop_sequences, max_tokens overrides the default; invalid values not sent', async () => {
    const ep = await endpoint('anthropic');
    const p = new AnthropicProvider({ baseUrl: ep.url, apiKey: 'k', model: 'claude-x' });
    const r = await p.complete(msgs, [], { remainingMs: 5_000, params: { temperature: 0.5, top_k: 40, max_tokens: 77, stop: 'END', seed: 1 } });
    expect(r.message.content).toBe('ok');
    await p.complete(msgs, [], { remainingMs: 5_000, params: { temperature: 1.5 } });
    expect(ep.bodies.map((b) => pick(b, KEYS))).toEqual([{ temperature: 0.5, top_k: 40, max_tokens: 77, stop_sequences: ['END'] }, { max_tokens: 4096 }]);
  });

  it('Anthropic without onDelta still reads its answer (it always asks for the stream it parses)', async () => {
    const ep = await endpoint('anthropic');
    const r = await new AnthropicProvider({ baseUrl: ep.url, apiKey: 'k', model: 'claude-x' }).complete(msgs, [], { remainingMs: 5_000 });
    expect([r.message.content, ep.bodies[0]!['stream']]).toEqual(['ok', true]);
  });

  it('the model router passes params to the member that serves the call; acceptedParams is the chain\'s', async () => {
    const ep = await endpoint('openai');
    const router = new ModelRouter({ env: { K: 'k' } }, {
      version: 2, defaultCombo: 'auto',
      providers: [{ id: 'o', kind: 'openai', baseUrl: ep.url, apiKeyEnv: 'K' }, { id: 'an', kind: 'anthropic', baseUrl: ep.url, apiKeyEnv: 'K' }],
      models: [{ id: 'a', provider: 'o', model: 'm-a', priority: 1, enabled: true }, { id: 'c', provider: 'an', model: 'claude', priority: 2, enabled: true }],
      combos: [{ id: 'auto', members: ['a'], strategy: 'fallback' }, { id: 'mixed', members: ['a', 'c'], strategy: 'fallback' }],
    });
    await router.route('a')(msgs, [], { remainingMs: 5_000, params: { temperature: 0.2, seed: 3 } });
    expect(pick(ep.bodies[0]!, KEYS)).toEqual({ temperature: 0.2, seed: 3 });
    expect(Object.keys(router.acceptedParams('a'))).toContain('seed');
    expect(Object.keys(router.acceptedParams('mixed')).sort()).toEqual(['max_tokens', 'stop', 'temperature', 'top_p']);
  });

  it('the mock records the params of every call', async () => {
    const m = new MockProvider([{ kind: 'assistant', content: 'x' }]);
    await m.complete(msgs, [], { remainingMs: 1_000, params: { temperature: 0.1 } });
    await m.complete(msgs, [], { remainingMs: 1_000 });
    expect(m.paramsSeen).toEqual([{ temperature: 0.1 }, undefined]);
  });
});

describe('runLoop sends LoopDeps.params on every model call', () => {
  it('a tool hop and the answer hop both carry them', async () => {
    const m = new MockProvider([
      { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'echo', arguments: '{}' } }] },
      { kind: 'assistant', content: 'done' },
    ]);
    const r = await runLoop('sys', 'hi', { provider: m, tools: [{ name: 'echo', description: 'e', parameters: { type: 'object' }, execute: async () => 'e' }], params: { temperature: 0.4, max_tokens: 9 } });
    expect(r.answer).toBe('done');
    expect(m.paramsSeen).toEqual([{ temperature: 0.4, max_tokens: 9 }, { temperature: 0.4, max_tokens: 9 }]);
  });

  it('a consumer-written provider that never heard of params still type-checks and runs', async () => {
    // the pre-params shape of Provider: `opts` without `params`
    class Custom implements Provider {
      readonly model = 'custom';
      seen: Array<{ remainingMs: number }> = [];
      async complete(_m: ProviderMessage[], _t: ProviderTool[], opts: { remainingMs: number; signal?: AbortSignal | undefined }): Promise<ProviderResponse> {
        this.seen.push(opts);
        return { message: { role: 'assistant', content: 'fine' }, finishReason: 'stop', usage: null };
      }
    }
    const c = new Custom();
    const r = await runLoop('sys', 'hi', { provider: c, tools: [], params: { temperature: 0.4 } });
    expect([r.answer, c.seen.length]).toEqual(['fine', 1]);
  });
});
