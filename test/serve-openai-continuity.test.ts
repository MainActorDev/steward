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

  it('review L3: POST /v1/responses/{id}/cancel with Content-Type: application/json and no body cancels', async () => {
    const app = await serveApp(() => ({ kind: 'hang' }), { openaiRoutes: true });
    const bg = await client(app).responses.create({ model: 'support', input: 'x', background: true });
    const res = await fetch(`${app.base}/v1/responses/${bg.id}/cancel`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe('cancelled');
    // a malformed JSON body is still refused, in OpenAI's shape
    const bad = await fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: '{"model":' });
    expect([bad.status, ((await bad.json()) as { error: { code: string } }).error.code]).toEqual([400, 'invalid_request']);
    const poisoned = await fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: '{"model":"support","input":"x","__proto__":{"admin":true}}' });
    // refused by the body parser itself (prototype poisoning), before any route sees it
    expect([poisoned.status, ((await poisoned.json()) as { error: { code: string; param: unknown } }).error]).toMatchObject([400, { code: 'invalid_request', param: null }]);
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

describe('conversations (session aliases)', () => {
  it('create with items, run responses in it, retrieve, and list its items (order, limit, after)', async () => {
    const app = await serveApp((n) => ({ kind: 'text', deltas: [`answer ${n + 1}`] }), { openaiRoutes: true });
    const c = client(app);
    const conv = await c.conversations.create({ items: [{ type: 'message', role: 'user', content: 'seeded question' }, { type: 'message', role: 'assistant', content: 'seeded answer' }] });
    expect(conv.id).toMatch(/^sess_[0-9a-z]{26}$/);
    expect([conv.object, typeof conv.created_at, conv.metadata]).toEqual(['conversation', 'number', {}]);
    const r1 = await c.responses.create({ model: 'support', input: 'one', conversation: conv.id });
    expect(r1.conversation?.id).toBe(conv.id);
    expect(app.provider.seen[0]!.filter((m) => m.role !== 'system').map((m) => m.content)).toEqual(['seeded question', 'seeded answer', 'one']);
    await c.responses.create({ model: 'support', input: 'two', conversation: { id: conv.id } });
    expect(await c.conversations.retrieve(conv.id)).toEqual(conv);
    const texts = (items: Array<{ type: string; role?: string; content?: Array<{ type: string; text?: string }> }>) => items.map((i) => `${i.role}:${i.content![0]!.type}:${i.content![0]!.text}`);
    const all = await c.conversations.items.list(conv.id, { order: 'asc' });
    expect(texts(all.data as never)).toEqual(['user:input_text:seeded question', 'assistant:output_text:seeded answer', 'user:input_text:one', 'assistant:output_text:answer 1', 'user:input_text:two', 'assistant:output_text:answer 2']);
    const desc = await c.conversations.items.list(conv.id, { limit: 2 });
    expect(texts(desc.data as never)).toEqual(['assistant:output_text:answer 2', 'user:input_text:two']);
    expect(desc.has_more).toBe(true);
    const next = await c.conversations.items.list(conv.id, { limit: 2, after: desc.data[1]!.id! });
    expect(texts(next.data as never)).toEqual(['assistant:output_text:answer 1', 'user:input_text:one']);
    // the official client pages through on its own
    const seen: string[] = [];
    for await (const it of c.conversations.items.list(conv.id, { limit: 4, order: 'asc' })) seen.push(it.id!);
    expect(seen).toEqual(all.data.map((i) => i.id));
  });

  it('another caller\'s or an unknown conversation: 404 conversation_not_found, for the routes and the conversation parameter', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['x'] }], { openaiRoutes: true });
    const conv = await client(app).conversations.create({});
    const b = client(app, 'b');
    expect(await failure(b.conversations.retrieve(conv.id))).toMatchObject({ status: 404, code: 'conversation_not_found' });
    expect(await failure(b.conversations.items.list(conv.id))).toMatchObject({ status: 404, code: 'conversation_not_found' });
    expect(await failure(b.responses.create({ model: 'support', input: 'x', conversation: conv.id }))).toEqual({ cls: 'NotFoundError', status: 404, code: 'conversation_not_found', param: 'conversation' });
    expect(await failure(client(app).responses.create({ model: 'support', input: 'x', conversation: 'sess_00000000000000000000000000' }))).toMatchObject({ status: 404, code: 'conversation_not_found' });
    expect(app.provider.callCount).toBe(0);
  });

  it('a native session is a conversation too; store: false in a conversation uses its history in memory only', async () => {
    const app = await serveApp((n) => ({ kind: 'text', deltas: [`a${n}`] }), { openaiRoutes: true });
    const native = await app.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'native q', mode: 'wait' });
    const sid = native.json['run'].sessionId as string;
    const r = await client(app).responses.create({ model: 'support', input: 'private', conversation: sid, store: false });
    expect(app.provider.seen[1]!.filter((m) => m.role !== 'system').map((m) => m.content)).toEqual(['native q', 'a0', 'private']);
    expect(r.conversation).toBeNull();
    expect((await app.sessions.sessionMessages(sid)).map((m) => m.content)).toEqual(['native q', 'a0']);
  });

  it('metadata: kept on create, returned on GET, replaced by POST /v1/conversations/{id}; OpenAI\'s limits exactly (16 pairs, key 64, value 512)', async () => {
    const app = await serveApp([], { openaiRoutes: true });
    const c = client(app);
    const conv = await c.conversations.create({ metadata: { topic: 'billing', tier: 'gold' } });
    expect(conv.metadata).toEqual({ topic: 'billing', tier: 'gold' });
    expect((await c.conversations.retrieve(conv.id)).metadata).toEqual({ topic: 'billing', tier: 'gold' });
    const up = await c.conversations.update(conv.id, { metadata: { topic: 'refunds' } });
    expect([up.id, up.metadata]).toEqual([conv.id, { topic: 'refunds' }]);
    expect((await c.conversations.retrieve(conv.id)).metadata).toEqual({ topic: 'refunds' });
    // the edges OpenAI sets: 16 pairs, keys up to 64 characters, values up to 512
    const max = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`k${String(i).padStart(2, '0')}${'x'.repeat(61)}`, 'v'.repeat(512)]));
    expect(Object.keys(max)[0]!.length).toBe(64);
    expect((await c.conversations.create({ metadata: max })).metadata).toEqual(max);
    const bad: Array<Record<string, unknown>> = [
      { ...max, extra: 'one too many' },
      { ['k'.repeat(65)]: 'v' },
      { k: 'v'.repeat(513) },
      { k: 7 },
      { k: null },
    ];
    for (const m of bad) {
      expect(await failure(c.conversations.create({ metadata: m as Record<string, string> })), JSON.stringify(m).slice(0, 40)).toMatchObject({ status: 400, code: 'invalid_request', param: 'metadata' });
      expect(await failure(c.conversations.update(conv.id, { metadata: m as Record<string, string> }))).toMatchObject({ status: 400, code: 'invalid_request', param: 'metadata' });
    }
    expect((await c.conversations.retrieve(conv.id)).metadata).toEqual({ topic: 'refunds' }); // a refused update changes nothing
    expect(await failure(client(app, 'b').conversations.update(conv.id, { metadata: {} }))).toMatchObject({ status: 404, code: 'conversation_not_found' });
    expect(await failure(c.conversations.create({ metadata: {}, other: 1 } as never))).toMatchObject({ status: 400, code: 'unknown_parameter', param: 'other' });
    expect(await failure(c.conversations.update(conv.id, { metadata: {}, other: 1 } as never))).toMatchObject({ status: 400, code: 'unknown_parameter', param: 'other' });
  });
});

describe('background + stream, resumed with starting_after', () => {
  type Ev = { type: string; sequence_number: number; delta?: string; text?: string; response?: { id: string; status: string } };
  const collect = async (st: AsyncIterable<unknown>): Promise<Ev[]> => { const out: Ev[] = []; for await (const e of st) out.push(e as Ev); return out; };
  const shape = (ev: Ev[]) => ev.map((e) => [e.sequence_number, e.type, e.delta ?? e.text ?? e.response?.status ?? null]);

  it('a background stream carries the p3 events; any resume point replays exactly the rest, same numbers, same text', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['Hel', 'lo ', 'there'] }], { openaiRoutes: true });
    const c = client(app);
    const all = await collect(await c.responses.create({ model: 'support', input: 'x', background: true, stream: true }));
    expect(all.map((e) => e.sequence_number)).toEqual(all.map((_, i) => i));
    expect(all[0]!.type).toBe('response.created');
    expect(all.at(-1)!.type).toBe('response.completed');
    expect(all.filter((e) => e.type === 'response.output_text.delta').map((e) => e.delta).join('')).toBe('Hello there');
    const id = all[0]!.response!.id;
    for (const i of [-1, 0, 1, 2, 3, all.length - 2]) {
      const rest = await collect(await c.responses.retrieve(id, { stream: true, ...(i >= 0 ? { starting_after: i } : {}) }));
      expect(shape(rest), `starting_after ${i}`).toEqual(shape(all.slice(i + 1)));
    }
  });

  it('a stream dropped while the run goes on is resumed from its last sequence number and sees the run to its end', async () => {
    const g = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['late ', 'answer'], gate: g.promise }], { openaiRoutes: true });
    const c = client(app);
    const ac = new AbortController();
    const first: Ev[] = [];
    for await (const e of await c.responses.create({ model: 'support', input: 'x', background: true, stream: true }, { signal: ac.signal })) {
      first.push(e as Ev);
      if ((e as Ev).type === 'response.in_progress') break;
    }
    ac.abort();
    const id = first[0]!.response!.id;
    expect(app.m.isLive(id)).toBe(true); // a background run outlives its stream
    const resumed = c.responses.retrieve(id, { stream: true, starting_after: first.at(-1)!.sequence_number }).then(collect);
    g.open();
    const rest = await resumed;
    expect(rest[0]!.sequence_number).toBe(first.at(-1)!.sequence_number + 1);
    expect(rest.map((e) => e.type)).toEqual(['response.output_item.added', 'response.content_part.added', 'response.output_text.delta', 'response.output_text.done', 'response.content_part.done', 'response.output_item.done', 'response.completed']);
    expect(rest.find((e) => e.type === 'response.output_text.done')!.text).toBe('late answer');
  });

  it('a background stream on a live run receives each stored row before the run ends (the model held after its first delta)', async () => {
    const hold = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['first ', 'second'], midGate: hold.promise }], { openaiRoutes: true });
    const ev: Ev[] = [];
    let heldWhenFirstArrived = false;
    for await (const e of await client(app).responses.create({ model: 'support', input: 'x', background: true, stream: true })) {
      ev.push(e as Ev);
      if ((e as Ev).type === 'response.output_text.delta' && ev.filter((x) => x.type === 'response.output_text.delta').length === 1) {
        heldWhenFirstArrived = app.m.isLive(ev[0]!.response!.id) && app.provider.callCount === 1;
        expect((e as Ev).delta).toBe('first ');
        hold.open(); // the model goes on only after the first row reached the client
      }
    }
    expect(heldWhenFirstArrived).toBe(true);
    expect(ev.filter((e) => e.type === 'response.output_text.delta').map((e) => e.delta)).toEqual(['first ', 'second']);
    expect(ev.at(-1)!.type).toBe('response.completed');
  });

  it('only a response created with background and stream streams again on GET (OpenAI: "You can\'t stream a response later if it was created without streaming"); another caller gets 404; starting_after must be a whole number', async () => {
    const app = await serveApp((n) => ({ kind: 'text', deltas: [`a${n}`] }), { openaiRoutes: true });
    const c = client(app);
    const plain = await c.responses.create({ model: 'support', input: 'x' });
    expect(await failure(c.responses.retrieve(plain.id, { stream: true }))).toMatchObject({ status: 400, code: 'invalid_request', param: 'stream' });
    const quiet = await c.responses.create({ model: 'support', input: 'q', background: true }); // background, no stream
    await until(() => !app.m.isLive(quiet.id));
    expect(await failure(c.responses.retrieve(quiet.id, { stream: true }))).toMatchObject({ status: 400, code: 'invalid_request', param: 'stream' });
    const fg = await (async () => { let id = ''; for await (const e of await c.responses.create({ model: 'support', input: 'f', stream: true })) if ((e as Ev).type === 'response.created') id = (e as Ev).response!.id; return id; })();
    expect(await failure(c.responses.retrieve(fg, { stream: true }))).toMatchObject({ status: 400, param: 'stream' });
    let bgId = '';
    for await (const e of await c.responses.create({ model: 'support', input: 'y', background: true, stream: true })) if ((e as Ev).type === 'response.created') bgId = (e as Ev).response!.id;
    const bg = { id: bgId };
    expect(await failure(client(app, 'b').responses.retrieve(bg.id, { stream: true }))).toMatchObject({ status: 404, code: 'not_found' });
    const raw = await fetch(`${app.base}/v1/responses/${bg.id}?stream=true&starting_after=x`, { headers: { authorization: 'Bearer a' } });
    expect([raw.status, ((await raw.json()) as { error: { param: string } }).error.param]).toEqual([400, 'starting_after']);
  });
});

