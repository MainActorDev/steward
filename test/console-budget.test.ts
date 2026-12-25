/** Console stage 5.1 — the SDK budget guard (plan 20261221T152000Z-butler-console-v1-phase-5, §6.2, §6.5, D2, D5,
 *  D15, R7, R18, A10 SDK half). A scripted fake Console behind the exporter's `fetchImpl` seam answers the ingest POST
 *  (with or without a `budget` block) and `GET /v1/budget`; the clock is the exporter's `now` seam. */

import { describe, expect, it } from 'vitest';
import { consoleExporter, type ConsoleExporter, type ConsoleExporterOptions } from '../src/console/exporter.ts';
import type { BudgetBlock } from '../src/console/budget.ts';
import { runLoop, LoopError, type LoopResult, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';

// ---------------------------------------------------------------------------------------------- scripted fake Console
type GetAnswer = { status: number; body?: unknown } | 'network' | 'hang';
interface Fake {
  /** the `budget` block of the next POST acks (undefined = no block: Console 0.2) */
  ack: BudgetBlock | undefined;
  /** the next GET answers (a function of the GET's number) */
  get: (n: number) => GetAnswer;
  posts: string[];
  gets: number;
  fetchImpl: typeof fetch;
}

function fakeConsole(init: Partial<Pick<Fake, 'ack' | 'get'>> = {}): Fake {
  const f: Fake = {
    ack: init.ack, get: init.get ?? (() => ({ status: 404, body: { error: 'not found' } })), posts: [], gets: 0,
    fetchImpl: (async (input: string | URL | Request, ini?: RequestInit) => {
      const url = String(input);
      if ((ini?.method ?? 'GET') === 'POST') {
        expect(url.endsWith('/v1/events')).toBe(true);
        const body = String(ini?.body);
        f.posts.push(body);
        const n = (JSON.parse(body) as { events: unknown[] }).events.length;
        return new Response(JSON.stringify({ accepted: n, rejected: [], ...(f.ack !== undefined ? { budget: f.ack } : {}) }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      expect(url.endsWith('/v1/budget')).toBe(true);
      expect((ini?.headers as Record<string, string>)['authorization']).toBe('Bearer stw_k_secret');
      f.gets += 1;
      const a = f.get(f.gets);
      if (a === 'network') throw new TypeError('fetch failed');
      if (a === 'hang') {
        return new Promise<Response>((_r, reject) => {
          const sig = ini?.signal;
          sig?.addEventListener('abort', () => reject(sig.reason as Error), { once: true });
        });
      }
      return new Response(a.body === undefined ? '' : JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  };
  return f;
}

const PERIOD = { periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z' };
const T0 = Date.parse('2026-12-21T12:00:00.000Z');
const block = (state: BudgetBlock['state'], spentUsd: number, softUsd: number | null = 5, hardUsd: number | null = 10): BudgetBlock => ({ state, spentUsd, softUsd, hardUsd, ...PERIOD });

interface App { exp: ConsoleExporter; clock: { t: number }; logs: string[]; events: StewardEvent[]; run(turns?: ScriptedTurn[]): Promise<LoopResult | LoopError> }
function app(fake: Fake, extra: Partial<ConsoleExporterOptions> = { budget: true }): App {
  const clock = { t: T0 };
  const logs: string[] = [];
  const events: StewardEvent[] = [];
  const exp = consoleExporter({ url: 'http://console.test/v1/events', key: 'stw_k_secret', fetchImpl: fake.fetchImpl, now: () => clock.t, log: (l) => logs.push(l), flushMs: 60_000, ...extra });
  const telemetry = createTelemetry({ projectId: 'p', observers: [exp.observe, (e) => events.push(e)], interceptors: [...exp.interceptors] });
  return {
    exp, clock, logs, events,
    async run(turns = [{ kind: 'assistant', content: 'x' }]) {
      try { return await runLoop('sys', 'hi', { provider: new MockProvider(turns), tools: [], telemetry }); } catch (e) { return e as LoopError; }
    },
  };
}
const denied = (r: LoopResult | LoopError): boolean => r instanceof LoopError && r.code === 'BUDGET_EXCEEDED' && r.cause === 'budget-console';
const lastOf = (events: StewardEvent[], type: string) => [...events].reverse().find((e) => e.type === type) as unknown as Record<string, unknown>;

describe('budget guard (§6.2)', () => {
  it('Console 0.2 (no GET /v1/budget → 404, no budget block): unsupported, calls allowed, one GET per 60 s, logged once', async () => {
    const fake = fakeConsole();
    const a = app(fake);
    expect(a.exp.budget.state).toBe('unknown');
    expect((await a.run()) instanceof LoopError).toBe(false);
    expect(fake.gets).toBe(1);
    expect(a.exp.budget.state).toBe('unsupported');
    await a.exp.flush();
    expect(a.exp.budget.state).toBe('unsupported');
    for (let i = 0; i < 5; i++) expect((await a.run()) instanceof LoopError).toBe(false);
    expect(fake.gets).toBe(1); // not retried per call or per run while fresh
    a.clock.t += 61_000;
    await a.run();
    expect(fake.gets).toBe(2);
    expect(a.exp.stats()).toMatchObject({ budgetState: 'unsupported', budgetChecks: 2, budgetCheckErrors: 0, budgetDenied: 0 });
    expect(a.logs.filter((l) => l.includes('budget'))).toEqual(['steward console budget: state unknown → unsupported']);
    await a.exp.close();
  });

  it('R7: a fresh process checks before its first model call — fake at hard → denied BUDGET_EXCEEDED (model.end, run.end)', async () => {
    const fake = fakeConsole({ get: () => ({ status: 200, body: { budget: block('hard', 12) } }) });
    const a = app(fake);
    const r = await a.run();
    expect(denied(r)).toBe(true);
    expect((r as LoopError).message).toContain('12 USD of the 10 USD hard limit for the period 2026-12-01T00:00:00.000Z – 2027-01-01T00:00:00.000Z');
    expect((r as LoopError).message).not.toContain('stw_k_secret');
    expect(lastOf(a.events, 'model.end')).toMatchObject({ status: 'denied', errorCode: 'BUDGET_EXCEEDED' });
    expect(lastOf(a.events, 'run.end')).toMatchObject({ status: 'error', errorCode: 'BUDGET_EXCEEDED' });
    expect(a.exp.stats()).toMatchObject({ budgetState: 'hard', budgetChecks: 1, budgetDenied: 1 });
    expect(a.exp.budget).toMatchObject({ state: 'hard', spentUsd: 12, softUsd: 5, hardUsd: 10, periodEnd: PERIOD.periodEnd, checkedAt: T0 });
    await a.exp.close();
  });

  it('the deny note carries the budget the guard knew at the moment of the deny (state, spend, limits, period end)', async () => {
    const fake = fakeConsole({ get: () => ({ status: 200, body: { budget: block('hard', 12) } }) });
    const a = app(fake);
    expect(denied(await a.run())).toBe(true);
    expect(lastOf(a.events, 'model.end')['decisions']).toEqual([{
      hook: 'steward.budget', action: 'deny', code: 'BUDGET_EXCEEDED',
      reason: 'the project\'s monthly hard budget is reached: spent 12 USD of the 10 USD hard limit for the period 2026-12-01T00:00:00.000Z – 2027-01-01T00:00:00.000Z',
      budget: { state: 'hard', spentUsd: 12, softUsd: 5, hardUsd: 10, periodEnd: PERIOD.periodEnd },
    }]);
    await a.exp.close();
  });

  it('the deny note follows the last known state: a newer ack changes it; a failed check (fail open) keeps it', async () => {
    const fake = fakeConsole({ ack: block('hard', 11), get: (n) => (n === 1 ? { status: 200, body: { budget: block('hard', 10.5, null, 10) } } : 'network') });
    const a = app(fake);
    expect(denied(await a.run())).toBe(true);
    const note = () => (lastOf(a.events, 'model.end')['decisions'] as Array<Record<string, unknown>>)[0]!['budget'];
    expect(note()).toEqual({ state: 'hard', spentUsd: 10.5, softUsd: null, hardUsd: 10, periodEnd: PERIOD.periodEnd });
    await a.exp.flush(); // the ack says hard at 11 with a soft limit of 5
    expect(denied(await a.run())).toBe(true);
    expect(note()).toEqual({ state: 'hard', spentUsd: 11, softUsd: 5, hardUsd: 10, periodEnd: PERIOD.periodEnd });
    a.clock.t += 11_000; // the next run checks again; the GET fails, the last known state stands
    expect(denied(await a.run())).toBe(true);
    expect(note()).toEqual({ state: 'hard', spentUsd: 11, softUsd: 5, hardUsd: 10, periodEnd: PERIOD.periodEnd });
    expect(a.exp.stats()).toMatchObject({ budgetChecks: 2, budgetCheckErrors: 1, budgetDenied: 3 });
    await a.exp.close();
  });

  it('R7: a fresh process with the Console unreachable → allowed, state stays unknown', async () => {
    const fake = fakeConsole({ get: () => 'network' });
    const a = app(fake);
    expect((await a.run()) instanceof LoopError).toBe(false);
    expect(a.exp.stats()).toMatchObject({ budgetState: 'unknown', budgetChecks: 1, budgetCheckErrors: 1, budgetDenied: 0 });
    await a.exp.close();
  });

  it('ack-driven transitions: ok → soft (allows) → hard (denies) → ok after a limit edit', async () => {
    const fake = fakeConsole({ ack: block('ok', 1), get: () => 'network' });
    const a = app(fake);
    await a.run(); await a.exp.flush();
    expect(a.exp.budget.state).toBe('ok');
    fake.ack = block('soft', 6);
    await a.run(); await a.exp.flush();
    expect(a.exp.budget.state).toBe('soft');
    expect((await a.run()) instanceof LoopError).toBe(false); // soft never denies
    await a.exp.flush();
    fake.ack = block('hard', 11);
    await a.exp.flush(); await a.run(); await a.exp.flush(); // the ack of the run above says hard
    expect(a.exp.budget.state).toBe('hard');
    expect(denied(await a.run())).toBe(true);
    fake.ack = block('ok', 11, 5, 20);
    await a.exp.flush(); // the denied run's events go out; the ack says ok again
    expect(a.exp.budget.state).toBe('ok');
    expect((await a.run()) instanceof LoopError).toBe(false);
    expect(a.logs.filter((l) => l.includes('budget'))).toEqual([
      'steward console budget: state unknown → ok', 'steward console budget: state ok → soft',
      'steward console budget: state soft → hard', 'steward console budget: state hard → ok',
    ]);
    await a.exp.close();
  });

  it('fail open on the last known state: ok + network error → allow; hard + network error → deny', async () => {
    const fake = fakeConsole({ get: (n) => (n === 1 ? { status: 200, body: { budget: block('ok', 1) } } : 'network') });
    const a = app(fake);
    await a.run();
    a.clock.t += 61_000; // stale → checks, fails, keeps ok
    expect((await a.run()) instanceof LoopError).toBe(false);
    expect(a.exp.stats()).toMatchObject({ budgetState: 'ok', budgetChecks: 2, budgetCheckErrors: 1 });

    const fake2 = fakeConsole({ get: (n) => (n === 1 ? { status: 200, body: { budget: block('hard', 11) } } : 'network') });
    const b = app(fake2);
    expect(denied(await b.run())).toBe(true);
    b.clock.t += 11_000;
    expect(denied(await b.run())).toBe(true);
    expect(b.exp.stats()).toMatchObject({ budgetState: 'hard', budgetChecks: 2, budgetCheckErrors: 1, budgetDenied: 2 });
    await a.exp.close(); await b.exp.close();
  });

  it('R18: 401/403 on the GET leave the last known state unchanged (hard keeps blocking, ok keeps allowing)', async () => {
    const fake = fakeConsole({ get: (n) => (n === 1 ? { status: 200, body: { budget: block('hard', 11) } } : { status: n % 2 ? 401 : 403, body: { error: 'KEY_REVOKED' } }) });
    const a = app(fake);
    expect(denied(await a.run())).toBe(true);
    for (let i = 0; i < 2; i++) { a.clock.t += 11_000; expect(denied(await a.run())).toBe(true); }
    expect(a.exp.stats()).toMatchObject({ budgetState: 'hard', budgetChecks: 3, budgetCheckErrors: 2 });

    const fake2 = fakeConsole({ get: (n) => (n === 1 ? { status: 200, body: { budget: block('ok', 1) } } : { status: 401 }) });
    const b = app(fake2);
    await b.run();
    b.clock.t += 61_000;
    expect((await b.run()) instanceof LoopError).toBe(false);
    expect(b.exp.stats()).toMatchObject({ budgetState: 'ok', budgetChecks: 2, budgetCheckErrors: 1 });
    await a.exp.close(); await b.exp.close();
  });

  it('the GET has a 1 s timeout: a hanging Console delays the first call by about 1 s, then allows', async () => {
    const fake = fakeConsole({ get: () => 'hang' });
    const a = app(fake);
    const t = performance.now();
    expect((await a.run()) instanceof LoopError).toBe(false);
    const ms = performance.now() - t;
    expect(ms).toBeGreaterThanOrEqual(900);
    expect(ms).toBeLessThan(3_000);
    expect(a.exp.stats()).toMatchObject({ budgetState: 'unknown', budgetCheckErrors: 1 });
    await a.exp.close();
  });

  it('hard past periodEnd → unknown: a new month with the Console unreachable allows', async () => {
    const fake = fakeConsole({ get: (n) => (n === 1 ? { status: 200, body: { budget: block('hard', 11) } } : 'network') });
    const a = app(fake);
    expect(denied(await a.run())).toBe(true);
    a.clock.t = Date.parse(PERIOD.periodEnd);
    expect(a.exp.budget.state).toBe('unknown');
    expect((await a.run()) instanceof LoopError).toBe(false);
    expect(fake.gets).toBe(2);
    await a.exp.close();
  });

  it('D5: while hard, at most one GET per 10 s (a looping app), and one in flight for concurrent runs', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const fake = fakeConsole({ get: () => ({ status: 200, body: { budget: block('hard', 11) } }) });
    const inner = fake.fetchImpl;
    fake.fetchImpl = (async (i: string | URL | Request, o?: RequestInit) => { if ((o?.method ?? 'GET') === 'GET') await gate; return inner(i, o); }) as typeof fetch;
    const a = app(fake);
    const all = Promise.all([a.run(), a.run(), a.run()]);
    await new Promise((r) => setTimeout(r, 20));
    release();
    expect((await all).every(denied)).toBe(true);
    expect(fake.gets).toBe(1); // one in flight for three runs
    for (let i = 0; i < 20; i++) { a.clock.t += 400; expect(denied(await a.run())).toBe(true); } // 8 s of looping
    expect(fake.gets).toBe(1);
    a.clock.t += 2_000;
    await a.run();
    expect(fake.gets).toBe(2);
    expect(a.exp.stats().budgetDenied).toBe(24);
    await a.exp.close();
  });

  it('D5: one check per run, not per call (the Console unreachable, so the state stays unknown; a three-call run → one GET)', async () => {
    const fake = fakeConsole({ get: () => 'network' });
    const a = app(fake);
    const echo: LoopTool = { name: 'echo', description: 'e', parameters: { type: 'object' }, async execute() { return 'ok'; } };
    const tel = createTelemetry({ projectId: 'p', observers: [a.exp.observe], interceptors: [...a.exp.interceptors] });
    const call = (id: string): ScriptedTurn => ({ kind: 'assistant', content: null, toolCalls: [{ id, type: 'function', function: { name: 'echo', arguments: '{}' } }] });
    await runLoop('s', 'hi', { provider: new MockProvider([call('c1'), call('c2'), { kind: 'assistant', content: 'done' }]), tools: [echo], telemetry: tel });
    expect(fake.gets).toBe(1);
    await a.exp.close();
  });

  it('§6.3: a GET answer that is not `{ budget: block }` (a bare block, a malformed block) is a check error; fail open', async () => {
    const fake = fakeConsole({ get: (n) => (n === 1 ? { status: 200, body: block('hard', 11) } : { status: 200, body: { budget: { state: 'hard' } } }) });
    const a = app(fake);
    expect((await a.run()) instanceof LoopError).toBe(false);
    expect((await a.run()) instanceof LoopError).toBe(false);
    expect(a.exp.stats()).toMatchObject({ budgetState: 'unknown', budgetChecks: 2, budgetCheckErrors: 2, budgetDenied: 0 });
    await a.exp.close();
  });

  it('D15: after a budget answer, an ack without budget keeps the last state (not unsupported)', async () => {
    const fake = fakeConsole({ ack: block('hard', 11), get: () => 'network' });
    const a = app(fake);
    await a.run(); await a.exp.flush();
    expect(a.exp.budget.state).toBe('hard');
    fake.ack = undefined;
    a.clock.t += 1_000;
    expect(denied(await a.run())).toBe(true);
    await a.exp.flush();
    expect(a.exp.budget.state).toBe('hard');
    expect(denied(await a.run())).toBe(true);
    await a.exp.close();
  });

  it('a 401 on the POST leaves the state unchanged', async () => {
    let status = 200;
    const fake = fakeConsole({ ack: block('hard', 11), get: () => 'network' });
    const inner = fake.fetchImpl;
    fake.fetchImpl = (async (i: string | URL | Request, o?: RequestInit) => (o?.method === 'POST' && status !== 200 ? new Response('{}', { status }) : inner(i, o))) as typeof fetch;
    const a = app(fake, { budget: true, sleep: async () => { await new Promise((r) => setTimeout(r, 2)); } });
    await a.run(); await a.exp.flush();
    expect(a.exp.budget.state).toBe('hard');
    status = 401;
    await a.run(); await a.exp.flush();
    expect(a.exp.stats().authFailing).toBe(true);
    expect(a.exp.budget.state).toBe('hard');
    await a.exp.close(10);
  });
});

describe('off means off', () => {
  const zero = (r: LoopResult | LoopError): unknown => (r instanceof LoopError ? r : { ...r, wallMs: 0 });
  const norm = (events: StewardEvent[], strip = false) => events.map((e) => {
    const x = { ...(e as unknown as Record<string, unknown>) };
    for (const k of ['ts', 'ms', 'traceId', 'spanId', 'parentSpanId', 'runId']) delete x[k];
    if (strip && Array.isArray(x['decisions'])) {
      const d = (x['decisions'] as Array<{ hook: string; action: string }>).filter((n) => !(n.hook === 'steward.budget' && n.action === 'allow'));
      if (d.length) x['decisions'] = d; else delete x['decisions'];
    }
    return x;
  });

  it('without budget: no GET, no interceptor, no new body field, state disabled', async () => {
    const fake = fakeConsole({ ack: block('hard', 11) });
    const a = app(fake, {});
    expect(a.exp.interceptors).toEqual([]);
    expect((await a.run()) instanceof LoopError).toBe(false);
    await a.exp.flush();
    expect(fake.gets).toBe(0);
    expect(a.exp.budget).toEqual({ state: 'disabled', spentUsd: null, softUsd: null, hardUsd: null, periodEnd: null, checkedAt: null });
    expect(a.exp.stats()).toMatchObject({ budgetState: 'disabled', budgetChecks: 0, budgetCheckErrors: 0, budgetDenied: 0 });
    expect(Object.keys(JSON.parse(fake.posts[0]!) as object)).toEqual(['events', 'exporter']);
    await a.exp.close();
  });

  it('twin: the same app with and without budget (Console allows) → equal LoopResult, events and body bytes; the guard adds only its allow note', async () => {
    const turns = (): ScriptedTurn[] => [{ kind: 'assistant', content: 'hello', usage: { promptTokens: 10, completionTokens: 5 } }];
    const off = fakeConsole({ ack: block('ok', 1) });
    const on = fakeConsole({ ack: block('ok', 1), get: () => ({ status: 200, body: { budget: block('ok', 1) } }) });
    const A = app(off, {}); const B = app(on);
    const ra = await A.run(turns()); const rb = await B.run(turns());
    expect(zero(rb)).toEqual(zero(ra));
    expect(norm(B.events, true)).toEqual(norm(A.events));
    await A.exp.flush(); await B.exp.flush();
    const bodyA = (JSON.parse(off.posts[0]!) as { events: StewardEvent[] }).events;
    const bodyB = (JSON.parse(on.posts[0]!) as { events: StewardEvent[] }).events;
    expect(norm(bodyB, true)).toEqual(norm(bodyA));
    const noteBytes = Buffer.byteLength(',"decisions":[{"hook":"steward.budget","action":"allow"}]');
    expect(Buffer.byteLength(on.posts[0]!) - Buffer.byteLength(off.posts[0]!)).toBe(noteBytes); // ids are the same length
    await A.exp.close(); await B.exp.close();
  });
});

describe('A10 (SDK half): spend crosses soft, then hard, then hard again after a limit edit', () => {
  it('the next model call after each hard crossing is denied BUDGET_EXCEEDED (model.end and run.end)', async () => {
    const spend = [2, 6, 11, 12, 21]; // soft 5 / hard 10, then the admin raises hard to 20
    let i = 0;
    const fake = fakeConsole({ get: () => ({ status: 200, body: { budget: fake.ack ?? block('ok', 0) } }) }); // GET answers the latest state
    const inner = fake.fetchImpl;
    fake.fetchImpl = (async (u: string | URL | Request, o?: RequestInit) => {
      if (o?.method === 'POST') {
        const s = spend[Math.min(i++, spend.length - 1)]!;
        const hard = i > 3 ? 20 : 10;
        fake.ack = block(s >= hard ? 'hard' : s >= 5 ? 'soft' : 'ok', s, 5, hard);
      }
      return inner(u, o);
    }) as typeof fetch;
    const a = app(fake);
    const states: string[] = [];
    const outcomes: string[] = [];
    for (let k = 0; k < 6; k++) {
      const r = await a.run();
      outcomes.push(r instanceof LoopError ? r.code : 'ok');
      await a.exp.flush();
      states.push(a.exp.budget.state);
      if (k === 2) a.clock.t += 11_000;
    }
    expect(states).toEqual(['ok', 'soft', 'hard', 'soft', 'hard', 'hard']);
    expect(outcomes).toEqual(['ok', 'ok', 'ok', 'BUDGET_EXCEEDED', 'ok', 'BUDGET_EXCEEDED']);
    const ends = a.events.filter((e) => e.type === 'run.end').map((e) => (e as { errorCode?: string }).errorCode ?? 'ok');
    expect(ends).toEqual(outcomes);
    const mEnds = a.events.filter((e) => e.type === 'model.end').map((e) => (e as { errorCode?: string }).errorCode ?? 'ok');
    expect(mEnds).toEqual(outcomes);
    await a.exp.close();
  });
});
