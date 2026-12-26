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
