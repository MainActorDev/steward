/** steward serve S3 chunk C (plan §6.3): Responses continuity through the official `openai` client — retrieve and cancel
 *  (`GET`/`POST …/cancel` on `/v1/responses/{id}`), `store: false` 404s, `previous_response_id` (owner check, fork),
 *  conversations as session aliases, and background streams resumed with `starting_after`. Real serve app, port 0. */

import { describe, expect, it, afterEach } from 'vitest';
import OpenAI from 'openai';
import { closeServeApps, serveApp, until, type ServeApp } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

const client = (app: ServeApp, key = 'a') => new OpenAI({ apiKey: key, baseURL: `${app.base}/v1`, maxRetries: 0 });

/** the client error's OpenAI fields */
async function failure(p: Promise<unknown>): Promise<Record<string, unknown>> {
  try { await p; } catch (e) {
    const x = e as InstanceType<typeof OpenAI.APIError>;
    return { cls: x.constructor.name, status: x.status, code: x.code, param: x.param };
  }
  throw new Error('no error');
}

describe('retrieve and cancel', () => {
  it('GET /v1/responses/{id}: in progress, then completed with its output; another caller and unknown ids get 404', async () => {
    const g = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['done ', 'later'], gate: g.promise }], { openaiRoutes: true });
    const c = client(app);
    const bg = await c.responses.create({ model: 'support', input: 'x', background: true });
    expect(['queued', 'in_progress']).toContain((await c.responses.retrieve(bg.id)).status);
    g.open();
    await until(() => !app.m.isLive(bg.id));
    const r = await c.responses.retrieve(bg.id);
    expect([r.id, r.status, r.output_text, r.model]).toEqual([bg.id, 'completed', 'done later', 'support']);
    expect(await failure(client(app, 'b').responses.retrieve(bg.id))).toEqual({ cls: 'NotFoundError', status: 404, code: 'not_found', param: null });
    expect(await failure(c.responses.retrieve('run_00000000000000000000000000'))).toMatchObject({ status: 404, code: 'not_found' });
    expect(await failure(c.responses.retrieve('not-an-id'))).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('POST /v1/responses/{id}/cancel: a running response ends cancelled; cancelling it again is a 409; another caller gets 404', async () => {
    const app = await serveApp([{ kind: 'hang' }], { openaiRoutes: true });
    const c = client(app);
    const bg = await c.responses.create({ model: 'support', input: 'x', background: true });
    expect(await failure(client(app, 'b').responses.cancel(bg.id))).toMatchObject({ status: 404, code: 'not_found' });
    const r = await c.responses.cancel(bg.id);
    expect([r.id, r.status]).toEqual([bg.id, 'cancelled']);
    expect((await c.responses.retrieve(bg.id)).status).toBe('cancelled');
    expect(await failure(c.responses.cancel(bg.id))).toEqual({ cls: 'ConflictError', status: 409, code: 'response_finished', param: null });
  });

  it('a stored answer reads the same, redacted, from the create, the stream end and GET (review H2 for the adapter)', async () => {
    const KEY = `sk-proj-${'Q'.repeat(40)}`;
    const app = await serveApp([{ kind: 'text', deltas: [`key ${KEY.slice(0, 20)}`, `${KEY.slice(20)} end`] }, { kind: 'text', deltas: [`key ${KEY} end`] }], { openaiRoutes: true });
    const c = client(app);
    const r = await c.responses.create({ model: 'support', input: 'x' });
    expect(r.output_text).toBe('key [REDACTED:api_key] end');
    expect((await c.responses.retrieve(r.id)).output_text).toBe(r.output_text);
    const st = c.responses.stream({ model: 'support', input: 'y' });
    const fin = await st.finalResponse();
    expect((await c.responses.retrieve(fin.id)).output_text).toBe('key [REDACTED:api_key] end');
  });

  it('store: false: the response can\'t be retrieved or cancelled later (404), as OpenAI: store is for later retrieval', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['gone'] }], { openaiRoutes: true });
    const c = client(app);
    const r = await c.responses.create({ model: 'support', input: 'x', store: false });
    expect(r.output_text).toBe('gone');
    expect(await failure(c.responses.retrieve(r.id))).toMatchObject({ status: 404, code: 'not_found' });
    expect(await failure(c.responses.cancel(r.id))).toMatchObject({ status: 404, code: 'not_found' });
  });
});

describe('previous_response_id', () => {
  const seenText = (app: ServeApp, call: number) => app.provider.seen[call]!.filter((m) => m.role !== 'system').map((m) => `${m.role}:${m.content}`);

  it('the latest response continues its conversation; an older one forks a new conversation with the history up to it', async () => {
    const app = await serveApp((n) => ({ kind: 'text', deltas: [`answer ${n + 1}`] }), { openaiRoutes: true });
    const c = client(app);
    const r1 = await c.responses.create({ model: 'support', input: 'first' });
    const r2 = await c.responses.create({ model: 'support', input: 'second', previous_response_id: r1.id });
    expect(seenText(app, 1)).toEqual(['user:first', 'assistant:answer 1', 'user:second']);
    expect([r2.previous_response_id, r2.conversation?.id]).toEqual([r1.id, r1.conversation?.id]);
    expect((await c.responses.retrieve(r2.id)).previous_response_id).toBe(r1.id);
    // r1 is no longer the latest: a fork, its own conversation; the original one is untouched
    const r3 = await c.responses.create({ model: 'support', input: 'branch', previous_response_id: r1.id });
    expect(seenText(app, 2)).toEqual(['user:first', 'assistant:answer 1', 'user:branch']);
    expect(r3.conversation?.id).not.toBe(r1.conversation?.id);
    expect(r3.previous_response_id).toBe(r1.id);
    expect((await app.sessions.sessionMessages(r1.conversation!.id)).map((m) => m.content)).toEqual(['first', 'answer 1', 'second', 'answer 2']);
    // the fork continues on its own
    await c.responses.create({ model: 'support', input: 'more', previous_response_id: r3.id });
    expect(seenText(app, 3)).toEqual(['user:first', 'assistant:answer 1', 'user:branch', 'assistant:answer 3', 'user:more']);
  });

  it('another caller\'s response, an unknown id and a store: false response: 404 previous_response_not_found', async () => {
    const app = await serveApp((n) => ({ kind: 'text', deltas: [`a${n}`] }), { openaiRoutes: true });
    const c = client(app);
    const mine = await c.responses.create({ model: 'support', input: 'x' });
    const unstored = await c.responses.create({ model: 'support', input: 'y', store: false });
    for (const [who, id] of [['b', mine.id], ['a', 'run_00000000000000000000000000'], ['a', unstored.id], ['a', 'nonsense']] as const) {
      expect(await failure(client(app, who).responses.create({ model: 'support', input: 'z', previous_response_id: id })), `${who} ${id}`)
        .toEqual({ cls: 'NotFoundError', status: 404, code: 'previous_response_not_found', param: 'previous_response_id' });
    }
    expect(app.provider.callCount).toBe(2);
  });

  it('store: false continuing a stored response: the history is used in memory only; the conversation is untouched', async () => {
    const app = await serveApp((n) => ({ kind: 'text', deltas: [`a${n}`] }), { openaiRoutes: true });
    const c = client(app);
    const r1 = await c.responses.create({ model: 'support', input: 'kept' });
    const r2 = await c.responses.create({ model: 'support', input: 'secret', previous_response_id: r1.id, store: false });
    expect(seenText(app, 1)).toEqual(['user:kept', 'assistant:a0', 'user:secret']);
    expect(r2.conversation).toBeNull();
    expect((await app.sessions.sessionMessages(r1.conversation!.id)).map((m) => m.content)).toEqual(['kept', 'a0']);
  });

  it('a previous response still running: 409 conversation_locked', async () => {
    const app = await serveApp([{ kind: 'hang' }], { openaiRoutes: true });
    const c = client(app);
    const bg = await c.responses.create({ model: 'support', input: 'x', background: true });
    expect(await failure(c.responses.create({ model: 'support', input: 'y', previous_response_id: bg.id }))).toMatchObject({ status: 409, code: 'conversation_locked' });
  });
});

