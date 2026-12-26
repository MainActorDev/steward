/** steward serve S4 (plan D16, §6.5, §12d; owner rulings): budget admission and the key's own limits.
 *
 *  - A new run (native create, OpenAI `POST /v1/responses`, resume) is refused `429 BUDGET_EXCEEDED` with `Retry-After`
 *    when the caller's serve key is at its hard monthly limit (until `refusedUntil`) or the project is (until its
 *    `periodEnd`); both → the later one. The project state is the NEWER of the authorize answer's `budget` and the
 *    exporter's budget guard. A hard state whose period has ended no longer refuses (fail open until the next answer).
 *    A refusal is checked before the limits: it takes no rate token and no slot, and stores nothing.
 *  - The key's `limits` override serve's per-caller defaults; when the serve config file also sets the per-caller
 *    limit, the stricter of the two applies. */

import { afterEach, describe, expect, it } from 'vitest';
import type { Authenticator, Principal } from '../src/serve/auth.ts';
import { ServeLimits } from '../src/serve/limits.ts';
import { closeServeApps, serveApp } from './helpers/serve-app.ts';

afterEach(closeServeApps);

const DAY = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const block = (state: string, periodEnd: number, extra: Record<string, unknown> = {}) => ({
  state, spentUsd: 1, softUsd: null, hardUsd: state === 'hard' ? 1 : null, periodStart: iso(periodEnd - 30 * DAY), periodEnd: iso(periodEnd), ...extra,
}) as never;

/** callers `a` and `b` with principals the test sets */
function principals(init: Record<'a' | 'b', Partial<Principal>>) {
  const p: Record<string, Partial<Principal>> = { ...init };
  const auth: Authenticator = {
    mode: 'console', ready: () => true,
    authenticate: async (h) => {
      const who = h === 'Bearer a' ? 'a' : h === 'Bearer b' ? 'b' : null;
      if (who === null) return { ok: false, status: 401, code: 'UNAUTHENTICATED' };
      const id = who === 'a' ? 'aaaaaaaaaaaaaaaa' : 'bbbbbbbbbbbbbbbb';
      return { ok: true, principal: { id: `key:${id}`, keyId: id, projectId: 'p', ...p[who] } };
    },
  };
  return { auth, set: (who: 'a' | 'b', v: Partial<Principal>) => { p[who] = v; } };
}

const run = { agent: 'support', input: 'hi', mode: 'wait' };

describe('budget admission (D16)', () => {
  it('the key at its hard limit: 429 BUDGET_EXCEEDED, Retry-After to refusedUntil, nothing stored, no rate token taken; other keys run', async () => {
    const until = Date.now() + 3 * DAY;
    const ps = principals({ a: { keyBudget: block('hard', until, { refusedUntil: iso(until) }) }, b: {} });
    const { call, store, limits } = await serveApp([{ kind: 'text', deltas: ['ok'] }], { http: { auth: ps.auth }, openaiRoutes: true });
    const r = await call('POST', '/v1/runs', 'a', run);
    expect([r.status, r.json['code']]).toEqual([429, 'BUDGET_EXCEEDED']);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThanOrEqual(3 * 86_400 - 5);
    expect(Number(r.headers.get('retry-after'))).toBeLessThanOrEqual(3 * 86_400);
    const o = await call('POST', '/v1/responses', 'a', { model: 'support', input: 'hi' });
    expect([o.status, o.json['error']?.code]).toEqual([429, 'budget_exceeded']);
    expect((await store.listRuns('key:aaaaaaaaaaaaaaaa', { limit: 10 })).runs).toHaveLength(0);
    expect(limits.counts().buckets).toBe(0); // no rate token taken
    expect((await call('POST', '/v1/runs', 'b', run)).status).toBe(200);
  });

  it('a hard key whose refusedUntil has passed runs (a new month: fail open until the next answer)', async () => {
    const ps = principals({ a: { keyBudget: block('hard', Date.now() - 1000, { refusedUntil: iso(Date.now() - 1000) }) }, b: {} });
    const { call } = await serveApp([{ kind: 'text', deltas: ['ok'] }], { http: { auth: ps.auth } });
    expect((await call('POST', '/v1/runs', 'a', run)).status).toBe(200);
  });

  it('the project at its hard limit (authorize budget): refused to periodEnd; soft runs; both hard → the later Retry-After', async () => {
    const end = Date.now() + 2 * DAY;
    const ps = principals({ a: { budget: block('hard', end), budgetAt: Date.now() }, b: { budget: block('soft', end), budgetAt: Date.now() } });
    const { call } = await serveApp([{ kind: 'text', deltas: ['ok'] }, { kind: 'text', deltas: ['ok'] }], { http: { auth: ps.auth } });
    const r = await call('POST', '/v1/runs', 'a', run);
    expect([r.status, r.json['code']]).toEqual([429, 'BUDGET_EXCEEDED']);
    expect(Math.abs(Number(r.headers.get('retry-after')) - 2 * 86_400)).toBeLessThanOrEqual(5);
    expect((await call('POST', '/v1/runs', 'b', run)).status).toBe(200);
    const later = Date.now() + 9 * DAY;
    ps.set('a', { budget: block('hard', end), budgetAt: Date.now(), keyBudget: block('hard', later, { refusedUntil: iso(later) }) });
    const both = await call('POST', '/v1/runs', 'a', run);
    expect(Math.abs(Number(both.headers.get('retry-after')) - 9 * 86_400)).toBeLessThanOrEqual(5);
  });

  it('the project state is the newer of the authorize budget and the exporter guard', async () => {
    const end = Date.now() + DAY;
    const ps = principals({ a: { budget: block('hard', end), budgetAt: 1_000 }, b: { budget: block('ok', end), budgetAt: Date.now() } });
    let guard: { state: string; periodEnd: string | null; checkedAt: number | null } | null = { state: 'ok', periodEnd: iso(end), checkedAt: 2_000 };
    const { call, limits } = await serveApp([{ kind: 'text', deltas: ['ok'] }, { kind: 'text', deltas: ['ok'] }], { http: { auth: ps.auth } });
    limits.projectBudget = () => guard as never;
    expect((await call('POST', '/v1/runs', 'a', run)).status).toBe(200); // guard (newer) ok beats authorize (older) hard
    guard = { state: 'hard', periodEnd: iso(end), checkedAt: 1_000 };
    expect((await call('POST', '/v1/runs', 'b', run)).status).toBe(200); // authorize (newer) ok beats guard (older) hard
    guard = { state: 'hard', periodEnd: iso(end), checkedAt: Date.now() + 1 };
    expect((await call('POST', '/v1/runs', 'b', run)).json['code']).toBe('BUDGET_EXCEEDED'); // guard newer and hard
    guard = { state: 'unknown', periodEnd: null, checkedAt: null };
    ps.set('b', {});
    // nothing new: the last known (hard) state stands, as the SDK's budget guard (local accounting keeps the project's
    // newest known budget); a newer ok answer lifts it
    expect((await call('POST', '/v1/runs', 'b', run)).json['code']).toBe('BUDGET_EXCEEDED');
    guard = { state: 'ok', periodEnd: iso(end), checkedAt: Date.now() + 2 };
    expect((await call('POST', '/v1/runs', 'b', run)).status).not.toBe(429);
    // a process that never knew anything fails open
    expect(new ServeLimits().checkBudget({})).toBeNull();
  });

  it('a static-key or keyless caller has only the guard: hard refuses, an ended period does not', async () => {
    const ps = principals({ a: {}, b: {} });
    const { call, limits } = await serveApp([{ kind: 'text', deltas: ['ok'] }], { http: { auth: ps.auth } });
    limits.projectBudget = () => ({ state: 'hard', periodEnd: iso(Date.now() + DAY), checkedAt: Date.now() }) as never;
    expect((await call('POST', '/v1/runs', 'a', run)).json['code']).toBe('BUDGET_EXCEEDED');
    limits.projectBudget = () => ({ state: 'hard', periodEnd: iso(Date.now() - 1), checkedAt: Date.now() }) as never;
    expect((await call('POST', '/v1/runs', 'a', run)).status).toBe(200);
  });
});

function clock(t = 1_000_000) { return { now: () => t, advance: (ms: number) => { t += ms; } }; }

describe('the key\'s limits (Console) against serve\'s per-caller limits', () => {
  it('a key\'s runsPerMinute replaces the default (burst capped at it); other callers keep the default', () => {
    const c = clock();
    const l = new ServeLimits({}, c.now);
    const k = { runsPerMinute: 2 };
    expect([l.takeRun('a', k).ok, l.takeRun('a', k).ok]).toEqual([true, true]);
    expect(l.takeRun('a', k)).toEqual({ ok: false, code: 'RATE_LIMITED', retryAfterS: 30 });
    for (let i = 0; i < 10; i++) expect(l.takeRun('b').ok).toBe(true); // default burst 10
  });

  it('a key\'s limit can also be above the default (it replaces it) when the config file sets none', () => {
    const l = new ServeLimits({});
    const k = { concurrentRuns: 6 };
    const slots = Array.from({ length: 6 }, () => l.acquireRun('a', k));
    expect(slots.every((s) => s.ok)).toBe(true);
    expect(l.acquireRun('a', k)).toMatchObject({ ok: false, code: 'SERVE_BUSY' });
    expect(Array.from({ length: 5 }, () => l.acquireRun('b').ok)).toEqual([true, true, true, true, false]); // default 4
  });

  it('when the config file sets the per-caller limit, the stricter of it and the key\'s applies', () => {
    const c = clock();
    const l = new ServeLimits({ runsPerMinute: 1, burst: 1, concurrentPerCaller: 3 }, c.now);
    // key looser on rate (5 > 1): the config's 1 wins; key stricter on concurrency (1 < 3): the key's 1 wins
    const k = { runsPerMinute: 5, concurrentRuns: 1 };
    expect(l.takeRun('a', k).ok).toBe(true);
    expect(l.takeRun('a', k)).toMatchObject({ ok: false, code: 'RATE_LIMITED', retryAfterS: 60 });
    expect(l.acquireRun('a', k).ok).toBe(true);
    expect(l.acquireRun('a', k)).toMatchObject({ ok: false, code: 'SERVE_BUSY' });
    // a key without limits keeps the config's
    expect([l.acquireRun('b').ok, l.acquireRun('b').ok, l.acquireRun('b').ok, l.acquireRun('b').ok]).toEqual([true, true, true, false]);
  });

  it('an idle bucket is swept at its own rate: a 1-a-minute key is not handed a fresh bucket early', () => {
    const c = clock();
    const l = new ServeLimits({}, c.now);
    c.advance(59_000); // the next sweep is due 1 s from now
    expect(l.takeRun('a', { runsPerMinute: 1 }).ok).toBe(true);
    expect(l.takeRun('a', { runsPerMinute: 1 }).ok).toBe(false);
    c.advance(11_000); // the sweep runs: 11 s at 1/min is 0.18 of a token (the default rate would call it full)
    expect(l.takeRun('a', { runsPerMinute: 1 })).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
    c.advance(49_000); // a full minute since the token was taken
    expect(l.takeRun('a', { runsPerMinute: 1 }).ok).toBe(true);
  });

  it('through the routes: the principal\'s limits apply per key (runsPerMinute 1 → the second run 429 RATE_LIMITED)', async () => {
    const ps = principals({ a: { limits: { runsPerMinute: 1 } }, b: {} });
    const { call } = await serveApp([{ kind: 'text', deltas: ['ok'] }, { kind: 'text', deltas: ['ok'] }, { kind: 'text', deltas: ['ok'] }], { http: { auth: ps.auth } });
    expect((await call('POST', '/v1/runs', 'a', run)).status).toBe(200);
    const r = await call('POST', '/v1/runs', 'a', run);
    expect([r.status, r.json['code']]).toEqual([429, 'RATE_LIMITED']);
    expect((await call('POST', '/v1/runs', 'b', run)).status).toBe(200);
  });
});

describe('the key guard inside running runs (last known key state)', () => {
  const hc = (traceId: string) => ({ projectId: 'p', traceId, runId: 'r', spanId: 's', hop: 1 }) as never;
  it('denies a model call of a run started by a key last seen at its hard limit; allows others, unknown traces and an ended month', async () => {
    const c = clock(Date.parse('2027-03-10T00:00:00Z'));
    const l = new ServeLimits({}, c.now);
    const owner: Record<string, string> = { t1: 'key:aaaaaaaaaaaaaaaa', t2: 'key:bbbbbbbbbbbbbbbb', t3: 'static' };
    const g = l.keyBudgetInterceptor((t) => owner[t] ?? null);
    const ok = block('ok', Date.parse('2027-04-01T00:00:00Z'));
    const hard = block('hard', Date.parse('2027-04-01T00:00:00Z'), { refusedUntil: '2027-04-01T00:00:00.000Z' });
    expect(l.checkBudget({ keyId: 'aaaaaaaaaaaaaaaa', keyBudget: ok })).toBeNull();
    expect(await g.beforeModelCall!(hc('t1'), {} as never)).toEqual({ action: 'allow' });
    expect(l.checkBudget({ keyId: 'aaaaaaaaaaaaaaaa', keyBudget: hard })).toMatchObject({ code: 'BUDGET_EXCEEDED' });
    const d = await g.beforeModelCall!(hc('t1'), {} as never);
    expect(d).toMatchObject({ action: 'deny', code: 'BUDGET_EXCEEDED' });
    expect((d as { reason: string }).reason).toBe('the serve key\'s monthly hard budget is reached; its runs may use no more model calls until 2027-04-01T00:00:00.000Z');
    for (const t of ['t2', 't3', 'nope']) expect(await g.beforeModelCall!(hc(t), {} as never), t).toEqual({ action: 'allow' });
    c.advance(30 * DAY); // April: the month the refusal named has ended
    expect(await g.beforeModelCall!(hc('t1'), {} as never)).toEqual({ action: 'allow' });
  });

  it('remembers at most 10,000 keys (oldest forgotten)', () => {
    const l = new ServeLimits({});
    const hard = block('hard', Date.now() + DAY, { refusedUntil: iso(Date.now() + DAY) });
    for (let i = 0; i < 10_001; i++) l.checkBudget({ keyId: i.toString(16).padStart(16, '0'), keyBudget: hard });
    expect(l.counts().keyStates).toBe(10_000);
  });
});

