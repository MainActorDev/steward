/** steward serve S3 chunk B (plan §6.3, §12c done-when, probe p3): the OpenAI Responses adapter driven by the official
 *  `openai` JS client against a real serve app on port 0 (scripted streaming model, two callers `a` and `b`). */

import { describe, expect, it, afterEach } from 'vitest';
import OpenAI from 'openai';
import { closeServeApps, serveApp, until, type ServeApp } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

const client = (app: ServeApp, key = 'a') => new OpenAI({ apiKey: key, baseURL: `${app.base}/v1`, maxRetries: 0 });
const OPEN = { systemPrompt: 'open agent', model: 'scripted-model', callerParams: ['instructions', 'temperature', 'max_output_tokens'] as Array<'instructions' | 'temperature' | 'top_p' | 'max_output_tokens'> };

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** the client error's OpenAI fields */
async function failure(p: Promise<unknown>): Promise<Record<string, unknown>> {
  try { await p; } catch (e) {
    const x = e as InstanceType<typeof OpenAI.APIError>;
    return { cls: x.constructor.name, status: x.status, code: x.code, type: x.type, param: x.param };
  }
  throw new Error('no error');
}

describe('POST /v1/responses with the official client', () => {
  it('a plain create holds until the run ends and reads as a completed Response', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['Hel', 'lo'] }], { openaiRoutes: true });
    const r = await client(app).responses.create({ model: 'support', input: 'hi' });
    expect([r.status, r.output_text, r.model, r.object]).toEqual(['completed', 'Hello', 'support', 'response']);
    expect(r.id).toMatch(/^run_[0-9a-z]{26}$/);
    expect(r.conversation).toEqual({ id: expect.stringMatching(/^sess_/) as unknown as string });
    // the same run through the native API
    expect((await app.call('GET', `/v1/runs/${r.id}`)).json['run']).toMatchObject({ status: 'succeeded', answer: 'Hello' });
  });

  it('errors arrive as the client\'s own error classes with OpenAI fields', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['x'] }], { openaiRoutes: true, limits: { burst: 1, runsPerMinute: 1 } });
    const c = client(app);
    expect(await failure(c.responses.create({ model: 'no-such-agent', input: 'x' }))).toEqual({ cls: 'NotFoundError', status: 404, code: 'model_not_found', type: 'invalid_request_error', param: 'model' });
    expect(await failure(c.responses.create({ model: 'support', input: 'x', tools: [{ type: 'function', name: 'f', parameters: {}, strict: false }] }))).toEqual({ cls: 'BadRequestError', status: 400, code: 'unsupported_parameter', type: 'invalid_request_error', param: 'tools' });
    expect(await failure(c.responses.create({ model: 'support', input: 'x', include: ['reasoning.encrypted_content'] }))).toMatchObject({ status: 400, code: 'unsupported_parameter', param: 'include[0]' });
    // auth: the hook's refusal in OpenAI shape
    expect(await failure(client(app, 'wrong').responses.create({ model: 'support', input: 'x' }))).toEqual({ cls: 'AuthenticationError', status: 401, code: 'invalid_api_key', type: 'authentication_error', param: null });
    expect(await failure(client(app, 'wrong').models.list())).toMatchObject({ cls: 'AuthenticationError', code: 'invalid_api_key' });
    // limits: one run a minute, the second is rate limited (Retry-After kept)
    await c.responses.create({ model: 'support', input: 'one' });
    const raw = await fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'support', input: 'two' }) });
    expect([raw.status, raw.headers.get('retry-after') !== null, raw.headers.get('content-type')]).toEqual([429, true, 'application/json; charset=utf-8']);
    expect(await raw.json()).toEqual({ error: { message: expect.any(String) as unknown as string, type: 'rate_limit_error', param: null, code: 'rate_limit_exceeded' } });
    // the native API keeps its problem bodies
    const native = await fetch(`${app.base}/v1/runs/run_00000000000000000000000000`, { headers: { authorization: 'Bearer wrong' } });
    expect(native.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  });

  it('message items: earlier items are history, instructions and opted-in params reach the model call', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['ok'] }], { openaiRoutes: true, agents: { open: OPEN } });
    await client(app).responses.create({
      model: 'open', instructions: 'answer in French', temperature: 0.3, max_output_tokens: 64,
      input: [{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier answer' }, { role: 'user', content: 'now' }],
    });
    const seen = app.provider.seen[0]!;
    expect(seen.map((m) => [m.role, m.content])).toEqual([['system', 'open agent\n\nanswer in French'], ['user', 'earlier question'], ['assistant', 'earlier answer'], ['user', 'now']]);
    expect(app.provider.paramsSeen[0]).toEqual({ temperature: 0.3, max_tokens: 64 });
  });

  it('review M2: an opted-in parameter out of OpenAI\'s range is refused with OpenAI\'s code and its param; the model is never called; nothing is blamed on the agent', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['ok'] }], { openaiRoutes: true, agents: { open: { ...OPEN, callerParams: ['temperature', 'top_p', 'max_output_tokens'] } } });
    const c = client(app);
    const cases: Array<[Record<string, number>, string, string, RegExp]> = [
      [{ temperature: 9 }, 'temperature', 'decimal_above_max_value', /^Invalid 'temperature': decimal above maximum value\. Expected a value <= 2\.$/],
      [{ temperature: -0.1 }, 'temperature', 'decimal_below_min_value', /^Invalid 'temperature': decimal below minimum value\. Expected a value >= 0\.$/],
      [{ top_p: 2 }, 'top_p', 'decimal_above_max_value', /Expected a value <= 1\.$/],
      [{ max_output_tokens: 0 }, 'max_output_tokens', 'integer_below_min_value', /^Invalid 'max_output_tokens': integer below minimum value\. Expected a value >= 16\.$/],
      [{ max_output_tokens: 15 }, 'max_output_tokens', 'integer_below_min_value', /Expected a value >= 16\.$/],
      [{ max_output_tokens: 2_000_000 }, 'max_output_tokens', 'integer_above_max_value', /^Invalid 'max_output_tokens': integer above maximum value\. Expected a value <= 1000000\.$/],
    ];
    for (const [params, param, code, message] of cases) {
      const res = await fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'open', input: 'x', ...params }) });
      const body = (await res.json()) as { error: { type: string; code: string; param: string; message: string } };
      expect([res.status, body.error.type, body.error.code, body.error.param], JSON.stringify(params)).toEqual([400, 'invalid_request_error', code, param]);
      expect(body.error.message).toMatch(message);
    }
    expect(await failure(c.responses.create({ model: 'open', input: 'x', temperature: 9 }))).toMatchObject({ status: 400, code: 'decimal_above_max_value', param: 'temperature' });
    expect(app.provider.paramsSeen).toEqual([]);
    expect(app.logs.filter((l) => l.startsWith('serve.agent_param_dropped'))).toEqual([]);
    // the edges pass: 0, 2, 1, 16
    await c.responses.create({ model: 'open', input: 'x', temperature: 2, top_p: 1, max_output_tokens: 16 });
    await c.responses.create({ model: 'open', input: 'x', temperature: 0, top_p: 0 });
    expect(app.provider.paramsSeen).toEqual([{ temperature: 2, top_p: 1, max_tokens: 16 }, { temperature: 0, top_p: 0 }]);
  });

  it('review L1: the Response echoes the parameters that reached the model (the caller\'s, else the agent\'s own) and the caller\'s instructions; create, stream and GET agree', async () => {
    const app = await serveApp((n) => ({ kind: 'text', deltas: [`ok${n}`] }), { openaiRoutes: true, agents: { open: { ...OPEN, callerParams: ['instructions', 'temperature', 'top_p', 'max_output_tokens'], params: { temperature: 0.4, top_p: 0.9 } } } });
    const c = client(app);
    const echo = (r: unknown) => { const x = r as Record<string, unknown>; return [x['temperature'], x['top_p'], x['max_output_tokens'], x['instructions']]; };
    const set = await c.responses.create({ model: 'open', input: 'x', temperature: 0.7, max_output_tokens: 32, instructions: 'INSTR' });
    expect(app.provider.paramsSeen[0]).toEqual({ temperature: 0.7, top_p: 0.9, max_tokens: 32 });
    expect(echo(set)).toEqual([0.7, 0.9, 32, 'INSTR']);
    expect(echo(await c.responses.retrieve(set.id))).toEqual([0.7, 0.9, 32, 'INSTR']);
    // none set by the caller: the agent's own values; never the agent's system prompt as instructions
    const own = await c.responses.create({ model: 'open', input: 'y' });
    expect(app.provider.paramsSeen[1]).toEqual({ temperature: 0.4, top_p: 0.9 });
    expect(echo(own)).toEqual([0.4, 0.9, null, null]);
    expect(echo(await c.responses.retrieve(own.id))).toEqual([0.4, 0.9, null, null]);
    let last: unknown = null;
    for await (const e of await c.responses.create({ model: 'open', input: 'z', stream: true, temperature: 1.1 })) last = (e as { response?: unknown }).response ?? last;
    expect(echo(last)).toEqual([1.1, 0.9, null, null]);
    const unstored = await c.responses.create({ model: 'open', input: 'u', store: false, top_p: 0.5, instructions: 'TEMP' } as never);
    expect(echo(unstored)).toEqual([0.4, 0.5, null, 'TEMP']);
    // an agent without params: all null
    const plain = await c.responses.create({ model: 'support', input: 'p' });
    expect(echo(plain)).toEqual([null, null, null, null]);
  });

  it('review M3: text.verbosity and unknown text keys answer 400 naming text.<key>; the model is never called', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['ok'] }], { openaiRoutes: true });
    const c = client(app);
    expect(await failure(c.responses.create({ model: 'support', input: 'x', text: { verbosity: 'low' } }))).toMatchObject({ status: 400, code: 'unsupported_parameter', param: 'text.verbosity' });
    expect(await failure(c.responses.create({ model: 'support', input: 'x', text: { foo: 1 } as never }))).toMatchObject({ status: 400, code: 'unknown_parameter', param: 'text.foo' });
    expect(app.provider.paramsSeen).toEqual([]);
  });

  it('review M2: the provider\'s narrower range wins (Anthropic: temperature at most 1); a parameter the model does not take is refused, never dropped', async () => {
    const { PARAMS_BY_KIND } = await import('../src/provider/params.ts');
    const app = await serveApp([{ kind: 'text', deltas: ['ok'] }], { openaiRoutes: true, agents: { open: { ...OPEN, callerParams: ['temperature', 'top_p', 'max_output_tokens'] } } });
    (app.provider as unknown as { acceptedParams: unknown }).acceptedParams = { temperature: PARAMS_BY_KIND.anthropic.temperature };
    const c = client(app);
    expect(await failure(c.responses.create({ model: 'open', input: 'x', temperature: 1.5 }))).toMatchObject({ status: 400, code: 'decimal_above_max_value', param: 'temperature' });
    expect(await failure(c.responses.create({ model: 'open', input: 'x', top_p: 0.5 }))).toMatchObject({ status: 400, code: 'unsupported_parameter', param: 'top_p' });
    expect(app.provider.paramsSeen).toEqual([]);
    await c.responses.create({ model: 'open', input: 'x', temperature: 1 });
    expect(app.provider.paramsSeen).toEqual([{ temperature: 1 }]);
  });

  it('review L6: each picture refusal has its own code, an accurate fixed message and the exact param', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['ok'] }], { openaiRoutes: true });
    const img = (url: string) => ({ type: 'input_image', image_url: url, detail: 'auto' });
    const turn = (...content: unknown[]) => [{ role: 'user', content: [{ type: 'input_text', text: 'look' }, ...content] }];
    const post = async (input: unknown) => {
      const res = await fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'support', input }) });
      return [res.status, ((await res.json()) as { error: { code: string; param: string; message: string } }).error] as const;
    };
    const cases: Array<[unknown, string, string, string]> = [
      [turn(img('data:image/svg+xml;base64,PHN2Zy8+')), 'image_format_unsupported', 'input[0].content[1].image_url', 'This picture format is not supported; send PNG, JPEG, GIF or WebP.'],
      [turn(img('data:image/png;base64,@@not-base64@@')), 'invalid_image_data', 'input[0].content[1].image_url', 'The picture is not a valid base64 data: URL.'],
      [turn(img('data:image/png;base64,abc')), 'invalid_image_data', 'input[0].content[1].image_url', 'The picture is not a valid base64 data: URL.'],
      [turn(img('https://example.com/a.png')), 'image_url_unsupported', 'input[0].content[1].image_url', 'Only base64 data: URLs are accepted for input_image; this server does not fetch pictures.'],
      [turn(...Array.from({ length: 9 }, () => img(`data:image/png;base64,${PNG}`))), 'too_many_images', 'input', 'Too many pictures in one turn; the limit is 8.'],
      [[{ role: 'user', content: [img(`data:image/png;base64,${PNG}`)] }, { role: 'assistant', content: 'seen' }, { role: 'user', content: 'and now?' }], 'image_in_history_unsupported', 'input[0].content[0]', 'Pictures are accepted on the last user message only.'],
    ];
    for (const [input, code, param, message] of cases) {
      const [status, e] = await post(input);
      expect([status, e.code, e.param, e.message], code).toEqual([400, code, param, message]);
      expect(e.message).not.toMatch(/tools run on the server/);
    }
    expect(app.provider.seen).toHaveLength(0);
  });

  it('input_image: a data URL rides the turn as a picture; a remote URL is refused (serve never fetches it)', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['a dot'] }], { openaiRoutes: true });
    const c = client(app);
    const r = await c.responses.create({ model: 'support', input: [{ role: 'user', content: [{ type: 'input_text', text: 'what is this?' }, { type: 'input_image', image_url: `data:image/png;base64,${PNG}`, detail: 'auto' }] }] });
    expect(r.output_text).toBe('a dot');
    const last = app.provider.seen[0]!.at(-1)!;
    expect([last.content, last.parts]).toEqual(['what is this?', [{ type: 'image', mimeType: 'image/png', data: PNG }]]);
    expect(await failure(c.responses.create({ model: 'support', input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'https://example.com/a.png', detail: 'auto' }] }] }))).toMatchObject({ status: 400, code: 'image_url_unsupported', param: 'input[0].content[0].image_url' });
  });

  it('background: answers at once while the run goes on; the run ends on its own', async () => {
    const g = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['later'], gate: g.promise }], { openaiRoutes: true });
    const r = await client(app).responses.create({ model: 'support', input: 'x', background: true });
    expect(['queued', 'in_progress']).toContain(r.status);
    expect(app.m.isLive(r.id)).toBe(true);
    g.open();
    await until(() => !app.m.isLive(r.id));
    expect((await app.call('GET', `/v1/runs/${r.id}`)).json['run']).toMatchObject({ status: 'succeeded', answer: 'later' });
  });

  it('a keyless caller that hangs up never got the id: its run is cancelled (§6.2a)', async () => {
    const g = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['never read'], gate: g.promise }], { openaiRoutes: true });
    const ac = new AbortController();
    const p = client(app).responses.create({ model: 'support', input: 'x' }, { signal: ac.signal }).catch((e: unknown) => e);
    await until(() => app.limits.counts().waiters === 1);
    ac.abort();
    await p;
    const runs = async () => (await app.store.listRuns('key:aaaaaaaaaaaaaaaa', { limit: 5 })).runs;
    for (let i = 0; (await runs())[0]?.status !== 'cancelled'; i++) { if (i > 200) throw new Error('not cancelled'); await new Promise((r) => setTimeout(r, 10)); }
    g.open();
  });

  it('a plain create is cut at the hold maximum: incomplete, reason null, steward.stopReason max_hold', async () => {
    const app = await serveApp([{ kind: 'hang' }], { openaiRoutes: true, holdMaxMs: 300 });
    const t = Date.now();
    const r = await client(app).responses.create({ model: 'support', input: 'x' });
    expect(Date.now() - t).toBeLessThan(5_000);
    expect([r.status, r.incomplete_details]).toEqual(['incomplete', { reason: null }]);
    expect((r as unknown as { steward?: unknown }).steward).toEqual({ stopReason: 'max_hold' });
  });

  it('the hold cut answers the output so far (plan §6.2a adapter row), the same on GET; store: false too', async () => {
    const held = new Promise<void>(() => {});
    const app = await serveApp([
      { kind: 'text', deltas: ['par', 'tial ', 'never'], midGate: held, midGateAt: 1 },
      { kind: 'text', deltas: ['unstored ', 'never'], midGate: held },
    ], { openaiRoutes: true, holdMaxMs: 300 });
    const c = client(app);
    const r = await c.responses.create({ model: 'support', input: 'x' });
    expect([r.status, r.output_text, r.output[0]?.type === 'message' && r.output[0].status]).toEqual(['incomplete', 'partial ', 'incomplete']);
    expect((await c.responses.retrieve(r.id)).output_text).toBe('partial ');
    const u = await c.responses.create({ model: 'support', input: 'y', store: false });
    expect([u.status, u.output_text]).toEqual(['incomplete', 'unstored ']);
  });
});

describe('server-run tools are never output items (§6.3: the client would try to run a function_call)', () => {
  it('a run that calls a server tool answers one message item, plain and streamed; no event names the tool or its arguments', async () => {
    const { ToolRegistry } = await import('../src/tools.ts');
    const tools = new ToolRegistry().register({ name: 'lookup_order', description: 'look up', parameters: { type: 'object' }, permission: 'read', execute: async () => 'order shipped' });
    const turn = (n: number) => (n % 2 === 0
      ? { kind: 'text' as const, deltas: [''], toolCalls: [{ id: `c${n}`, type: 'function' as const, function: { name: 'lookup_order', arguments: '{"order":"A-77"}' } }] }
      : { kind: 'text' as const, deltas: ['It shipped.'] });
    const app = await serveApp(turn, { openaiRoutes: true, tools, agent: { tools: ['lookup_order'] } });
    const c = client(app);
    const r = await c.responses.create({ model: 'support', input: 'where is A-77?' });
    expect([r.status, r.output.map((o) => o.type), r.output_text]).toEqual(['completed', ['message'], 'It shipped.']);
    const ev: Array<{ type: string; item?: { type: string } }> = [];
    for await (const e of await c.responses.create({ model: 'support', input: 'and now?', stream: true })) ev.push(e as never);
    expect(ev.filter((e) => e.type === 'response.output_item.added').map((e) => e.item?.type)).toEqual(['message']);
    expect(ev.some((e) => e.type.startsWith('response.function_call'))).toBe(false);
    expect(JSON.stringify(ev)).not.toMatch(/lookup_order|A-77/);
    expect((ev.at(-1) as unknown as { response: { output: Array<{ type: string }> } }).response.output.map((o) => o.type)).toEqual(['message']);
  });
});

describe('stream: true with the official client (p3 events, sequence_number)', () => {
  type Ev = { type: string; sequence_number: number; [k: string]: unknown };
  const collect = async (st: AsyncIterable<unknown>): Promise<Ev[]> => { const out: Ev[] = []; for await (const e of st) out.push(e as Ev); return out; };

  it('a completed stream: the p3 events in order, sequence_number 0..n-1, one response id, deltas = the answer', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['Hel', 'lo'] }], { openaiRoutes: true });
    const ev = await collect(await client(app).responses.create({ model: 'support', input: 'hi', stream: true }));
    expect(ev.map((e) => e.type)).toEqual(['response.created', 'response.in_progress', 'response.output_item.added', 'response.content_part.added',
      'response.output_text.delta', 'response.output_text.delta', 'response.output_text.done', 'response.content_part.done', 'response.output_item.done', 'response.completed']);
    expect(ev.map((e) => e.sequence_number)).toEqual(ev.map((_, i) => i));
    const ids = new Set(ev.filter((e) => e['response'] !== undefined).map((e) => (e['response'] as { id: string }).id));
    expect(ids.size).toBe(1);
    const id = [...ids][0]!;
    expect(id).toMatch(/^run_/);
    expect((ev[0]!['response'] as { status: string }).status).toBe('in_progress');
    expect(ev.filter((e) => e.type === 'response.output_text.delta').map((e) => e['delta']).join('')).toBe('Hello');
    const itemId = (ev[2]!['item'] as { id: string }).id;
    expect(ev.filter((e) => e['item_id'] !== undefined).every((e) => e['item_id'] === itemId)).toBe(true);
    expect(ev[6]).toMatchObject({ text: 'Hello', output_index: 0, content_index: 0 });
    const done = ev.at(-1)!['response'] as { status: string; output: Array<{ id: string; content: Array<{ text: string }> }> };
    expect([done.status, done.output[0]!.id, done.output[0]!.content[0]!.text]).toEqual(['completed', itemId, 'Hello']);
    expect((await app.call('GET', `/v1/runs/${id}`)).json['run']).toMatchObject({ status: 'succeeded', answer: 'Hello' });
    expect((await app.store.getRun(id))?.mode).toBe('stream');
  });

  it('responses.stream().finalResponse() resolves to the completed Response', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['Hi ', 'there'] }], { openaiRoutes: true });
    const deltas: string[] = [];
    const st = client(app).responses.stream({ model: 'support', input: 'hi' });
    st.on('response.output_text.delta', (e) => { deltas.push(e.delta); });
    const r = await st.finalResponse();
    expect([r.status, r.output_text, deltas.join('')]).toEqual(['completed', 'Hi there', 'Hi there']);
  });

  it('a failed run ends the stream with response.failed (fixed error text, never the provider\'s)', async () => {
    const app = await serveApp([{ kind: 'error', code: 'PROVIDER_BAD_REQUEST', message: 'PLANTED upstream detail' }], { openaiRoutes: true });
    const ev = await collect(await client(app).responses.create({ model: 'support', input: 'hi', stream: true }));
    expect(ev.map((e) => e.type)).toEqual(['response.created', 'response.in_progress', 'response.failed']);
    expect(ev.at(-1)!['response']).toMatchObject({ status: 'failed', error: { code: 'server_error' } });
    expect(JSON.stringify(ev)).not.toContain('PLANTED');
  });

  it('a cancelled run ends the stream with response.incomplete (status cancelled)', async () => {
    const app = await serveApp([{ kind: 'hang' }], { openaiRoutes: true });
    const st = await client(app).responses.create({ model: 'support', input: 'hi', stream: true });
    const ev: Ev[] = [];
    for await (const e of st) {
      ev.push(e as Ev);
      if ((e as Ev).type === 'response.in_progress') expect((await app.call('POST', `/v1/runs/${((e as Ev)['response'] as { id: string }).id}/cancel`)).status).toBeLessThan(300);
    }
    expect(ev.map((e) => e.type)).toEqual(['response.created', 'response.in_progress', 'response.incomplete']);
    expect((ev.at(-1)!['response'] as { status: string }).status).toBe('cancelled');
  });

  it('streams count against the caller\'s stream cap (shared with the native API), not its waiters', async () => {
    const app = await serveApp([{ kind: 'hang' }, { kind: 'hang' }], { openaiRoutes: true, limits: { streamsPerCaller: 1 } });
    const ac = new AbortController();
    const first = await client(app).responses.create({ model: 'support', input: 'one', stream: true }, { signal: ac.signal });
    await until(() => app.limits.counts().streams === 1);
    expect(app.limits.counts().waiters).toBe(0);
    expect(await failure(client(app).responses.create({ model: 'support', input: 'two', stream: true }))).toMatchObject({ status: 429 });
    ac.abort();
    void first;
  });

  it('store: false: a stream that goes away takes its run with it (nobody could fetch its answer); a stored one keeps going', async () => {
    const app = await serveApp([{ kind: 'hang' }, { kind: 'text', deltas: ['kept'], gate: gate().promise }], { openaiRoutes: true });
    const ids: string[] = [];
    for (const store of [false, true]) {
      const ac = new AbortController();
      const st = await client(app).responses.create({ model: 'support', input: 'x', stream: true, store }, { signal: ac.signal });
      for await (const e of st) { if ((e as { type: string }).type === 'response.in_progress') { ids.push(((e as { response: { id: string } }).response).id); break; } }
      ac.abort();
    }
    await until(() => !app.m.isLive(ids[0]!));
    expect((await app.store.getRun(ids[0]!))?.status).toBe('cancelled');
    await until(() => app.limits.counts().streams === 0); // both closes handled
    expect(app.m.isLive(ids[1]!)).toBe(true);
  });
});
