/** steward serve S2 chunk C (plan §6.2a holding routes, r4 N1, p8): scaled holds on a real server on port 0. */

import { describe, expect, it, afterEach } from 'vitest';
import { closeServeApps, serveApp, until } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

const body = { agent: 'support', input: 'x', mode: 'wait' } as const;

describe('§6.2a holding routes', () => {
  it('an unstored wait holds past the stored-wait cap and answers 200 with the answer (never 202)', async () => {
    const g = gate();
    const { call, limits } = await serveApp([{ kind: 'text', deltas: ['late'], gate: g.promise }], { waitMaxMs: 20, holdMaxMs: 5_000 });
    const p = call('POST', '/v1/runs', 'a', { ...body, store: false });
    await until(() => limits.counts().waiters === 1);
    const t0 = Date.now();
    await until(() => Date.now() - t0 > 60); // well past the 20 ms stored-wait cap
    g.open();
    const r = await p;
    expect([r.status, r.json['run'].status, r.json['run'].answer]).toEqual([200, 'succeeded', 'late']);
  });

  it('an unstored wait stops on its wall clamped to the hold maximum: 200, failed (the loop code BUDGET_EXCEEDED)', async () => {
    const { call } = await serveApp([{ kind: 'hang' }], { holdMaxMs: 150, agent: { budget: { wallMs: 60_000 } } });
    const t0 = Date.now();
    const r = await call('POST', '/v1/runs', 'a', { ...body, store: false });
    expect([r.status, r.json['run'].status, r.json['run'].error?.code]).toEqual([200, 'failed', 'BUDGET_EXCEEDED']);
    expect(Date.now() - t0).toBeLessThan(3_000);
  });

  it('an unstored hold raises its socket timeout above the server idle timeout (p8 scaled: 300 ms hold, 100 ms idle)', async () => {
    const g = gate();
    const { call, limits } = await serveApp([{ kind: 'text', deltas: ['kept'], gate: g.promise }], { holdMaxMs: 5_000, http: { connectionTimeoutMs: 100 } });
    const p = call('POST', '/v1/runs', 'a', { ...body, store: false });
    await until(() => limits.counts().waiters === 1);
    const t0 = Date.now();
    await until(() => Date.now() - t0 > 300);
    g.open();
    const r = await p;
    expect([r.status, r.json['run'].answer]).toEqual([200, 'kept']);
  });

  it('a keyless holding create whose client disconnects before the answer cancels its run', async () => {
    const { call, base, limits, store } = await serveApp([{ kind: 'hang' }]);
    const ac = new AbortController();
    const p = fetch(`${base}/v1/runs`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal }).catch(() => null);
    await until(() => limits.counts().waiters === 1);
    ac.abort();
    await p;
    await until(async () => (await store.listRuns('key:aaaaaaaaaaaaaaaa', { limit: 5 })).runs.some((x) => x.status === 'cancelled'));
    const runs = (await store.listRuns('key:aaaaaaaaaaaaaaaa', { limit: 5 })).runs;
    expect(runs.map((x) => x.status)).toEqual(['cancelled']);
    void call;
  });

  it('with an Idempotency-Key a dropped hold keeps its run and the retry attaches to it (one provider call)', async () => {
    const g = gate();
    const { call, base, limits, provider } = await serveApp([{ kind: 'text', deltas: ['once'], gate: g.promise }]);
    const ac = new AbortController();
    const headers = { authorization: 'Bearer a', 'content-type': 'application/json', 'idempotency-key': 'retry-1' };
    const p = fetch(`${base}/v1/runs`, { method: 'POST', headers, body: JSON.stringify(body), signal: ac.signal }).catch(() => null);
    await until(() => limits.counts().waiters === 1);
    ac.abort();
    await p;
    await until(() => limits.counts().waiters === 0);
    const retry = call('POST', '/v1/runs', 'a', body, { 'idempotency-key': 'retry-1' });
    await until(() => limits.counts().waiters === 1);
    g.open();
    const r = await retry;
    expect([r.status, r.json['run'].status, r.json['run'].answer]).toEqual([200, 'succeeded', 'once']);
    expect(provider.callCount).toBe(1);
  });

  it('storm: a cut keyless hold retried with the same body logs one warning per caller per minute (key id, no body)', async () => {
    const { base, limits, logs } = await serveApp([{ kind: 'hang' }]);
    const cut = async (input: string) => {
      const ac = new AbortController();
      const p = fetch(`${base}/v1/runs`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify({ ...body, input }), signal: ac.signal }).catch(() => null);
      await until(() => limits.counts().waiters === 1);
      ac.abort();
      await p;
      await until(() => limits.counts().waiters === 0);
    };
    await cut('PLANTED-body');
    expect(logs.filter((l) => l.includes('cut before its answer'))).toHaveLength(0);
    await cut('PLANTED-other'); // another body: not a retry
    expect(logs.filter((l) => l.includes('cut before its answer'))).toHaveLength(0);
    await cut('PLANTED-body');
    await cut('PLANTED-body');
    const warn = logs.filter((l) => l.includes('cut before its answer'));
    expect(warn).toHaveLength(1);
    expect(warn[0]).toBe('serve: a long call from caller aaaaaaaaaaaaaaaa was cut before its answer and retried with the same body; a proxy idle timeout below the hold (nginx defaults to 60 s) or a client timeout is the usual cause; send Idempotency-Key to avoid paying twice');
    expect(logs.join('\n')).not.toContain('PLANTED');
  });

  it('a stored wait that already answered 202 is not tied to its connection: the run goes on', async () => {
    const g = gate();
    const { call } = await serveApp([{ kind: 'text', deltas: ['after'], gate: g.promise }]);
    const r = await call('POST', '/v1/runs', 'a', { ...body, waitMs: 10 });
    expect(r.status).toBe(202);
    g.open();
    expect((await call('GET', `/v1/runs/${r.json['run'].id}/wait`)).json['run']).toMatchObject({ status: 'succeeded', answer: 'after' });
  });
});
