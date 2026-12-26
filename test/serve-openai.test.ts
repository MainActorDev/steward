/** steward serve S3 chunk B (plan §6.3, §12c done-when, probe p3): the OpenAI Responses adapter driven by the official
 *  `openai` JS client against a real serve app on port 0 (scripted streaming model, two callers `a` and `b`). */

import { describe, expect, it, afterEach } from 'vitest';
import OpenAI from 'openai';
import { closeServeApps, serveApp, until, type ServeApp } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

const client = (app: ServeApp, key = 'a') => new OpenAI({ apiKey: key, baseURL: `${app.base}/v1`, maxRetries: 0 });
const OPEN = { systemPrompt: 'open agent', model: 'scripted-model', callerParams: ['instructions', 'temperature', 'max_output_tokens'] as const };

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

  it('input_image: a data URL rides the turn as a picture; a remote URL is refused (serve never fetches it)', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['a dot'] }], { openaiRoutes: true });
    const c = client(app);
    const r = await c.responses.create({ model: 'support', input: [{ role: 'user', content: [{ type: 'input_text', text: 'what is this?' }, { type: 'input_image', image_url: `data:image/png;base64,${PNG}`, detail: 'auto' }] }] });
    expect(r.output_text).toBe('a dot');
    const last = app.provider.seen[0]!.at(-1)!;
    expect([last.content, last.parts]).toEqual(['what is this?', [{ type: 'image', mimeType: 'image/png', data: PNG }]]);
    expect(await failure(c.responses.create({ model: 'support', input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'https://example.com/a.png', detail: 'auto' }] }] }))).toMatchObject({ status: 400, code: 'unsupported_input', param: 'input' });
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
});
