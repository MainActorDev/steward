/** steward serve S4 (owner ruling after the S4 review: the ~55 s overspend window between a key crossing its hard limit
 *  and the next re-check). Serve keeps local accounting, as budget proxies do: the authorize answer carries the key's
 *  hard limit and the spend it counts (`hardUsd - spentUsd` remains); serve adds the priced cost of each finished model
 *  call of that key's runs to a local counter since that answer. Once answer spend + local spend reaches the hard limit,
 *  the next model call is denied (`BUDGET_EXCEEDED`, as the in-run guard) and new runs are refused (429, `Retry-After`
 *  to the period end), without waiting for the TTL. A newer answer resets the counter. The same for the project's hard
 *  limit (the authorize answer's `budget`, or the exporter's guard, whichever is newer). Unpriced calls can't be
 *  counted. */

import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { AUTH_ACTIVE_TTL_MS, consoleAuth } from '../src/serve/auth.ts';
import { budgetHooksFor, keyGuardFor, ServeLimits } from '../src/serve/limits.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';
import { ToolRegistry } from '../src/tools.ts';
import { closeServeApps, serveApp } from './helpers/serve-app.ts';

afterEach(closeServeApps);

const KEY_ID = '0123456789abcdef';
const TOKEN = `stw_${KEY_ID}_${'PLANTEDserveKEY'.padEnd(43, 'x')}`;
const INGEST = `stw_aaaaaaaaaaaaaaaa_${'y'.repeat(43)}`;
const START = '2027-03-01T00:00:00.000Z';
const END = '2027-04-01T00:00:00.000Z';
type Block = { state: 'none' | 'ok' | 'soft' | 'hard'; spentUsd: number; hardUsd: number | null; refusedUntil?: string };
const full = (b: Block) => ({ allSpentUsd: b.spentUsd, softUsd: null, periodStart: START, periodEnd: END, ...b });

const servers: http.Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }))); });

/** a fake Console over real HTTP: `key` and `project` decide the authorize answer's blocks; requests are counted */
async function fakeConsole(key: Block, project: Block | null = null) {
  const f = { key, project, calls: 0, url: '' };
  const s = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      f.calls += 1;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        active: true, projectId: 'p', keyId: KEY_ID, budget: f.project === null ? null : full(f.project), keyBudget: full(f.key), limits: {},
      }));
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  f.url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  return f;
}

function clock(t = Date.parse('2027-03-10T00:00:00Z')) { return { now: () => t, advance: (ms: number) => { t += ms; } }; }
const ctx = (traceId: string) => ({ projectId: 'p', traceId, runId: traceId, spanId: 's', hop: 1 }) as never;
const modelEnd = (traceId: string, usd: number | null, priced = usd !== null): StewardEvent => ({
  v: 1, ts: 0, projectId: 'p', type: 'model.end', name: 'model.call', hop: 1, requestedModel: 'm', status: 'ok', ms: 1,
  cost: { usd, priced }, traceId, spanId: 's', runId: traceId,
}) as StewardEvent;

async function setup(key: Block, project: Block | null = null) {
  const f = await fakeConsole(key, project);
  const c = clock();
  const auth = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 0, now: c.now, timeoutMs: 2_000 });
  const limits = new ServeLimits({ concurrentPerCaller: 16 }, c.now);
  const callers = new Map<string, string>();
  const callerOf = (t: string) => callers.get(t) ?? null;
  const guard = keyGuardFor(limits, auth, callerOf)!;
  const observe = limits.costObserver(callerOf);
  const admit = async (traceId: string, caller?: string) => {
    const a = await auth.authenticate(`Bearer ${TOKEN}`);
    if (!a.ok) throw new Error('not admitted');
    const refused = limits.checkBudget(a.principal);
    if (refused) return refused;
    const id = caller ?? a.principal.id;
    const slot = limits.acquireRun(id, a.principal.limits);
    if (!slot.ok) throw new Error('busy');
    limits.rememberToken(id, TOKEN);
    callers.set(traceId, id);
    return slot;
  };
  /** one model call of the run: the guard's decision, then (when allowed) its finished cost */
  const modelCall = async (traceId: string, usd: number | null) => {
    const d = await guard.beforeModelCall!(ctx(traceId), {} as never);
    if (d.action === 'allow') observe(modelEnd(traceId, usd));
    return d;
  };
  return { f, c, limits, admit, modelCall, observe };
}

describe('local accounting closes the window between a crossing and the next answer', () => {
  it("the review's scenario: a long run is stopped at the first model call after its key's spend crosses the hard limit, not a TTL later", async () => {
    const { f, admit, modelCall } = await setup({ state: 'ok', spentUsd: 10, hardUsd: 100 }); // $90 left
    await admit('t1');
    const decisions: string[] = [];
    for (let i = 0; i < 10; i++) decisions.push((await modelCall('t1', 15)).action);
    // 10 + 6 × 15 = 100 reaches the limit: the 7th call is denied, at the same instant (no clock moved, no Console call)
    expect(decisions).toEqual(['allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'deny', 'deny', 'deny', 'deny']);
    expect(f.calls).toBe(1);
    const d = await modelCall('t1', 15);
    expect(d).toMatchObject({ action: 'deny', code: 'BUDGET_EXCEEDED' });
    expect((d as { reason: string }).reason).toContain(END);
  });

  it('new runs with the key are refused 429 BUDGET_EXCEEDED with Retry-After to the period end, from the cached answer', async () => {
    const { f, c, admit, modelCall } = await setup({ state: 'ok', spentUsd: 0, hardUsd: 30 });
    await admit('t1');
    await modelCall('t1', 20);
    expect(await admit('t2')).toMatchObject({ ok: true });
    await modelCall('t2', 10); // 30 ≥ 30
    const r = await admit('t3');
    expect(r).toEqual({ ok: false, code: 'BUDGET_EXCEEDED', retryAfterS: Math.ceil((Date.parse(END) - c.now()) / 1000) });
    expect(f.calls).toBe(1); // every admission was served from the cache
  });

  it('a newer answer resets the counter (an admin raised the limit); a cached one never does', async () => {
    const { f, c, admit, modelCall } = await setup({ state: 'ok', spentUsd: 0, hardUsd: 30 });
    await admit('t1');
    await modelCall('t1', 20);
    c.advance(1_000);
    await admit('t2'); // the cached answer again (same answer time): local spend stays 20
    expect((await modelCall('t1', 10)).action).toBe('allow');
    expect((await modelCall('t1', 10)).action).toBe('deny');
    // the Console's newer answer counts what it received; the admin raised the limit to 100
    f.key = { state: 'ok', spentUsd: 30, hardUsd: 50 };
    c.advance(AUTH_ACTIVE_TTL_MS);
    expect((await modelCall('t1', 10)).action).toBe('allow'); // refreshed: 30 + 0 local < 50 (not 30 + 30)
    expect((await modelCall('t1', 10)).action).toBe('allow'); // 40
    expect((await modelCall('t1', 10)).action).toBe('deny'); // 50 ≥ 50
    expect(f.calls).toBe(2);
  });

  it('unpriced calls are not counted (no cost to add)', async () => {
    const { admit, modelCall, observe } = await setup({ state: 'ok', spentUsd: 0, hardUsd: 10 });
    await admit('t1');
    for (let i = 0; i < 5; i++) expect((await modelCall('t1', null)).action).toBe('allow');
    // a cost the telemetry marks unpriced is not counted even when it carries a number
    const guard = (await modelCall('t1', null)).action;
    expect(guard).toBe('allow');
    observe(modelEnd('t1', 50, false));
    expect((await modelCall('t1', 9)).action).toBe('allow');
    expect((await modelCall('t1', 0)).action).toBe('allow'); // 9 < 10
    expect((await modelCall('t1', 1)).action).toBe('allow');
    expect((await modelCall('t1', 1)).action).toBe('deny'); // 10 ≥ 10
  });

  it("another key's spend and a key without a hard limit are never counted against it", async () => {
    const { admit, modelCall } = await setup({ state: 'ok', spentUsd: 0, hardUsd: null });
    await admit('t1');
    for (let i = 0; i < 5; i++) expect((await modelCall('t1', 1_000)).action).toBe('allow');
  });

  it("the project's hard limit: every caller's priced calls count; at the limit any run's next call is denied with the budget note, and admission refuses", async () => {
    const { c, admit, modelCall } = await setup({ state: 'ok', spentUsd: 0, hardUsd: null }, { state: 'ok', spentUsd: 40, hardUsd: 50 });
    await admit('t1');
    await admit('t2', 'static'); // a run of another caller (the project counts every run of this process)
    expect((await modelCall('t1', 5)).action).toBe('allow');
    expect((await modelCall('t2', 5)).action).toBe('allow'); // 40 + 10 = 50
    const d = await modelCall('t2', 5);
    expect(d).toMatchObject({ action: 'deny', code: 'BUDGET_EXCEEDED', budget: { state: 'hard', spentUsd: 50, hardUsd: 50, periodEnd: END } });
    expect((await modelCall('t1', 5)).action).toBe('deny');
    expect(await admit('t3')).toEqual({ ok: false, code: 'BUDGET_EXCEEDED', retryAfterS: Math.ceil((Date.parse(END) - c.now()) / 1000) });
  });
});

describe('through a run (the review probe, priced at $1 a token: 18 tokens a call)', () => {
  it('a long tool-loop run stops at the first model call after the crossing; the next create is refused 429 with Retry-After', async () => {
    const f = await fakeConsole({ state: 'ok', spentUsd: 0, hardUsd: 100 });
    const c = clock(Date.now());
    const auth = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 0, now: c.now, timeoutMs: 2_000 });
    const tools = new ToolRegistry().register({ name: 'lookup', description: 'lookup', parameters: { type: 'object' }, permission: 'read', execute: async () => 'found' });
    const app = await serveApp(() => ({ kind: 'text', deltas: [''], toolCalls: [{ id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] }), {
      tools, agent: { tools: ['lookup'], budget: { maxHops: 40 } }, limitsNow: c.now, http: { auth },
      prices: { 'scripted-model': { inputPerMTok: 1_000_000, outputPerMTok: 1_000_000 } },
      // what the CLI installs
      interceptors: (limits, callerOf) => budgetHooksFor(limits, auth, callerOf).interceptors,
      observers: (limits, callerOf) => budgetHooksFor(limits, auth, callerOf).observers,
    });
    const post = () => fetch(`${app.base}/v1/runs`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'support', input: 'hi', mode: 'background' }) });
    const res = await post();
    expect(res.status).toBe(202);
    const id = ((await res.json()) as { run: { id: string } }).run.id;
    const done = await app.m.waitFor(id, 10_000);
    // 6 calls × $18 = $108 ≥ $100: the 7th call is denied
    expect([done.status, done.errorCode, app.provider.seen.length]).toEqual(['failed', 'BUDGET_EXCEEDED', 6]);
    expect(f.calls).toBe(1);
    const again = await post();
    expect([again.status, ((await again.json()) as { code: string }).code, Number(again.headers.get('retry-after'))]).toEqual([429, 'BUDGET_EXCEEDED', Math.ceil((Date.parse(END) - c.now()) / 1000)]);
  });
});
