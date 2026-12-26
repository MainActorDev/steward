/** steward serve S3 code review M1: a cancelled run keeps the text it produced, as the hold cut does. A background
 *  response, a plain stream and a background stream cancelled mid-output, a native run cancelled mid-output and an
 *  interrupted run cancelled later: the cancel answer, `GET /v1/responses/{id}`, `GET /v1/runs/{id}` and the stored
 *  `text.delta` rows joined all carry the same partial text. Real serve app (port 0), the official `openai` client. */

import { describe, expect, it, afterEach } from 'vitest';
import OpenAI from 'openai';
import { closeServeApps, serveApp, until, type ServeApp } from './helpers/serve-app.ts';

afterEach(closeServeApps);

const client = (app: ServeApp) => new OpenAI({ apiKey: 'a', baseURL: `${app.base}/v1`, maxRetries: 0 });
type Ev = { type: string; sequence_number: number; delta?: string; response?: { id: string; status: string; output: Array<{ content?: Array<{ text: string }> }> } };

/** a model that sends two deltas, then hangs until the run is cancelled */
const held = () => serveApp(() => ({ kind: 'text', deltas: ['partial ', 'text '], midGate: new Promise<void>(() => {}), midGateAt: 1 }), { openaiRoutes: true });

async function storedText(app: ServeApp, id: string): Promise<string> {
  return (await app.store.readEvents(id, 0, 1_000)).filter((e) => e.type === 'text.delta').map((e) => String((e.data as { delta?: unknown }).delta ?? '')).join('');
}
async function bothDeltasStored(app: ServeApp, id: string): Promise<void> {
  await until(async () => (await storedText(app, id)) === 'partial text ', 5_000);
}
const textOf = (r: unknown): string => (r as { output: Array<{ content?: Array<{ text: string }> }> }).output.flatMap((o) => o.content ?? []).map((p) => p.text).join('');

describe('review M5: a replay never answers an unstored answer that is no longer held as a completed empty one', () => {
  const keyed = (app: ServeApp, key: string, body: Record<string, unknown>) => fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) });
  const native = (app: ServeApp, key: string, body: Record<string, unknown>) => fetch(`${app.base}/v1/runs`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) });

  it('store: false, replayed after a restart: 409 idempotency_answer_unavailable (adapter) and RUN_ANSWER_UNAVAILABLE (native); the same process replays the text', async () => {
    const a = await serveApp(() => ({ kind: 'text', deltas: ['the answer'] }), { openaiRoutes: true });
    const first = await (await keyed(a, 'k-unstored', { model: 'support', input: 'x', store: false })).json() as Record<string, unknown>;
    expect(textOf(first)).toBe('the answer');
    const same = await (await keyed(a, 'k-unstored', { model: 'support', input: 'x', store: false })).json() as Record<string, unknown>;
    expect([same['id'], textOf(same)]).toEqual([first['id'], 'the answer']);
    const n1 = await (await native(a, 'k-native', { agent: 'support', input: 'x', mode: 'wait', store: false })).json() as { run: { answer: string } };
    expect(n1.run.answer).toBe('the answer');
    // the process goes away: a new one on the same store holds no unstored answer
    const b = await serveApp(() => ({ kind: 'text', deltas: ['never'] }), { openaiRoutes: true, reuse: { store: a.store, sessions: a.sessions } });
    const r = await keyed(b, 'k-unstored', { model: 'support', input: 'x', store: false });
    const body = await r.json() as { error: { code: string; type: string; message: string; param: unknown } };
    expect([r.status, body.error.code, body.error.type, body.error.param]).toEqual([409, 'idempotency_answer_unavailable', 'invalid_request_error', null]);
    expect(body.error.message).toBe('The answer of this store: false request is not kept, so it cannot be replayed; retry without the Idempotency-Key (or with a new one).');
    const n = await native(b, 'k-native', { agent: 'support', input: 'x', mode: 'wait', store: false });
    const nb = await n.json() as { code: string; detail: string };
    expect([n.status, nb.code]).toEqual([409, 'RUN_ANSWER_UNAVAILABLE']);
    expect(nb.detail).toBe('The answer of this unstored run is not kept, so it cannot be replayed; retry without the Idempotency-Key (or with a new one).');
    expect(b.provider.seen.length).toBe(0);
  });

  it('a keyed create cut at the hold maximum replays its partial text (stored: always; unstored: while held, then 409)', async () => {
    const hold = () => ({ kind: 'text' as const, deltas: ['partial ', 'never'], midGate: new Promise<void>(() => {}) });
    const a = await serveApp(hold, { openaiRoutes: true, holdMaxMs: 300 });
    for (const store of [true, false]) {
      const key = `k-hold-${String(store)}`;
      const first = await (await keyed(a, key, { model: 'support', input: 'x', store })).json() as Record<string, unknown>;
      expect([first['status'], textOf(first)]).toEqual(['incomplete', 'partial ']);
      const again = await (await keyed(a, key, { model: 'support', input: 'x', store })).json() as Record<string, unknown>;
      expect([again['id'], again['status'], textOf(again)]).toEqual([first['id'], 'incomplete', 'partial ']);
    }
    const b = await serveApp(hold, { openaiRoutes: true, holdMaxMs: 300, reuse: { store: a.store, sessions: a.sessions } });
    const stored = await (await keyed(b, 'k-hold-true', { model: 'support', input: 'x', store: true })).json() as Record<string, unknown>;
    expect([stored['status'], textOf(stored)]).toEqual(['incomplete', 'partial ']);
    expect((await keyed(b, 'k-hold-false', { model: 'support', input: 'x', store: false })).status).toBe(409);
  });
});

describe('review M1: cancel keeps the output so far', () => {
  it('a background response: the cancel answer, GET, the native run and the stored rows agree', async () => {
    const app = await held();
    const c = client(app);
    const bg = await c.responses.create({ model: 'support', input: 'x', background: true });
    await bothDeltasStored(app, bg.id);
    const cancelled = await c.responses.cancel(bg.id);
    // (the client adds output_text on create and retrieve only)
    expect([cancelled.status, textOf(cancelled)]).toEqual(['cancelled', 'partial text ']);
    expect(cancelled.output[0]).toMatchObject({ type: 'message', status: 'incomplete' });
    expect((await c.responses.retrieve(bg.id)).output_text).toBe('partial text ');
    const native = await app.call('GET', `/v1/runs/${bg.id}`);
    expect([native.json['run'].status, native.json['run'].answer]).toEqual(['cancelled', 'partial text ']);
    expect(await storedText(app, bg.id)).toBe('partial text ');
  });

  for (const background of [false, true]) {
    it(`a ${background ? 'background' : 'plain'} stream cancelled mid-output ends with response.incomplete carrying the text it streamed`, async () => {
      const app = await held();
      const c = client(app);
      const ev: Ev[] = [];
      let sent = false;
      for await (const e of await c.responses.create({ model: 'support', input: 'x', stream: true, ...(background ? { background: true } : {}) })) {
        ev.push(e as Ev);
        if (!sent && ev.filter((x) => x.type === 'response.output_text.delta').map((x) => x.delta).join('') === 'partial text ') {
          sent = true;
          const id = ev[0]!.response!.id;
          await bothDeltasStored(app, id);
          await c.responses.cancel(id);
        }
      }
      const last = ev.at(-1)!;
      expect([last.type, last.response!.status, textOf(last.response!)]).toEqual(['response.incomplete', 'cancelled', 'partial text ']);
      const id = ev[0]!.response!.id;
      expect((await c.responses.retrieve(id)).output_text).toBe('partial text ');
      expect((await app.call('GET', `/v1/runs/${id}`)).json['run'].answer).toBe('partial text ');
    });
  }

  it('a native background run cancelled mid-output: the cancel answer and the run carry the text', async () => {
    const app = await held();
    const r = await app.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
    const id = r.json['run'].id as string;
    await bothDeltasStored(app, id);
    await app.call('POST', `/v1/runs/${id}/cancel`);
    const w = await app.call('GET', `/v1/runs/${id}/wait?timeoutMs=5000`);
    expect([w.json['run'].status, w.json['run'].answer]).toEqual(['cancelled', 'partial text ']);
  });

  it('an interrupted run (its process gone) cancelled later keeps the text of its stored rows', async () => {
    const app = await held();
    const c = client(app);
    const bg = await c.responses.create({ model: 'support', input: 'x', background: true });
    await bothDeltasStored(app, bg.id);
    // the process goes away under the run: a stored run ends interrupted, its rows stay
    await app.m.abortAll();
    await until(async () => (await app.store.getRun(bg.id))?.status === 'interrupted');
    // a second stored row (the coalescer joined the two deltas into one): the text is every row, in order
    const seq = await app.store.lastEventSeq(bg.id);
    await app.store.appendEvents(bg.id, [{ seq: seq + 1, type: 'text.delta', data: { delta: 'more' }, at: Date.now() }]);
    expect(textOf(await c.responses.cancel(bg.id))).toBe('partial text more');
    expect((await app.call('GET', `/v1/runs/${bg.id}`)).json['run']).toMatchObject({ status: 'cancelled', answer: 'partial text more' });
  });
});
