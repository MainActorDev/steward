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
