/** steward serve S2 (plan D3, D17, §1 serve contract, §12b auth): the three auth modes, with the Console mode driven
 *  against a fake Console over real HTTP (node:http on port 0) and an injected clock. */

import { PROBLEMS } from '../src/serve/server.ts';
import { describe, expect, it, afterEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { staticAuth, noneAuth, consoleAuth, bearerOf } from '../src/serve/auth.ts';
import { ServeStartupError } from '../src/serve/config.ts';

const hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const KEY = (id: string, tail = 'S'.repeat(43)) => `stw_${id}_${tail}`;
const K1 = KEY('0123456789abcdef', 'PLANTEDserveKEY'.padEnd(43, 'x'));
const K2 = KEY('fedcba9876543210');
const INGEST = KEY('aaaaaaaaaaaaaaaa', 'PLANTEDingestKEY'.padEnd(43, 'y'));
const BUDGET = { state: 'ok', spentUsd: 1, softUsd: null, hardUsd: 10, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z' };
/** Console 0.9.0 (S4, contract §6.5): the key's own block and limits */
const KEY_BUDGET = { state: 'ok', spentUsd: 0.5, allSpentUsd: 0.5, softUsd: 15, hardUsd: 20, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z' };
const LIMITS = { runsPerMinute: 30, concurrentRuns: 2 };
const answer = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ active: true, projectId: 'proj-a', keyId: '0123456789abcdef', budget: BUDGET, keyBudget: KEY_BUDGET, limits: LIMITS, ...o });

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | 'hang';
interface Fake { url: string; requests: { auth: string | undefined; ctype: string | undefined; body: string }[]; reply: (key: string) => Reply; close(): Promise<void> }
const open: Fake[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((f) => f.close())); });

async function fakeConsole(reply: (key: string) => Reply): Promise<Fake> {
  const fake: Fake = { url: '', requests: [], reply, close: async () => {} };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
    req.on('end', () => {
      fake.requests.push({ auth: req.headers.authorization, ctype: req.headers['content-type'], body });
      if (req.url !== '/v1/serve/authorize' || req.method !== 'POST') { res.writeHead(404, { 'content-type': 'application/problem+json' }).end('{"code":"NOT_FOUND"}'); return; }
      let key = '';
      try { key = (JSON.parse(body) as { key: string }).key; } catch { /* the reply decides */ }
      const r = fake.reply(key);
      if (r === 'hang') return;
      res.writeHead(r.status, { 'content-type': r.status === 200 ? 'application/json' : 'application/problem+json', ...(r.headers ?? {}) });
      res.end(JSON.stringify(r.body ?? {}));
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); });
  open.push(fake);
  return fake;
}

const active = (key: string): Reply => key === K1 ? { status: 200, body: answer() } : { status: 200, body: { active: false } };

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

describe('bearerOf', () => {
  it('reads `Bearer <token>` (scheme case-insensitive), nothing else', () => {
    expect(bearerOf('Bearer abc')).toBe('abc');
    expect(bearerOf('bearer abc')).toBe('abc');
    expect(bearerOf('Basic abc')).toBeNull();
    expect(bearerOf('Bearer')).toBeNull();
    expect(bearerOf('Bearer a b')).toBeNull();
    expect(bearerOf(undefined)).toBeNull();
  });
});

describe('noneAuth and staticAuth', () => {
  it('none: every request is the one local principal', async () => {
    const a = noneAuth();
    expect(await a.authenticate(undefined)).toEqual({ ok: true, principal: { id: 'local' } });
  });

  it('static: the right key passes as `static`, a wrong or missing one is 401 UNAUTHENTICATED', async () => {
    const key = 'k'.repeat(40);
    const a = staticAuth(key);
    expect(await a.authenticate(`Bearer ${key}`)).toEqual({ ok: true, principal: { id: 'static' } });
    for (const h of [`Bearer ${key}x`, `Bearer ${'k'.repeat(39)}`, undefined, 'Basic x']) {
      expect(await a.authenticate(h), String(h)).toEqual({ ok: false, status: 401, code: 'UNAUTHENTICATED' });
    }
  });
});

describe('consoleAuth (serve contract v1 cache rules)', () => {
  it('sends the serve process own ingest key as caller and the presented key in the body', async () => {
    const f = await fakeConsole(active);
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 });
    const r = await a.authenticate(`Bearer ${K1}`);
    expect(r).toEqual({ ok: true, principal: { id: 'key:0123456789abcdef', keyId: '0123456789abcdef', projectId: 'proj-a', budget: BUDGET, budgetAt: expect.any(Number), keyBudget: KEY_BUDGET, limits: LIMITS } });
    expect(f.requests).toEqual([{ auth: `Bearer ${INGEST}`, ctype: 'application/json', body: JSON.stringify({ key: K1 }) }]);
    expect(await a.authenticate(`Bearer ${K2}`)).toEqual({ ok: false, status: 401, code: 'UNAUTHENTICATED' });
  });

  it('caches active: true 60 s and active: false 5 s, keyed by the SHA-256 of the key', async () => {
    const f = await fakeConsole(active);
    const c = clock();
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, now: c.now });
    await a.authenticate(`Bearer ${K1}`); await a.authenticate(`Bearer ${K2}`);
    expect(f.requests.length).toBe(2);
    c.advance(5_000);
    await a.authenticate(`Bearer ${K1}`); await a.authenticate(`Bearer ${K2}`);
    expect(f.requests.length).toBe(2);
    c.advance(1);
    await a.authenticate(`Bearer ${K1}`); await a.authenticate(`Bearer ${K2}`);
    expect(f.requests.length).toBe(3); // the inactive answer expired after 5 s
    c.advance(55_000);
    await a.authenticate(`Bearer ${K1}`);
    expect(f.requests.length).toBe(4); // the active answer expired after 60 s
    expect(a.cacheKeys().sort()).toEqual([hex(K1), hex(K2)].sort());
    expect(a.cacheKeys().join()).not.toContain('PLANTED');
  });

  it('single-flight per key hash: 20 concurrent checks of one key make one request', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((ok) => { release = ok; });
    const f = await fakeConsole(active);
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 });
    const slow = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, beforeFetch: () => gate });
    const all = Promise.all(Array.from({ length: 20 }, () => slow.authenticate(`Bearer ${K1}`)));
    release();
    const rs = await all;
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(f.requests.length).toBe(1);
    void a;
  });

  it('never caches a 4xx/503 answer as about the key: the next check asks again', async () => {
    let n = 0;
    const f = await fakeConsole((k) => (++n === 1 ? { status: 503, body: { code: 'DB_UNAVAILABLE' }, headers: { 'retry-after': '7' } } : active(k)));
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 });
    expect(await a.authenticate(`Bearer ${K1}`)).toEqual({ ok: false, status: 503, code: 'AUTH_UNAVAILABLE', retryAfterS: 7 });
    expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
    expect(f.requests.length).toBe(2);
    for (const status of [400, 404, 413, 429, 500, 502]) {
      let m = 0;
      const g = await fakeConsole((k) => (++m === 1 ? { status, body: { code: 'X' } } : active(k)));
      const b = consoleAuth({ url: g.url, key: INGEST, staleIfErrorS: 600 });
      expect(await b.authenticate(`Bearer ${K1}`), String(status)).toMatchObject({ ok: false, status: 503, code: 'AUTH_UNAVAILABLE' });
      expect((await b.authenticate(`Bearer ${K1}`)).ok, String(status)).toBe(true);
    }
    for (const status of [401, 403]) {
      let m = 0;
      const g = await fakeConsole((k) => (++m === 1 ? { status, body: { code: status === 401 ? 'KEY_INVALID' : 'KEY_SCOPE' } } : active(k)));
      const b = consoleAuth({ url: g.url, key: INGEST, staleIfErrorS: 600 });
      expect(await b.authenticate(`Bearer ${K1}`), String(status)).toEqual({ ok: false, status: 503, code: 'SERVE_CONSOLE_AUTH', retryAfterS: 30 });
      expect((await b.authenticate(`Bearer ${K1}`)).ok, String(status)).toBe(true);
    }
  });

  describe('stale-if-error applies to outages only (network, timeout, 5xx, 429)', () => {
    type Mode = 'ok' | 'network' | 'timeout' | number;
    async function cachedThen(mode: Mode) {
      let now: Mode = 'ok';
      const f = await fakeConsole((k) => (now === 'ok' ? active(k) : now === 'timeout' ? 'hang'
        : { status: now as number, body: { code: now === 401 ? 'KEY_INVALID' : now === 403 ? 'KEY_SCOPE' : 'X' } }));
      const c = clock();
      const lines: string[] = [];
      const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, now: c.now, timeoutMs: 200, log: (l) => lines.push(l) });
      expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
      if (mode === 'network') await f.close(); else now = mode;
      c.advance(60_001);
      return { r: await a.authenticate(`Bearer ${K1}`), a, lines, c };
    }
    for (const mode of ['network', 'timeout', 500, 502, 503, 429] as const) {
      it(`${mode}: a cached active key keeps working`, async () => {
        const { r, a } = await cachedThen(mode);
        expect(r.ok).toBe(true);
        expect(a.ready()).toBe(true);
      });
    }
    it('review L4: the stale edge is inclusive like the fresh one: an outage at exactly fresh TTL + stale-if-error still answers; 1 ms later it does not', async () => {
      const { r, a, c } = await cachedThen(500); // the answer came at T; now T + 60,001 ms
      expect(r.ok).toBe(true);
      c.advance(660_000 - 60_001); // exactly T + 60 s + 600 s
      expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
      c.advance(1);
      expect(await a.authenticate(`Bearer ${K1}`)).toMatchObject({ ok: false, code: 'AUTH_UNAVAILABLE' });
    });
    for (const status of [401, 403] as const) {
      it(`${status} about serve's own key: no stale answer, 503 SERVE_CONSOLE_AUTH, not ready, one log line per minute naming the code`, async () => {
        const { r, a, lines, c } = await cachedThen(status);
        expect(r).toEqual({ ok: false, status: 503, code: 'SERVE_CONSOLE_AUTH', retryAfterS: 30 });
        expect(a.ready()).toBe(false);
        await a.authenticate(`Bearer ${K1}`);
        await a.authenticate(`Bearer ${K2}`);
        const code = status === 401 ? 'KEY_INVALID' : 'KEY_SCOPE';
        expect(lines.filter((l) => l.includes(code))).toHaveLength(1);
        c.advance(60_000);
        await a.authenticate(`Bearer ${K1}`);
        expect(lines.filter((l) => l.includes(code))).toHaveLength(2);
        expect(lines.join('\n')).not.toMatch(/PLANTED|stw_/);
      });
    }
    for (const status of [400, 404] as const) {
      it(`${status} (about the request, not an outage): no stale answer, 503 AUTH_UNAVAILABLE`, async () => {
        const { r } = await cachedThen(status);
        expect(r).toMatchObject({ ok: false, status: 503, code: 'AUTH_UNAVAILABLE' });
      });
    }
  });

  describe('S4: the key\'s own budget and limits (Console 0.9.0); fail closed without them', () => {
    it('an active answer carries keyBudget (refusedUntil kept while hard) and limits into the principal; {} limits stay {}', async () => {
      const hard = { ...KEY_BUDGET, state: 'hard', spentUsd: 20.25, allSpentUsd: 20.25, refusedUntil: '2027-01-01T00:00:00.000Z' };
      const f = await fakeConsole(() => ({ status: 200, body: answer({ keyBudget: hard, limits: {} }) }));
      const r = await consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 }).authenticate(`Bearer ${K1}`);
      expect(r).toMatchObject({ ok: true, principal: { keyBudget: hard, limits: {} } });
    });

    const incompatible: [string, Record<string, unknown>][] = [
      ['no keyBudget and no limits (Console 0.7.0-0.8.1)', answer({ keyBudget: undefined, limits: undefined })],
      ['no keyBudget', answer({ keyBudget: undefined })],
      ['no limits', answer({ limits: undefined })],
      ['an unreadable keyBudget', answer({ keyBudget: { ...KEY_BUDGET, state: 'weird' } })],
      ['keyBudget hard without refusedUntil', answer({ keyBudget: { ...KEY_BUDGET, state: 'hard' } })],
      ['limits not an object', answer({ limits: [] })],
      ['a limit of 0', answer({ limits: { runsPerMinute: 0 } })],
      ['a fractional limit', answer({ limits: { concurrentRuns: 1.5 } })],
      ['an unknown limit', answer({ limits: { burst: 5 } })],
    ];
    it.each(incompatible)('%s → 503 SERVE_CONSOLE_INCOMPATIBLE, never cached, not ready, one log line a minute; a full answer clears it', async (_why, body) => {
      let reply = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
      const f = await fakeConsole(() => ({ status: 200, body: reply }));
      const c = clock();
      const lines: string[] = [];
      const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, now: c.now, log: (l) => lines.push(l) });
      expect(await a.authenticate(`Bearer ${K1}`)).toEqual({ ok: false, status: 503, code: 'SERVE_CONSOLE_INCOMPATIBLE', retryAfterS: 30 });
      expect(a.ready()).toBe(false);
      expect(a.cacheKeys()).toEqual([]);
      c.advance(1_000); // within the minute: still one line
      await a.authenticate(`Bearer ${K1}`);
      expect(f.requests).toHaveLength(2); // not cached: asked again
      const said = lines.filter((l) => l.includes('SERVE_CONSOLE_INCOMPATIBLE'));
      expect(said).toHaveLength(1);
      expect(said[0]).toContain('Console 0.9.0 or newer');
      c.advance(59_000);
      await a.authenticate(`Bearer ${K1}`);
      expect(lines.filter((l) => l.includes('SERVE_CONSOLE_INCOMPATIBLE'))).toHaveLength(2);
      expect(lines.join('\n')).not.toMatch(/PLANTED|stw_/);
      reply = answer();
      expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
      expect(a.ready()).toBe(true);
    });

    it('a cached full answer is never replaced by stale use of an incompatible one (the stale window keeps the last full principal)', async () => {
      let reply: Reply = { status: 200, body: answer() };
      const f = await fakeConsole(() => reply);
      const c = clock();
      const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, now: c.now });
      expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
      c.advance(61_000);
      reply = { status: 200, body: answer({ keyBudget: undefined }) };
      expect(await a.authenticate(`Bearer ${K1}`)).toMatchObject({ ok: false, code: 'SERVE_CONSOLE_INCOMPATIBLE' });
      expect(f.requests).toHaveLength(2);
    });

    it('the HTTP layer answers it as a problem with fixed text naming the minimum Console version', () => {
      expect(PROBLEMS.SERVE_CONSOLE_INCOMPATIBLE).toEqual({ status: 503, title: 'Console too old', detail: 'Serve keys need Console 0.9.0 or newer (their budget and limits). The operator must upgrade the Console.' });
    });
  });

  describe('project guard (D-4): an answer for another project than STEWARD_CONSOLE_PROJECT', () => {
    it('refuses the request with 503 SERVE_CONSOLE_PROJECT_MISMATCH, never caches it, turns not ready, logs once a minute; a matching answer clears it', async () => {
      let project = 'proj-b';
      const f = await fakeConsole((key) => key === K1 ? { status: 200, body: answer({ projectId: project }) } : { status: 200, body: { active: false } });
      const c = clock();
      const lines: string[] = [];
      const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, now: c.now, projectId: 'proj-a', log: (l) => lines.push(l) });
      expect(await a.authenticate(`Bearer ${K1}`)).toEqual({ ok: false, status: 503, code: 'SERVE_CONSOLE_PROJECT_MISMATCH', retryAfterS: 30 });
      expect(a.ready()).toBe(false);
      expect(a.cacheKeys()).toEqual([]);
      await a.authenticate(`Bearer ${K1}`);
      expect(f.requests).toHaveLength(2); // not cached: asked again
      expect(lines.filter((l) => l.includes('SERVE_CONSOLE_PROJECT_MISMATCH'))).toHaveLength(1);
      c.advance(60_000);
      await a.authenticate(`Bearer ${K1}`);
      expect(lines.filter((l) => l.includes('SERVE_CONSOLE_PROJECT_MISMATCH'))).toHaveLength(2);
      expect(lines.join('\n')).not.toMatch(/PLANTED|stw_/);
      project = 'proj-a';
      expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
      expect(a.ready()).toBe(true);
    });

    it('the HTTP layer answers it as a problem with fixed text', () => {
      expect(PROBLEMS.SERVE_CONSOLE_PROJECT_MISMATCH).toEqual({ status: 503, title: 'Console project mismatch', detail: 'The Console answered for another project than this server\'s STEWARD_CONSOLE_PROJECT. The operator must fix it.' });
    });
  });

  describe('readiness', () => {
    it('not ready until the first successful authorize contact; ready after it, also on an active: false answer', async () => {
      let n = 0;
      const f = await fakeConsole((k) => (++n === 1 ? { status: 503 } : active(k)));
      const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 });
      expect(a.ready()).toBe(false);
      await expect(a.probe()).resolves.toEqual({ reachable: false });
      expect(a.ready()).toBe(false);
      await a.authenticate(`Bearer ${K2}`); // answered active: false: the Console was reached
      expect(a.ready()).toBe(true);
    });

    it('a later 401/403 makes it not ready; the next good answer makes it ready again', async () => {
      let mode: 'ok' | 403 = 'ok';
      const f = await fakeConsole((k) => (mode === 'ok' ? active(k) : { status: 403, body: { code: 'KEY_SCOPE' } }));
      const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 });
      await a.probe();
      expect(a.ready()).toBe(true);
      mode = 403;
      await a.authenticate(`Bearer ${K1}`);
      expect(a.ready()).toBe(false);
      mode = 'ok';
      await a.authenticate(`Bearer ${K1}`);
      expect(a.ready()).toBe(true);
    });

    it('none and static are always ready', () => {
      expect(noneAuth().ready()).toBe(true);
      expect(staticAuth('k'.repeat(32)).ready()).toBe(true);
    });
  });

  it('unknown key while the Console is unreachable → 503 AUTH_UNAVAILABLE with Retry-After (fail closed on identity)', async () => {
    const f = await fakeConsole(active);
    const url = f.url;
    await f.close();
    const a = consoleAuth({ url, key: INGEST, staleIfErrorS: 600 });
    expect(await a.authenticate(`Bearer ${K1}`)).toEqual({ ok: false, status: 503, code: 'AUTH_UNAVAILABLE', retryAfterS: 5 });
  });

  it('a Console that never answers is cut by the request timeout', async () => {
    const f = await fakeConsole(() => 'hang');
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, timeoutMs: 200 });
    const t0 = Date.now();
    expect(await a.authenticate(`Bearer ${K1}`)).toMatchObject({ ok: false, status: 503, code: 'AUTH_UNAVAILABLE' });
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it('stale-if-error: a cached active key keeps working 600 s past its 60 s on errors, then is refused (default 660 s)', async () => {
    let down = false;
    const f = await fakeConsole((k) => (down ? { status: 503, body: { code: 'DB_UNAVAILABLE' } } : active(k)));
    const c = clock();
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, now: c.now });
    expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
    down = true;
    c.advance(60_001);
    expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
    c.advance(599_998); // 659,999 ms after the answer
    expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
    c.advance(2); // 660,001 ms
    expect(await a.authenticate(`Bearer ${K1}`)).toMatchObject({ ok: false, status: 503, code: 'AUTH_UNAVAILABLE' });
    // the Console comes back: the key works again at once
    down = false;
    expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
  });

  it('STEWARD_SERVE_STALE_IF_ERROR_S=0 refuses as soon as the 60 s cache ends', async () => {
    let down = false;
    const f = await fakeConsole((k) => (down ? { status: 503 } : active(k)));
    const c = clock();
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 0, now: c.now });
    expect((await a.authenticate(`Bearer ${K1}`)).ok).toBe(true);
    down = true;
    c.advance(60_001);
    expect(await a.authenticate(`Bearer ${K1}`)).toMatchObject({ ok: false, status: 503 });
  });

  it('a stale inactive answer is never served: past 5 s an error answers 503, not 401', async () => {
    let down = false;
    const f = await fakeConsole((k) => (down ? { status: 503 } : active(k)));
    const c = clock();
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, now: c.now });
    expect((await a.authenticate(`Bearer ${K2}`)).ok).toBe(false);
    down = true;
    c.advance(5_001);
    expect(await a.authenticate(`Bearer ${K2}`)).toMatchObject({ status: 503, code: 'AUTH_UNAVAILABLE' });
  });

  it('a key too long for the contract body is refused without asking the Console', async () => {
    const f = await fakeConsole(active);
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 });
    expect(await a.authenticate(`Bearer ${'x'.repeat(1_100)}`)).toEqual({ ok: false, status: 401, code: 'UNAUTHENTICATED' });
    expect(await a.authenticate(undefined)).toEqual({ ok: false, status: 401, code: 'UNAUTHENTICATED' });
    expect(f.requests.length).toBe(0);
  });

  it('an unreadable 200 answer is not trusted (503) and an active answer without a hex16 keyId is refused', async () => {
    const f = await fakeConsole(() => ({ status: 200, body: { active: true, projectId: 'p', keyId: 'NOT-HEX' } }));
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 });
    expect(await a.authenticate(`Bearer ${K1}`)).toMatchObject({ ok: false, status: 503 });
  });

  it('the LRU keeps at most cacheMax entries, evicting the least recently used', async () => {
    const f = await fakeConsole(active);
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, cacheMax: 2 });
    const k3 = KEY('1111111111111111');
    await a.authenticate(`Bearer ${K1}`); await a.authenticate(`Bearer ${K2}`);
    await a.authenticate(`Bearer ${K1}`); // K1 is now the most recent
    await a.authenticate(`Bearer ${k3}`);
    expect(a.cacheKeys().sort()).toEqual([hex(K1), hex(k3)].sort());
  });

  it('logs never carry either key (planted markers)', async () => {
    const lines: string[] = [];
    const f = await fakeConsole((k) => (k === K1 ? { status: 403, body: { code: 'KEY_SCOPE' } } : active(k)));
    const a = consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600, log: (l) => lines.push(l) });
    await a.authenticate(`Bearer ${K1}`);
    const g = await fakeConsole(active); await g.close();
    const b = consoleAuth({ url: g.url, key: INGEST, staleIfErrorS: 600, log: (l) => lines.push(l) });
    await b.authenticate(`Bearer ${K1}`);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toMatch(/PLANTED|stw_/);
    expect(lines.join('\n')).toMatch(/403/);
  });

  describe('startup probe', () => {
    it('a Console without the authorize route (before 0.7.0) refuses startup: SERVE_CONSOLE_TOO_OLD', async () => {
      const f = await fakeConsole(active);
      const a = consoleAuth({ url: `${f.url}/old`, key: INGEST, staleIfErrorS: 600 });
      await expect(a.probe()).rejects.toMatchObject({ code: 'SERVE_CONSOLE_TOO_OLD' });
      await expect(a.probe()).rejects.toBeInstanceOf(ServeStartupError);
    });

    it('a refused serve-process key refuses startup; an unreachable Console only warns', async () => {
      const f = await fakeConsole(() => ({ status: 403, body: { code: 'KEY_SCOPE' } }));
      await expect(consoleAuth({ url: f.url, key: INGEST, staleIfErrorS: 600 }).probe()).rejects.toMatchObject({ code: 'SERVE_CONFIG_INVALID' });
      const g = await fakeConsole(active); const url = g.url; await g.close();
      const lines: string[] = [];
      await expect(consoleAuth({ url, key: INGEST, staleIfErrorS: 600, log: (l) => lines.push(l) }).probe()).resolves.toEqual({ reachable: false });
      expect(lines.join()).toMatch(/could not reach the Console/);
      const h = await fakeConsole(active);
      await expect(consoleAuth({ url: h.url, key: INGEST, staleIfErrorS: 600 }).probe()).resolves.toEqual({ reachable: true });
    });
  });
});
