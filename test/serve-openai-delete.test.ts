/** steward serve S3 code review M6: no misleading 404 for a route serve doesn't implement. `DELETE /v1/conversations/{id}`
 *  (OpenAI's `conversation.deleted`; the transcript goes through Storage.deleteSession) and `DELETE /v1/responses/{id}`
 *  (OpenAI's `response.deleted`; the run and its events go, the conversation items stay); conversation items created and
 *  read one by one; an item delete is 405 with `Allow`; every other OpenAI route serve doesn't offer is 501
 *  `unsupported_endpoint`, a wrong method on an adapter route 405. Real serve app (port 0), the official client. */

import { describe, expect, it, afterEach } from 'vitest';
import OpenAI from 'openai';
import { closeServeApps, serveApp, until, type ServeApp } from './helpers/serve-app.ts';

afterEach(closeServeApps);

const client = (app: ServeApp, key = 'a') => new OpenAI({ apiKey: key, baseURL: `${app.base}/v1`, maxRetries: 0 });
async function failure(p: Promise<unknown>): Promise<Record<string, unknown>> {
  try { await p; } catch (e) {
    const x = e as InstanceType<typeof OpenAI.APIError>;
    return { status: x.status, code: x.code, param: x.param, message: (x.error as { message?: string } | undefined)?.message };
  }
  throw new Error('no error');
}
const raw = async (app: ServeApp, method: string, path: string, body?: unknown) => {
  const res = await fetch(`${app.base}${path}`, { method, headers: { authorization: 'Bearer a', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, allow: res.headers.get('allow'), json: (text === '' ? null : JSON.parse(text)) as Record<string, any> };
};

describe('review M6: DELETE /v1/conversations/{id}', () => {
  it('deletes the conversation and its transcript (OpenAI conversation.deleted); then 404; another caller 404; a busy one 409', async () => {
    const app = await serveApp((_n, msgs) => (String(msgs.at(-1)?.content) === 'hang' ? { kind: 'hang' } : { kind: 'text', deltas: ['ok'] }), { openaiRoutes: true });
    const c = client(app);
    const conv = await c.conversations.create({ items: [{ type: 'message', role: 'user', content: 'seed' }] });
    await c.responses.create({ model: 'support', input: 'hi', conversation: conv.id });
    expect(await failure(client(app, 'b').conversations.delete(conv.id))).toMatchObject({ status: 404, code: 'conversation_not_found' });
    const busy = await c.responses.create({ model: 'support', input: 'hang', conversation: conv.id, background: true });
    expect(await failure(c.conversations.delete(conv.id))).toMatchObject({ status: 409, code: 'conversation_locked' });
    await c.responses.cancel(busy.id);
    await until(() => !app.m.isLive(busy.id));
    expect(await c.conversations.delete(conv.id)).toEqual({ id: conv.id, object: 'conversation.deleted', deleted: true });
    expect(await failure(c.conversations.retrieve(conv.id))).toMatchObject({ status: 404, code: 'conversation_not_found' });
    expect(await failure(c.conversations.items.list(conv.id))).toMatchObject({ status: 404 });
    expect(await app.sessions.getSession(conv.id)).toBeNull();
    expect(await failure(c.conversations.delete(conv.id))).toMatchObject({ status: 404, code: 'conversation_not_found' });
  });

  it('a session storage that cannot delete answers 501 unsupported_endpoint, never a 404', async () => {
    const app = await serveApp([], { openaiRoutes: true });
    (app.sessions as { deleteSession?: unknown }).deleteSession = undefined;
    const conv = await client(app).conversations.create({});
    expect(await failure(client(app).conversations.delete(conv.id))).toMatchObject({ status: 501, code: 'unsupported_endpoint' });
    expect((await client(app).conversations.retrieve(conv.id)).id).toBe(conv.id);
  });
});

describe('review M6: DELETE /v1/responses/{id}', () => {
  it('deletes the response, its events and its idempotency key (OpenAI response.deleted); the conversation items stay; running: 409', async () => {
    const app = await serveApp((_n, msgs) => (String(msgs.at(-1)?.content) === 'hang' ? { kind: 'hang' } : { kind: 'text', deltas: ['the answer'] }), { openaiRoutes: true });
    const c = client(app);
    const r = await c.responses.create({ model: 'support', input: 'hi' });
    expect((await app.store.readEvents(r.id, 0, 100)).length).toBeGreaterThan(0);
    expect(await failure(client(app, 'b').responses.delete(r.id))).toMatchObject({ status: 404, code: 'not_found' });
    const d = await raw(app, 'DELETE', `/v1/responses/${r.id}`);
    expect([d.status, d.json]).toEqual([200, { id: r.id, object: 'response.deleted', deleted: true }]);
    expect(await failure(c.responses.retrieve(r.id))).toMatchObject({ status: 404, code: 'not_found' });
    expect(await failure(c.responses.create({ model: 'support', input: 'more', previous_response_id: r.id }))).toMatchObject({ status: 404, code: 'previous_response_not_found' });
    expect((await raw(app, 'GET', `/v1/runs/${r.id}`)).status).toBe(404);
    expect(await app.store.getRun(r.id)).toBeNull();
    expect(await app.store.readEvents(r.id, 0, 100)).toEqual([]);
    // the conversation keeps its items, as OpenAI keeps them
    const items = await c.conversations.items.list(r.conversation!.id, { order: 'asc' });
    expect(items.data.map((i) => (i as { content: Array<{ text: string }> }).content[0]!.text)).toEqual(['hi', 'the answer']);
    const bg = await c.responses.create({ model: 'support', input: 'hang', background: true });
    expect(await failure(c.responses.delete(bg.id))).toMatchObject({ status: 409, code: 'response_in_progress' });
    await c.responses.cancel(bg.id);
    await until(() => !app.m.isLive(bg.id));
    await c.responses.delete(bg.id);
    expect(await failure(c.responses.retrieve(bg.id))).toMatchObject({ status: 404 });
    // an interrupted response (its process gone) is not finished either: resumable, so not deleted
    const cut = await c.responses.create({ model: 'support', input: 'hang', background: true });
    await until(() => app.m.isLive(cut.id));
    await app.m.abortAll();
    await until(async () => (await app.store.getRun(cut.id))?.status === 'interrupted');
    expect(await failure(c.responses.delete(cut.id))).toMatchObject({ status: 409, code: 'response_in_progress' });
  });
});

describe('review M6: conversation items, and routes serve does not offer', () => {
  it('items: create and read one; an item delete is 405 with Allow: GET', async () => {
    const app = await serveApp([], { openaiRoutes: true });
    const c = client(app);
    const conv = await c.conversations.create({});
    const added = await c.conversations.items.create(conv.id, { items: [{ type: 'message', role: 'user', content: 'first' }, { type: 'message', role: 'assistant', content: 'second' }] });
    expect(added.data.map((i) => (i as { role: string }).role)).toEqual(['user', 'assistant']);
    const id = added.data[1]!.id!;
    const one = await c.conversations.items.retrieve(id, { conversation_id: conv.id });
    expect(one).toMatchObject({ id, type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'second' }] });
    expect(await failure(c.conversations.items.retrieve('msg_nope', { conversation_id: conv.id }))).toMatchObject({ status: 404, code: 'not_found' });
    expect(await failure(client(app, 'b').conversations.items.create(conv.id, { items: [{ type: 'message', role: 'user', content: 'x' }] }))).toMatchObject({ status: 404, code: 'conversation_not_found' });
    const del = await raw(app, 'DELETE', `/v1/conversations/${conv.id}/items/${id}`);
    expect([del.status, del.allow, del.json['error'].code, del.json['error'].type]).toEqual([405, 'GET', 'method_not_allowed', 'invalid_request_error']);
    expect((await c.conversations.items.list(conv.id)).data).toHaveLength(2);
    // a response in progress owns the next turn: items wait for it
    const hang = await serveApp(() => ({ kind: 'hang' }), { openaiRoutes: true });
    const hc = client(hang);
    const busy = await hc.conversations.create({});
    await hc.responses.create({ model: 'support', input: 'x', conversation: busy.id, background: true });
    expect(await failure(hc.conversations.items.create(busy.id, { items: [{ type: 'message', role: 'user', content: 'late' }] }))).toMatchObject({ status: 409, code: 'conversation_locked' });
  });

  it('diff check: an item create takes a token from the caller\'s run-rate bucket (one per request), shared with response creates', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['ok'] }], { openaiRoutes: true, limits: { burst: 2, runsPerMinute: 1 } });
    const conv = await raw(app, 'POST', '/v1/conversations', {});
    const add = () => raw(app, 'POST', `/v1/conversations/${String(conv.json['id'])}/items`, { items: [{ type: 'message', role: 'user', content: 'x' }, { type: 'message', role: 'user', content: 'y' }] });
    expect((await add()).status).toBe(200);
    expect((await add()).status).toBe(200);
    const third = await fetch(`${app.base}/v1/conversations/${String(conv.json['id'])}/items`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ type: 'message', role: 'user', content: 'z' }] }) });
    expect([third.status, ((await third.json()) as { error: { code: string } }).error.code]).toEqual([429, 'rate_limit_exceeded']);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    // the same bucket: a response create is refused too, and the refused write added nothing
    expect((await raw(app, 'POST', '/v1/responses', { model: 'support', input: 'hi' })).status).toBe(429);
    expect((await raw(app, 'GET', `/v1/conversations/${String(conv.json['id'])}/items`)).json['data']).toHaveLength(4);
    // another caller has its own bucket
    expect((await fetch(`${app.base}/v1/conversations`, { method: 'POST', headers: { authorization: 'Bearer b', 'content-type': 'application/json' }, body: '{}' })).status).toBe(200);
  });

  it('other OpenAI routes: 501 unsupported_endpoint; a wrong method on an adapter route: 405 with Allow; GET /v1/models/{id}', async () => {
    const app = await serveApp([], { openaiRoutes: true });
    for (const [method, path] of [['POST', '/v1/chat/completions'], ['POST', '/v1/embeddings'], ['GET', '/v1/responses/run_00000000000000000000000000/input_items'], ['POST', '/v1/responses/input_tokens'], ['GET', '/v1/files'], ['POST', '/v1/files'], ['GET', '/v1/vector_stores/vs_1/files']] as const) {
      const r = await raw(app, method, path);
      expect([r.status, r.json['error'].code, r.json['error'].message], `${method} ${path}`).toEqual([501, 'unsupported_endpoint', 'This OpenAI endpoint is not implemented by this server.']);
    }
    for (const [method, path, allow] of [['PUT', '/v1/responses', 'POST'], ['PATCH', '/v1/responses/run_00000000000000000000000000', 'GET, DELETE'], ['GET', '/v1/responses/run_00000000000000000000000000/cancel', 'POST'], ['DELETE', '/v1/models', 'GET'], ['PUT', '/v1/conversations/sess_00000000000000000000000000', 'GET, POST, DELETE']] as const) {
      const r = await raw(app, method, path);
      expect([r.status, r.allow, r.json['error'].code], `${method} ${path}`).toEqual([405, allow, 'method_not_allowed']);
    }
    expect(await client(app).models.retrieve('support')).toMatchObject({ id: 'support', object: 'model', owned_by: 'steward' });
    expect(await failure(client(app).models.retrieve('nope'))).toMatchObject({ status: 404, code: 'model_not_found' });
    // a path that is neither OpenAI's nor serve's stays a plain 404
    expect((await raw(app, 'GET', '/v1/nothing-here')).status).toBe(404);
  });
});
