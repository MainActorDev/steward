/** steward serve S4 (owner ruling: a key at its hard limit must not keep spending inside one long run). While a serve
 *  key has live runs, serve keeps the presented key in memory (never logged, dropped when its last run ends) and the key
 *  guard re-authorizes it before each model call when the last answer is older than the authorize cache's TTL (60 s):
 *  the cache makes it at most one Console call per key per TTL, shared by every concurrent run (single flight). A
 *  refreshed `hard` state stops the run's next model call with `BUDGET_EXCEEDED`; a refresh failure follows the
 *  stale-if-error rules (the cached answer stands within the window; beyond it the last known state stands). */

import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { AUTH_ACTIVE_TTL_MS, consoleAuth } from '../src/serve/auth.ts';
import { keyGuardFor, ServeLimits } from '../src/serve/limits.ts';
import { closeServeApps, serveApp, until } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';
import { ToolRegistry } from '../src/tools.ts';

afterEach(closeServeApps);

const KEY_ID = '0123456789abcdef';
const TOKEN = `stw_${KEY_ID}_${'PLANTEDserveKEY'.padEnd(43, 'x')}`;
const INGEST = `stw_aaaaaaaaaaaaaaaa_${'y'.repeat(43)}`;
const END = '2027-04-01T00:00:00.000Z';
const block = (state: 'ok' | 'hard') => ({
  state, spentUsd: state === 'hard' ? 20 : 1, allSpentUsd: state === 'hard' ? 20 : 1, softUsd: null, hardUsd: 20,
  periodStart: '2027-03-01T00:00:00.000Z', periodEnd: END, ...(state === 'hard' ? { refusedUntil: END } : {}),
});

type Reply = { status: number; body: unknown } | 'hang';
const servers: http.Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }))); });

/** a fake Console: `state` decides the key's block; every authorize request is counted */
async function fakeConsole() {
  const f = { state: 'ok' as 'ok' | 'hard', reply: null as Reply | null, calls: 0, url: '' };
  const s = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
    req.on('end', () => {
      f.calls += 1;
      const r: Reply = f.reply ?? { status: 200, body: { active: true, projectId: 'p', keyId: KEY_ID, budget: null, keyBudget: block(f.state), limits: {} } };
      if (r === 'hang') return;
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  servers.push(s);
  f.url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  return f;
}

function clock(t = Date.parse('2027-03-10T00:00:00Z')) { return { now: () => t, advance: (ms: number) => { t += ms; } }; }
const ctx = (traceId: string) => ({ projectId: 'p', traceId, runId: traceId, spanId: 's', hop: 1 }) as never;

/** consoleAuth + ServeLimits on one fake clock, the key guard refreshing through the authenticator */
async function setup(o: { staleIfErrorS?: number } = {}) {
  const f = await fakeConsole();
  const c = clock();
  const auth = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: o.staleIfErrorS ?? 0, now: c.now, timeoutMs: 200 });
  const limits = new ServeLimits({ concurrentPerCaller: 16 }, c.now); // ten runs of one key at once
  const callers = new Map<string, string>();
  const guard = keyGuardFor(limits, auth, (t) => callers.get(t) ?? null)!; // what the CLI installs
  /** admit one run of the key (the route's order: authenticate, budget, limits, then the run's token is kept) */
  const admit = async (traceId: string) => {
    const a = await auth.authenticate(`Bearer ${TOKEN}`);
    if (!a.ok) throw new Error('not admitted');
    expect(limits.checkBudget(a.principal)).toBeNull();
    const slot = limits.acquireRun(a.principal.id, a.principal.limits);
    if (!slot.ok) throw new Error('busy');
    limits.rememberToken(a.principal.id, TOKEN);
    callers.set(traceId, a.principal.id);
    return slot;
  };
  const call = (traceId: string) => guard.beforeModelCall!(ctx(traceId), {} as never);
  return { f, c, auth, limits, guard, admit, call };
}

describe('the key guard re-authorizes a key with live runs, once per TTL', () => {
  it('a long run is stopped at its next model call once the Console flips the key to hard (after the TTL)', async () => {
    const { f, c, admit, call } = await setup();
    await admit('t1');
    expect(f.calls).toBe(1);
    expect(await call('t1')).toEqual({ action: 'allow' }); // fresh: no Console call
    expect(f.calls).toBe(1);
    f.state = 'hard'; // the key crosses its hard limit in the Console (this run's own spend, say)
    c.advance(AUTH_ACTIVE_TTL_MS - 1);
    expect(await call('t1')).toEqual({ action: 'allow' }); // still within the TTL: the cached ok stands, no call
    expect(f.calls).toBe(1);
    c.advance(1);
    expect(await call('t1')).toEqual({ action: 'allow' }); // the TTL's last instant is still fresh (inclusive)
    c.advance(1);
    const d = await call('t1');
    expect(f.calls).toBe(2);
    expect(d).toMatchObject({ action: 'deny', code: 'BUDGET_EXCEEDED' });
    expect((d as { reason: string }).reason).toContain(END);
  });

  it('10 concurrent runs of one key: one authorize call per TTL, shared (single flight)', async () => {
    const { f, c, admit, call } = await setup();
    for (let i = 0; i < 10; i++) await admit(`t${i}`);
    expect(f.calls).toBe(1); // admissions within the TTL share the first answer
    for (let round = 1; round <= 3; round++) {
      c.advance(AUTH_ACTIVE_TTL_MS + 1);
      const ds = await Promise.all(Array.from({ length: 10 }, (_, i) => call(`t${i}`)));
      expect(ds.every((d) => d.action === 'allow')).toBe(true);
      expect(f.calls, `round ${round}`).toBe(1 + round);
      // more model calls inside the same TTL: no more Console calls
      await Promise.all(Array.from({ length: 10 }, (_, i) => call(`t${i}`)));
      expect(f.calls).toBe(1 + round);
    }
    // the Console flips the key: every one of the ten concurrent calls waits for the one refresh and is stopped
    f.state = 'hard';
    c.advance(AUTH_ACTIVE_TTL_MS + 1);
    const ds = await Promise.all(Array.from({ length: 10 }, (_, i) => call(`t${i}`)));
    expect(ds.map((d) => d.action)).toEqual(Array(10).fill('deny'));
    expect(f.calls).toBe(5);
  });

  it('no guard without Console serve keys (static or none)', () => {
    const l = new ServeLimits({});
    expect(keyGuardFor(l, { mode: 'static', ready: () => true, authenticate: async () => ({ ok: true, principal: { id: 'static' } }) }, () => null)).toBeNull();
  });

  it('a refresh failure follows stale-if-error: the cached answer stands within the window; beyond it the last known state stands (fail open)', async () => {
    const { f, c, admit, call } = await setup({ staleIfErrorS: 120 });
    await admit('t1');
    f.reply = { status: 503, body: { code: 'DB_UNAVAILABLE' } };
    c.advance(AUTH_ACTIVE_TTL_MS + 1);
    expect(await call('t1')).toEqual({ action: 'allow' }); // within the stale window: the cached ok
    c.advance(200_000);
    const before = f.calls;
    expect(await call('t1')).toEqual({ action: 'allow' }); // beyond: the last known (ok) state stands
    for (let i = 0; i < 5; i++) await call('t1'); // the outage answers nothing new: still one try per TTL, not per call
    expect(f.calls).toBe(before + 1);
    // once known hard, an outage keeps it hard (never forgets a hard state it saw)
    f.reply = null; f.state = 'hard';
    c.advance(AUTH_ACTIVE_TTL_MS + 1); // the guard tries again once per TTL, also after a failure
    expect(await call('t1')).toMatchObject({ action: 'deny', code: 'BUDGET_EXCEEDED' });
    f.reply = { status: 503, body: {} };
    c.advance(AUTH_ACTIVE_TTL_MS + 1);
    expect(await call('t1')).toMatchObject({ action: 'deny', code: 'BUDGET_EXCEEDED' });
  });

  it('a refresh answered from the cache never replaces a newer hard state another request showed', async () => {
    const { c, limits, admit, call } = await setup();
    await admit('t1');
    c.advance(1_000);
    // a newer answer for the key (another request, e.g. an admission refused) shows it hard
    expect(limits.checkBudget({ keyId: KEY_ID, keyBudget: block('hard') as never, budgetAt: c.now() })).toMatchObject({ code: 'BUDGET_EXCEEDED' });
    // the run's first model call refreshes from the cache (the older ok answer): the hard state stands
    expect(await call('t1')).toMatchObject({ action: 'deny', code: 'BUDGET_EXCEEDED' });
  });

  it('the key is kept in memory only while it has live runs (dropped with its last run); a run of another caller never refreshes', async () => {
    const { f, c, limits, admit, call } = await setup();
    const s1 = await admit('t1');
    const s2 = await admit('t2');
    expect(limits.counts().tokens).toBe(1);
    s1.ok && s1.release();
    expect(limits.counts().tokens).toBe(1);
    s2.ok && s2.release();
    expect(limits.counts().tokens).toBe(0);
    c.advance(AUTH_ACTIVE_TTL_MS + 1);
    const before = f.calls;
    expect(await call('t1')).toEqual({ action: 'allow' }); // no live run: nothing to refresh with
    expect(await call('nobody')).toEqual({ action: 'allow' });
    expect(f.calls).toBe(before);
  });
});

describe('a key revoked mid-run stops its runs (owner ruling: revocation is the way to disable a key)', () => {
  it('the refresh answers inactive: the next model call is denied KEY_REVOKED and the key is dropped from memory', async () => {
    const { f, c, limits, admit, call } = await setup();
    const s1 = await admit('t1');
    const s2 = await admit('t2');
    expect(limits.counts().tokens).toBe(1);
    f.reply = { status: 200, body: { active: false } }; // the key was revoked in the Console
    c.advance(AUTH_ACTIVE_TTL_MS - 1);
    expect(await call('t1')).toEqual({ action: 'allow' }); // within the TTL: not seen yet
    c.advance(2);
    const [d1, d2] = await Promise.all([call('t1'), call('t2')]);
    expect(f.calls).toBe(2); // one refresh for both runs
    expect(d1).toMatchObject({ action: 'deny', code: 'KEY_REVOKED' });
    expect(d2).toMatchObject({ action: 'deny', code: 'KEY_REVOKED' });
    expect(limits.counts().tokens).toBe(0); // the presented key is no longer kept
    // later model calls stay denied, with no more Console calls (there is no key left to ask with)
    c.advance(10 * AUTH_ACTIVE_TTL_MS);
    expect(await call('t1')).toMatchObject({ action: 'deny', code: 'KEY_REVOKED' });
    expect(f.calls).toBe(2);
    // the mark goes with the key's last run (nothing about the key stays in memory)
    expect(limits.counts().revoked).toBe(1);
    s1.ok && s1.release();
    expect(limits.counts().revoked).toBe(1);
    s2.ok && s2.release();
    expect(limits.counts()).toMatchObject({ revoked: 0, tokens: 0 });
  });

  it('an outage is not a revocation: a 503 keeps the run going (stale-if-error), never KEY_REVOKED', async () => {
    const { f, c, admit, call } = await setup();
    await admit('t1');
    f.reply = { status: 503, body: {} };
    c.advance(AUTH_ACTIVE_TTL_MS + 1);
    expect(await call('t1')).toEqual({ action: 'allow' });
  });

  it('through a run: flipped to revoked while a tool runs, the run ends failed KEY_REVOKED at its next model call', async () => {
    const f = await fakeConsole();
    const c = clock(Date.now());
    const auth = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 0, now: c.now, timeoutMs: 2_000 });
    const toolGate = gate();
    const tools = new ToolRegistry().register({ name: 'lookup', description: 'lookup', parameters: { type: 'object' }, permission: 'read', execute: async () => { await toolGate.promise; return 'found'; } });
    const app = await serveApp((_n, msgs) => (msgs[msgs.length - 1]?.role === 'tool'
      ? { kind: 'text', deltas: ['must not be asked'] }
      : { kind: 'text', deltas: [''], toolCalls: [{ id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{}' } }] }), {
      tools, agent: { tools: ['lookup'] }, limitsNow: c.now, http: { auth },
      interceptors: (limits, callerOf) => [keyGuardFor(limits, auth, callerOf)!],
    });
    const res = await fetch(`${app.base}/v1/runs`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'support', input: 'hi', mode: 'background' }) });
    expect(res.status).toBe(202);
    const id = ((await res.json()) as { run: { id: string } }).run.id;
    await until(() => app.provider.seen.length === 1); // the first model call ran; the tool now waits
    f.reply = { status: 200, body: { active: false } };
    c.advance(AUTH_ACTIVE_TTL_MS + 1);
    toolGate.open();
    const done = await app.m.waitFor(id, 5_000);
    expect([done.status, done.errorCode]).toEqual(['failed', 'KEY_REVOKED']);
    expect(app.provider.seen.length).toBe(1); // the model was not asked again
    expect(app.limits.counts().tokens).toBe(0);
    expect(f.calls).toBe(2); // admission + the one refresh
  });
});

describe('through the routes', () => {
  it('a serve-key run keeps its key while it runs and drops it at the end; static callers are never kept', async () => {
    const g = gate();
    const auth = {
      mode: 'console' as const, ready: () => true,
      authenticate: async (h: string | undefined) => (h === `Bearer ${TOKEN}`
        ? { ok: true as const, principal: { id: `key:${KEY_ID}`, keyId: KEY_ID, keyBudget: block('ok') as never, limits: {} } }
        : { ok: true as const, principal: { id: 'static' } }),
    };
    let provider2 = gate();
    const { base, limits } = await serveApp((n) => (n === 0 ? { kind: 'text', deltas: ['ok'], gate: g.promise } : { kind: 'text', deltas: ['ok'], gate: provider2.promise }), { http: { auth } });
    const post = (key: string) => fetch(`${base}/v1/runs`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'support', input: 'hi', mode: 'background' }) });
    expect((await post(TOKEN)).status).toBe(202);
    await until(() => limits.counts().runs === 1);
    expect(limits.counts().tokens).toBe(1);
    g.open();
    await until(() => limits.counts().runs === 0);
    expect(limits.counts().tokens).toBe(0);
    const g2 = gate();
    provider2 = g2;
    expect((await post('static-key')).status).toBe(202);
    await until(() => limits.counts().runs === 1);
    expect(limits.counts().tokens).toBe(0); // a static caller's key is never kept
    g2.open();
    await until(() => limits.counts().runs === 0);
  });
});
