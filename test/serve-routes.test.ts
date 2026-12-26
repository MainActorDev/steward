/** steward serve S2 chunk C (plan §6.2, D9, D11, D15, §13d): the native run API against a real server on port 0, a
 *  scripted streaming provider (gates, no sleeps) and scaled caps. */

import { describe, expect, it, afterEach } from 'vitest';
import { closeServeApps, serveApp as serve, sse, until } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

describe('run API (§6.2)', () => {
  it('POST /v1/runs wait → 200 with the run; GET answers it; another caller gets 404 on every id-bearing route (D9)', async () => {
    const { call } = await serve([{ kind: 'text', deltas: ['Hel', 'lo'] }]);
    const r = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'hi', mode: 'wait' });
    expect(r.status).toBe(200);
    expect(r.json['run']).toMatchObject({ agent: 'support', status: 'succeeded', answer: 'Hello', usage: { input: 11, output: 7 } });
    const id = r.json['run'].id as string;
    const sid = r.json['run'].sessionId as string;
    expect((await call('GET', `/v1/runs/${id}`)).json['run']).toMatchObject({ id, status: 'succeeded', answer: 'Hello' });
    for (const [method, path] of [['GET', `/v1/runs/${id}`], ['GET', `/v1/runs/${id}/wait`], ['GET', `/v1/runs/${id}/events`], ['POST', `/v1/runs/${id}/cancel`],
      ['GET', `/v1/sessions/${sid}`], ['GET', `/v1/sessions/${sid}/messages`], ['POST', `/v1/sessions/${sid}/runs`], ['DELETE', `/v1/sessions/${sid}`]] as const) {
      const o = await call(method, path, 'b', method === 'POST' && path.endsWith('/runs') ? { input: 'x', mode: 'wait' } : undefined);
      expect([o.status, o.json?.['code']], `${method} ${path}`).toEqual([404, 'NOT_FOUND']);
    }
    expect((await call('GET', '/v1/runs/run_doesnotexist')).status).toBe(404);
  });

  it('GET /v1/sessions: own sessions only, newest first, cursor pages, page size capped at 100, deleted ones gone', async () => {
    const { call } = await serve([{ kind: 'text', deltas: ['x'] }]);
    const ids: string[] = [];
    // newest first breaks ties in the same millisecond by id: let the clock move between creations
    const tick = async (): Promise<void> => { const t = Date.now(); await until(() => Date.now() > t); };
    for (let i = 0; i < 2; i++) { ids.push((await call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id); await tick(); }
    ids.push((await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'wait' })).json['run'].sessionId); // a stateless run's own session
    await call('POST', '/v1/sessions', 'b', { agent: 'support' });
    await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'wait', store: false }); // no session
    const p1 = await call('GET', '/v1/sessions?limit=2');
    expect([p1.status, p1.json['total'], p1.json['sessions'].map((x: { id: string }) => x.id)]).toEqual([200, 3, [ids[2], ids[1]]]);
    expect(p1.json['sessions'][0]).toMatchObject({ id: ids[2], agent: 'support' });
    const p2 = await call('GET', `/v1/sessions?limit=2&cursor=${encodeURIComponent(p1.json['nextCursor'])}`);
    expect([p2.json['sessions'].map((x: { id: string }) => x.id), p2.json['nextCursor']]).toEqual([[ids[0]], null]);
    expect((await call('GET', '/v1/sessions', 'b')).json['total']).toBe(1);
    expect((await call('DELETE', `/v1/sessions/${ids[1]}`)).status).toBe(204);
    expect((await call('GET', '/v1/sessions')).json['sessions'].map((x: { id: string }) => x.id)).toEqual([ids[2], ids[0]]);
    for (const q of ['limit=101', 'limit=0', 'limit=x', 'cursor=not-a-cursor']) expect((await call('GET', `/v1/sessions?${q}`)).status, q).toBe(400);
  });

  it('sessions: create, run in it, read its messages; a second run while one is active → 409 RUN_ACTIVE; delete', async () => {
    const g = gate();
    const { call } = await serve((n) => (n === 0 ? { kind: 'text', deltas: ['one'], gate: g.promise } : { kind: 'text', deltas: ['two'] }));
    const s = await call('POST', '/v1/sessions', 'a', { agent: 'support' });
    expect(s.status).toBe(201);
    const sid = s.json['session'].id as string;
    expect(sid).toMatch(/^sess_[0-9a-z]{26}$/);
    const bg = await call('POST', `/v1/sessions/${sid}/runs`, 'a', { input: 'first', mode: 'background' });
    expect(bg.status).toBe(202);
    expect(bg.headers.get('location')).toBe(`/v1/runs/${bg.json['run'].id}`);
    const busy = await call('POST', `/v1/sessions/${sid}/runs`, 'a', { input: 'second', mode: 'wait' });
    expect([busy.status, busy.json['code']]).toEqual([409, 'RUN_ACTIVE']);
    expect((await call('DELETE', `/v1/sessions/${sid}`)).status).toBe(409);
    g.open();
    expect((await call('GET', `/v1/runs/${bg.json['run'].id}/wait`)).json['run'].status).toBe('succeeded');
    const msgs = await call('GET', `/v1/sessions/${sid}/messages`);
    expect(msgs.json['messages'].map((x: { role: string; content: string }) => [x.role, x.content])).toEqual([['user', 'first'], ['assistant', 'one']]);
    expect((await call('DELETE', `/v1/sessions/${sid}`)).status).toBe(204);
    expect((await call('GET', `/v1/sessions/${sid}`)).status).toBe(404);
  });

  it('wait: at waitMs a stored run answers 202 + Location + Retry-After 1 and goes on; GET …/wait answers 200 with the current state', async () => {
    const g = gate();
    const { call } = await serve([{ kind: 'text', deltas: ['done'], gate: g.promise }]);
    const r = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'wait', waitMs: 30 });
    expect(r.status).toBe(202);
    expect(r.headers.get('retry-after')).toBe('1');
    expect(r.headers.get('location')).toBe(`/v1/runs/${r.json['run'].id}`);
    const w = await call('GET', `/v1/runs/${r.json['run'].id}/wait?timeoutMs=30`);
    expect([w.status, w.json['run'].status]).toEqual([200, 'running']);
    g.open();
    expect((await call('GET', `/v1/runs/${r.json['run'].id}/wait`)).json['run']).toMatchObject({ status: 'succeeded', answer: 'done' });
  });

  it('waitMs and timeoutMs above the cap are refused (VALIDATION), never silently held longer', async () => {
    const { call } = await serve([{ kind: 'text', deltas: ['x'] }], { waitMaxMs: 100 });
    expect((await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'wait', waitMs: 101 })).status).toBe(400);
    expect((await call('GET', '/v1/runs/run_x/wait?timeoutMs=101')).status).toBe(400);
  });

  it('stream: every delta live, SSE ids only at stored-row boundaries, run.end, then close; a re-join after an id replays exactly the rows after it', async () => {
    const { call } = await serve([{ kind: 'text', deltas: ['a', 'b', 'c'] }]);
    const r = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'stream' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    const blocks = sse(r.text);
    expect(blocks.filter((b) => b.event).map((b) => b.event)).toEqual(['run.start', 'text.delta', 'text.delta', 'text.delta', 'run.end']);
    const ids = blocks.filter((b) => b.id !== undefined).map((b) => b.id);
    expect(ids).toEqual(['1', '4', '5']);
    const runId = (blocks[0]!.data as { runId: string }).runId;
    // re-join from the stored rows (the run ended): after id 1 → the coalesced delta row and run.end
    const again = await call('GET', `/v1/runs/${runId}/events`, 'a', undefined, { 'last-event-id': '1' });
    const b2 = sse(again.text).filter((b) => b.event);
    expect(b2.map((b) => [b.id, b.event])).toEqual([['4', 'text.delta'], ['5', 'run.end']]);
    expect(b2[0]!.data).toMatchObject({ delta: 'abc' });
    expect(b2[1]!.data).toEqual({ run: { id: runId, status: 'succeeded', stopReason: 'answered' } });
    expect(sse((await call('GET', `/v1/runs/${runId}/events?after=4`)).text).filter((b) => b.event).map((b) => b.event)).toEqual(['run.end']);
  });

  it('cancel: 202 with the run; idempotent on a cancelled run; 409 RUN_FINISHED on a finished one', async () => {
    const { call } = await serve((n) => (n === 0 ? { kind: 'hang' } : { kind: 'text', deltas: ['x'] }));
    const bg = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
    const id = bg.json['run'].id as string;
    const c = await call('POST', `/v1/runs/${id}/cancel`);
    expect(c.status).toBe(202);
    expect((await call('GET', `/v1/runs/${id}/wait`)).json['run']).toMatchObject({ status: 'cancelled', stopReason: 'cancelled' });
    expect((await call('POST', `/v1/runs/${id}/cancel`)).status).toBe(202);
    const done = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'wait' });
    expect([(await call('POST', `/v1/runs/${done.json['run'].id}/cancel`)).status]).toEqual([409]);
  });

  it('review L3: cancel and resume take an empty body whatever its Content-Type (a curl -H application/json); a body route still refuses one', async () => {
    const { call } = await serve(() => ({ kind: 'hang' }));
    const json = { 'content-type': 'application/json' };
    const bg = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
    const id = bg.json['run'].id as string;
    const c = await call('POST', `/v1/runs/${id}/cancel`, 'a', undefined, json);
    expect(c.status).toBe(202);
    expect((await call('GET', `/v1/runs/${id}/wait`)).json['run'].status).toBe('cancelled');
    const r = await call('POST', `/v1/runs/${id}/resume`, 'a', undefined, json);
    expect([r.status, r.json['code']]).toEqual([409, 'RUN_FINISHED']);
    const empty = await call('POST', '/v1/runs', 'a', undefined, json);
    expect([empty.status, empty.json['code']]).toEqual([400, 'VALIDATION']);
  });

  it('store: false — refused with background (400); a wait answers the live answer; GET has none; metadata not kept', async () => {
    const { call } = await serve([{ kind: 'text', deltas: ['secret answer'] }]);
    const bad = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background', store: false });
    expect([bad.status, bad.json['code']]).toEqual([400, 'VALIDATION']);
    const u = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'wait', store: false, metadata: { note: 'm' } });
    expect(u.status).toBe(200);
    expect(u.json['run']).toMatchObject({ status: 'succeeded', answer: 'secret answer', sessionId: null, metadata: { note: 'm' } });
    const g = await call('GET', `/v1/runs/${u.json['run'].id}`);
    expect(g.json['run'].answer).toBeUndefined();
    expect(g.json['run'].metadata).toBeUndefined();
  });

  it('Idempotency-Key: a replay attaches (one provider call); the same key with another body → 422 IDEMPOTENCY_MISMATCH', async () => {
    const { call, provider } = await serve([{ kind: 'text', deltas: ['once'] }]);
    const body = { agent: 'support', input: 'x', mode: 'wait' };
    const a = await call('POST', '/v1/runs', 'a', body, { 'idempotency-key': 'k1' });
    const b = await call('POST', '/v1/runs', 'a', body, { 'idempotency-key': 'k1' });
    expect(b.json['run'].id).toBe(a.json['run'].id);
    expect(provider.callCount).toBe(1);
    const c = await call('POST', '/v1/runs', 'a', { ...body, input: 'y' }, { 'idempotency-key': 'k1' });
    expect([c.status, c.json['code']]).toEqual([422, 'IDEMPOTENCY_MISMATCH']);
  });

  it('validation: unknown agent → 404; a bad body → 400 with fixed text', async () => {
    const { call } = await serve([{ kind: 'text', deltas: ['x'] }]);
    expect((await call('POST', '/v1/runs', 'a', { agent: 'nope', input: 'x', mode: 'wait' })).status).toBe(404);
    const bad = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 42, mode: 'wait', PLANTEDkey: 1 });
    expect([bad.status, bad.json['code'], bad.json['detail']]).toEqual([400, 'VALIDATION', 'The request is not valid for this route.']);
    expect(bad.text).not.toContain('PLANTED');
  });

  it('review L3: attached replays hold no run slot: one key, 5 same bodies + 4 others (r6) → 200 ×5 and 422 ×4; a new run is still admitted', async () => {
    const g = gate();
    const { call, limits } = await serve((n) => (n === 0 ? { kind: 'text', deltas: ['once'], gate: g.promise } : { kind: 'text', deltas: ['other'] }),
      { limits: { burst: 100, runsPerMinute: 600, concurrentPerCaller: 4, waitersPerCaller: 20 } });
    const body = { agent: 'support', input: 'x', mode: 'wait' };
    const first = call('POST', '/v1/runs', 'a', body, { 'idempotency-key': 'k1' });
    await until(() => limits.counts().runs === 1 && limits.counts().waiters === 1);
    const same = [first, ...Array.from({ length: 4 }, () => call('POST', '/v1/runs', 'a', body, { 'idempotency-key': 'k1' }))];
    await until(() => limits.counts().waiters === 5);
    expect(limits.counts().runs).toBe(1); // the four attached replays parked without a run slot
    const others = await Promise.all(Array.from({ length: 4 }, (_, i) => call('POST', '/v1/runs', 'a', { ...body, input: `diff ${i}` }, { 'idempotency-key': 'k1' })));
    expect(others.map((r) => [r.status, r.json['code']])).toEqual(Array.from({ length: 4 }, () => [422, 'IDEMPOTENCY_MISMATCH']));
    const fresh = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'new', mode: 'background' });
    expect(fresh.status).toBe(202);
    g.open();
    const done = await Promise.all(same);
    expect(done.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(new Set(done.map((r) => r.json['run'].id)).size).toBe(1);
  });

  describe('limits before any store work (D15, r3 M4)', () => {
    it('run rate: past the burst → 429 RATE_LIMITED with Retry-After; concurrency per caller → 429 SERVE_BUSY', async () => {
      const g = gate();
      const { call } = await serve([{ kind: 'text', deltas: ['x'], gate: g.promise }], { limits: { burst: 2, runsPerMinute: 60, concurrentPerCaller: 1 } });
      const a = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
      expect(a.status).toBe(202);
      const busy = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
      expect([busy.status, busy.json['code'], busy.headers.get('retry-after')]).toEqual([429, 'SERVE_BUSY', '1']);
      const rate = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
      expect([rate.status, rate.json['code']]).toEqual([429, 'RATE_LIMITED']);
      expect(Number(rate.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      expect((await call('POST', '/v1/runs', 'b', { agent: 'support', input: 'x', mode: 'background' })).status).toBe(202); // per caller
      g.open();
    });

    it('the 2nd waiter of a caller with waitersPerCaller 1 is refused before any store read; a closed waiter frees its slot', async () => {
      const g = gate();
      let reads = 0;
      const { call, base, limits } = await serve([{ kind: 'text', deltas: ['x'], gate: g.promise }], { limits: { waitersPerCaller: 1 }, storeSpy: (s) => { const get = s.getRun.bind(s); s.getRun = async (id) => { reads += 1; return get(id); }; } });
      const bg = await call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
      const id = bg.json['run'].id as string;
      const ac = new AbortController();
      const parked = fetch(`${base}/v1/runs/${id}/wait?timeoutMs=5000`, { headers: { authorization: 'Bearer a' }, signal: ac.signal }).catch(() => null);
      await until(() => limits.counts().waiters === 1); // the first waiter is parked
      const before = reads;
      const second = await call('GET', `/v1/runs/${id}/wait?timeoutMs=10`);
      expect([second.status, second.json['code']]).toEqual([429, 'SERVE_BUSY']);
      expect(reads).toBe(before); // refused before reading the run
      ac.abort();
      await parked;
      let freed = false;
      for (let i = 0; i < 100 && !freed; i++) { freed = (await call('GET', `/v1/runs/${id}/wait?timeoutMs=1`)).status === 200; }
      expect(freed).toBe(true);
      g.open();
    });
  });
});
