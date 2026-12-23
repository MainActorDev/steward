/** Console stage 7.1 — the SDK agent loader against a fake Console (plan 20261223T041615Z-butler-console-v1-phase-7,
 *  §6.2, §6.5, §8, D1, D11, D12, D13, §12 done-when 1–9 and 12; item 10 is in test/contracts-events.test.ts).
 *  The fake is a real `node:http` server on port 0 that serves `GET /v1/agents/:agentId/aliases/:alias` like the 7.2
 *  route (§6.3): a strong ETag per (version, config), `If-None-Match` → 304, `404 AGENT_NOT_FOUND | ALIAS_NOT_FOUND`,
 *  and the released 0.4.0's catch-all `404 NOT_FOUND` when `agents` is off. Scripted overrides answer chosen requests
 *  with a status, headers, a raw body or a reset. The refresh timer is a manual one (`createAgentLoader`'s seam), so a
 *  test fires a refresh and awaits it instead of sleeping 15 s. */

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  agentLoader, allowTools, createAgentLoader, AgentLoadError,
  type AgentConfig, type AgentLoader, type AgentLoaderOptions, type AgentSnapshot,
} from '../src/console/agents.ts';
import * as pub from '../src/index.ts';
import { consoleExporter } from '../src/console/exporter.ts';
import { runLoop, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import type { ProviderMessage, ProviderResponse, ProviderTool } from '../src/provider/types.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import { memorySink } from '../src/telemetry/sinks/sqlite.ts';
import { normalise } from './contracts/record.ts';

const KEY = 'stw_k1_agentsecretvalue';

const cfg = (n: number, extra: Partial<AgentConfig> = {}): AgentConfig => ({
  systemPrompt: `you are writer v${n}`, model: 'mock-model', tools: ['search', 'fetch'], params: { temperature: 0.2, style: 'short', strict: true, seed: null }, ...extra,
});

// ---------------------------------------------------------------------------------------------- fake Console
interface Req { method: string; path: string; auth: string | undefined; inm: string | undefined }
type Override = { status: number; body?: unknown; raw?: string; headers?: Record<string, string> } | 'reset' | undefined;
interface Fake {
  url: string; reqs: Req[];
  /** agentId → { versions, aliases } */
  agents: Map<string, { versions: Map<number, unknown>; aliases: Map<string, number> }>;
  /** false = a Console without agents (0.4.0): the catch-all 404 for every agents path */
  agentsRoute: boolean;
  /** override the n-th (1-based) agents GET */
  get: (n: number) => Override;
  close(): Promise<void>;
}

const fakes: Fake[] = [];
const loaders: AgentLoader[] = [];
afterEach(async () => {
  while (loaders.length) await loaders.pop()!.close();
  while (fakes.length) await fakes.pop()!.close();
});

const etagOf = (version: number, config: unknown): string =>
  `"${createHash('sha256').update(`r1:${version}:${createHash('sha256').update(JSON.stringify(config)).digest('hex')}`).digest('hex').slice(0, 32)}"`;

async function fakeConsole(): Promise<Fake> {
  const sockets = new Set<Socket>();
  let gets = 0;
  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const f: Fake = {
    url: '', reqs: [], agents: new Map(), agentsRoute: true, get: () => undefined,
    close: async () => { for (const s of sockets) s.destroy(); await new Promise<void>((r) => server.close(() => r())); },
  };
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]!;
    const inm = req.headers['if-none-match'];
    f.reqs.push({ method: req.method ?? '', path, auth: req.headers.authorization, inm: typeof inm === 'string' ? inm : undefined });
    const m = /^\/v1\/agents\/([^/]+)\/aliases\/([^/]+)$/.exec(path);
    if (!m || !f.agentsRoute) {
      // the released 0.4.0's catch-all (p5), with a valid, a wrong or no key
      send(res, 404, { type: 'about:blank', title: 'Not Found', status: 404, code: 'NOT_FOUND', detail: `no route GET ${path}`, requestId: 'req-1' });
      return;
    }
    const o = f.get(++gets);
    if (o === 'reset') { req.socket.destroy(); return; }
    if (o !== undefined) {
      res.writeHead(o.status, { 'content-type': 'application/json', ...(o.headers ?? {}) });
      res.end(o.raw !== undefined ? o.raw : o.body === undefined ? undefined : JSON.stringify(o.body));
      return;
    }
    if (req.headers.authorization !== `Bearer ${KEY}`) { send(res, 401, { code: 'KEY_INVALID', status: 401 }); return; }
    const agentId = decodeURIComponent(m[1]!); const alias = decodeURIComponent(m[2]!);
    const a = f.agents.get(agentId);
    if (!a) { send(res, 404, { code: 'AGENT_NOT_FOUND', status: 404 }); return; }
    const v = a.aliases.get(alias);
    if (v === undefined) { send(res, 404, { code: 'ALIAS_NOT_FOUND', status: 404 }); return; }
    const config = a.versions.get(v);
    const etag = etagOf(v, config);
    const common = { etag, 'cache-control': 'private, no-cache', vary: 'Authorization' };
    if (typeof inm === 'string' && inm.split(',').map((s) => s.trim().replace(/^W\//, '')).includes(etag)) {
      res.writeHead(304, common); res.end(); return;
    }
    send(res, 200, { agentId, alias, version: v, config, createdAt: '2026-12-23T00:00:00.000Z' }, common);
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  f.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fakes.push(f);
  return f;
}

/** a fake Console holding `writer` with versions 1..n and `prod` → `at` */
async function consoleWith(n: number, at: number): Promise<Fake> {
  const f = await fakeConsole();
  const versions = new Map<number, unknown>();
  for (let i = 1; i <= n; i++) versions.set(i, cfg(i));
  f.agents.set('writer', { versions, aliases: new Map([['prod', at]]) });
  return f;
}
const move = (f: Fake, version: number, alias = 'prod') => { f.agents.get('writer')!.aliases.set(alias, version); };

// ---------------------------------------------------------------------------------------------- manual timer
interface Timer { pending: Array<{ fn: () => Promise<void>; ms: number; cleared: boolean }>; fire(): Promise<void>; last(): number }
function manualTimer(): Timer & { setTimer: (fn: () => Promise<void>, ms: number) => unknown; clearTimer: (h: unknown) => void } {
  const t = {
    pending: [] as Array<{ fn: () => Promise<void>; ms: number; cleared: boolean }>,
    setTimer(fn: () => Promise<void>, ms: number) { const h = { fn, ms, cleared: false }; t.pending.push(h); return h; },
    clearTimer(h: unknown) { (h as { cleared: boolean }).cleared = true; },
    /** runs the newest live timer and awaits the refresh it starts */
    async fire() {
      const h = [...t.pending].reverse().find((p) => !p.cleared);
      if (!h) throw new Error('no timer armed');
      h.cleared = true;
      await h.fn();
    },
    last() { const h = [...t.pending].reverse().find((p) => !p.cleared); if (!h) throw new Error('no timer armed'); return h.ms; },
  };
  return t;
}

function loader(f: Fake, extra: Partial<AgentLoaderOptions> = {}, internals: { requestTimeoutMs?: number } = {}) {
  const timer = manualTimer();
  const logs: string[] = [];
  const l = createAgentLoader(
    { url: f.url, key: KEY, agentId: 'writer', alias: 'prod', log: (s) => logs.push(s), random: () => 0.5, ...extra },
    { setTimer: timer.setTimer, clearTimer: timer.clearTimer, ...internals },
  );
  loaders.push(l);
  return { l, timer, logs };
}

/** a provider that records the system prompt of every call */
class PromptRecorder extends MockProvider {
  prompts: string[] = [];
  constructor(script: ScriptedTurn[], private gate?: Promise<void>) { super(script); }
  override async complete(messages: ProviderMessage[], tools: ProviderTool[], opts: { remainingMs: number; signal?: AbortSignal }): Promise<ProviderResponse> {
    this.prompts.push(String(messages.find((m) => m.role === 'system')?.content));
    return super.complete(messages, tools, opts);
  }
}
const tool = (name: string, run: () => Promise<string> = async () => 'ok'): LoopTool => ({ name, description: name, parameters: { type: 'object' }, execute: run });
const oneToolScript: ScriptedTurn[] = [
  { kind: 'assistant', content: '', toolCalls: [{ id: 'c1', type: 'function', function: { name: 'search', arguments: '{}' } }] },
  { kind: 'assistant', content: 'done' },
];

/** one run from one snapshot, the way §6.2 shows it; returns the run's events' agent versions and the prompts used */
async function runFrom(snap: AgentSnapshot, tools: LoopTool[] = [tool('search'), tool('delete')]) {
  const sink = memorySink();
  const provider = new PromptRecorder(oneToolScript);
  const res = await runLoop(snap.config.systemPrompt, 'go', {
    provider, tools: allowTools(tools, snap), telemetry: createTelemetry({ projectId: 'p', observers: [sink.observe] }), trace: { agent: snap.agentRef },
  });
  return { res, events: sink.events, versions: [...new Set(sink.events.map((e) => e.agent?.version))], prompts: provider.prompts };
}

// ============================================================================================== item 1, 1c
describe('ready() and current() (§12 item 1)', () => {
  it('loads the alias, and current() is one snapshot whose agentRef matches its config', async () => {
    const f = await consoleWith(7, 7);
    const { l } = loader(f);
    expect(l.current()).toBeNull(); // null before ready()
    const snap = await l.ready();
    expect(snap).toBe(l.current());
    expect(snap).toMatchObject({ agentId: 'writer', alias: 'prod', version: '7', source: 'console', agentRef: { id: 'writer', version: '7' } });
    expect(snap.config).toEqual(cfg(7));
    expect(typeof snap.loadedAt).toBe('number');
    expect(f.reqs).toHaveLength(1);
    expect(f.reqs[0]).toMatchObject({ method: 'GET', path: '/v1/agents/writer/aliases/prod', auth: `Bearer ${KEY}`, inm: undefined });
    expect(l.stats()).toMatchObject({ loads: 1, notModified: 0, source: 'console' });
    expect(l.stats().lastOkAt).toEqual(expect.any(Number));
    // ready() again: the same first snapshot, no second read
    expect(await l.ready()).toBe(snap);
    expect(f.reqs).toHaveLength(1);
  });

  it('the base URL may carry a path prefix and a trailing slash; ids are sent path-encoded as checked', async () => {
    const f = await consoleWith(1, 1);
    f.agents.set('a.b_c-1', f.agents.get('writer')!);
    const { l } = loader(f, { url: `${f.url}/`, agentId: 'a.b_c-1', alias: 'canary-2' });
    f.agents.get('a.b_c-1')!.aliases.set('canary-2', 1);
    await l.ready();
    expect(f.reqs[0]!.path).toBe('/v1/agents/a.b_c-1/aliases/canary-2');
  });

  it('is exported from the package root with the public names §6.2 uses', () => {
    expect(pub.agentLoader).toBe(agentLoader);
    expect(pub.allowTools).toBe(allowTools);
    expect(pub.AgentLoadError).toBe(AgentLoadError);
    expect('createAgentLoader' in pub).toBe(false); // the timer seam is internal
  });

  it('snapshots are deeply frozen (1c): tools, params, config, agentRef and the snapshot itself', async () => {
    'use strict';
    const f = await consoleWith(7, 7);
    const { l } = loader(f);
    const snap = await l.ready();
    expect(() => { (snap.config.tools as string[]).push('x'); }).toThrow(TypeError);
    expect(() => { (snap.config.params as Record<string, unknown>)['k'] = 1; }).toThrow(TypeError);
    expect(() => { (snap.config as { model: string }).model = 'other'; }).toThrow(TypeError);
    expect(() => { (snap.agentRef as { version?: string }).version = '8'; }).toThrow(TypeError);
    expect(() => { (snap as { version: string }).version = '8'; }).toThrow(TypeError);
    expect(Object.isFrozen(snap) && Object.isFrozen(snap.config) && Object.isFrozen(snap.config.tools) && Object.isFrozen(snap.config.params) && Object.isFrozen(snap.agentRef)).toBe(true);
    expect(l.current()!.config.tools).toEqual(['search', 'fetch']);
  });

  it('the fallback is copied and deep-frozen too: the app editing its own object changes nothing', async () => {
    const f = await fakeConsole();
    f.agentsRoute = false;
    const fallback = { systemPrompt: 'fb', model: 'm', tools: ['search'], params: { a: 1 } };
    const { l } = loader(f, { fallback });
    const snap = await l.ready();
    fallback.tools.push('delete'); (fallback.params as Record<string, number>)['b'] = 2;
    expect(snap.config).toEqual({ systemPrompt: 'fb', model: 'm', tools: ['search'], params: { a: 1 } });
    expect(() => { (snap.config.tools as string[]).push('x'); }).toThrow(TypeError);
  });

  it('a params key named __proto__ stays an own data key and never reaches the prototype', async () => {
    const f = await fakeConsole();
    f.agents.set('writer', { versions: new Map(), aliases: new Map([['prod', 1]]) });
    f.get = () => ({ status: 200, raw: `{"agentId":"writer","alias":"prod","version":1,"createdAt":"x","config":{"systemPrompt":"s","model":"m","tools":[],"params":{"__proto__":"x"}}}` });
    const { l } = loader(f);
    const snap = await l.ready();
    expect(Object.getPrototypeOf(snap.config.params)).toBe(Object.prototype);
    expect(Object.keys(snap.config.params)).toEqual(['__proto__']);
  });
});

// ============================================================================================== item 1d, options
describe('construction checks (§12 item 1d)', () => {
  const base = { url: 'http://127.0.0.1:1', key: KEY, agentId: 'writer', alias: 'prod' };
  it.each([
    ['agentId Support_Bot', { agentId: 'Support_Bot' }],
    ['a 129-character agentId', { agentId: 'a'.repeat(129) }],
    ['agentId starting with a dot', { agentId: '.x' }],
    ['alias PROD', { alias: 'PROD' }],
    ['alias with a digit first', { alias: '1prod' }],
    ['a 33-character alias', { alias: 'a'.repeat(33) }],
    ['an empty key', { key: '' }],
    ['a non-http URL', { url: 'ftp://console.example.com' }],
    ['a URL that is not a URL', { url: 'console' }],
    ['the exporter URL instead of the base', { url: 'https://console.example.com/v1/events' }],
    ['a URL with a query', { url: 'https://console.example.com/?a=1' }],
    ['a URL with credentials', { url: 'https://u:p@console.example.com' }],
    ['an invalid fallback (extra key)', { fallback: { ...cfg(1), note: 'x' } as unknown as AgentConfig }],
    ['an invalid fallback (tools not unique)', { fallback: cfg(1, { tools: ['a', 'a'] }) }],
  ])('%s throws TypeError', (_name, over) => {
    expect(() => agentLoader({ ...base, ...over } as AgentLoaderOptions)).toThrow(TypeError);
  });

  it('a 128-character agentId and a 32-character alias are accepted', () => {
    const l = agentLoader({ ...base, agentId: `a${'b'.repeat(127)}`, alias: `a${'b'.repeat(31)}` });
    loaders.push(l);
    expect(l.current()).toBeNull();
  });

  it('the TypeError never quotes the key', () => {
    let msg = '';
    try { agentLoader({ ...base, url: 'nope' }); } catch (e) { msg = String(e); }
    expect(msg).not.toContain(KEY);
  });

  it('constructing a loader sends nothing and arms no timer until ready()', async () => {
    const f = await consoleWith(1, 1);
    const { timer } = loader(f);
    await new Promise((r) => setTimeout(r, 30));
    expect(f.reqs).toHaveLength(0);
    expect(timer.pending).toHaveLength(0);
  });
});

// ============================================================================================== item 1b, 6
describe('one snapshot per run (§12 items 1b and 6)', () => {
  it('a run from the snapshot taken before a refresh keeps v7 (prompt and events); one taken after runs v8', async () => {
    const f = await consoleWith(8, 7);
    const { l, timer } = loader(f);
    await l.ready();
    const before = l.current()!;
    move(f, 8);
    await timer.fire();
    const after = l.current()!;
    expect(after).not.toBe(before);
    expect(before.version).toBe('7'); // a snapshot already handed out never changes
    const r7 = await runFrom(before);
    const r8 = await runFrom(after);
    expect(r7.versions).toEqual(['7']);
    expect(r7.prompts.every((p) => p === 'you are writer v7')).toBe(true);
    expect(r8.versions).toEqual(['8']);
    expect(r8.prompts.every((p) => p === 'you are writer v8')).toBe(true);
    expect(r7.events.length).toBeGreaterThan(3);
    expect(r7.events.every((e) => e.agent?.id === 'writer')).toBe(true);
  });

  it('a refresh that lands while a run is running changes neither its prompt nor its stamped version (item 6)', async () => {
    const f = await consoleWith(8, 7);
    const { l, timer } = loader(f);
    await l.ready();
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    let started!: () => void;
    const inTool = new Promise<void>((r) => { started = r; });
    const snap = l.current()!;
    const sink = memorySink();
    const provider = new PromptRecorder(oneToolScript);
    const running = runLoop(snap.config.systemPrompt, 'go', {
      provider, tools: allowTools([tool('search', async () => { started(); await hold; return 'ok'; })], snap),
      telemetry: createTelemetry({ projectId: 'p', observers: [sink.observe] }), trace: { agent: snap.agentRef },
    });
    await inTool;
    move(f, 8);
    await timer.fire();
    expect(l.current()!.version).toBe('8');
    release();
    await running;
    expect(provider.prompts).toEqual(['you are writer v7', 'you are writer v7']);
    expect([...new Set(sink.events.map((e) => e.agent?.version))]).toEqual(['7']);
    const ends = sink.events.filter((e) => e.type.endsWith('.end')).map((e) => e.agent?.version);
    expect(ends.length).toBeGreaterThanOrEqual(3); // tool, model, run ends after the move
  });

  it('allowTools keeps only the tools the snapshot allows, in the app order, and copies the list', async () => {
    const f = await consoleWith(1, 1);
    const { l } = loader(f);
    const snap = await l.ready();
    const mine = [tool('delete'), tool('fetch'), tool('search')];
    const kept = allowTools(mine, snap);
    expect(kept.map((t) => t.name)).toEqual(['fetch', 'search']);
    expect(kept[0]).toBe(mine[1]);
    expect(kept).not.toBe(mine);
    expect(allowTools(mine, { config: { ...cfg(1), tools: [] } })).toEqual([]);
    // nothing filtered out: still a new array, so the caller's list is never shared with (or changed through) the result
    const all = [tool('search'), tool('fetch')];
    const keptAll = allowTools(all, snap);
    expect(keptAll).toEqual(all);
    expect(keptAll).not.toBe(all);
    keptAll.pop();
    expect(all).toHaveLength(2);
  });
});

// ============================================================================================== item 2
describe('revalidation (§12 item 2, A14 against a fake Console)', () => {
  it('sends If-None-Match with the held ETag; a 304 keeps the same snapshot object', async () => {
    const f = await consoleWith(7, 7);
    const { l, timer } = loader(f);
    const snap = await l.ready();
    await timer.fire();
    expect(f.reqs).toHaveLength(2);
    expect(f.reqs[1]!.inm).toBe(etagOf(7, cfg(7)));
    expect(l.current()).toBe(snap);
    expect(l.stats()).toMatchObject({ loads: 1, notModified: 1, source: 'console' });
    // and the timer is armed again after a 304
    await timer.fire();
    expect(l.stats().notModified).toBe(2);
  });

  it('a moved alias → 200 → a new snapshot, then revalidation uses the new ETag', async () => {
    const f = await consoleWith(8, 7);
    const { l, timer } = loader(f);
    await l.ready();
    move(f, 8);
    await timer.fire();
    expect(l.current()!.version).toBe('8');
    await timer.fire();
    expect(f.reqs[2]!.inm).toBe(etagOf(8, cfg(8)));
    expect(l.stats()).toMatchObject({ loads: 2, notModified: 1 });
  });

  it('without an ETag on the 200 no If-None-Match is sent; a 304 then is an invalid answer and keeps the version', async () => {
    const f = await consoleWith(7, 7);
    f.get = (n) => n === 1 ? { status: 200, body: { agentId: 'writer', alias: 'prod', version: 7, config: cfg(7), createdAt: 'x' } } : { status: 304 };
    const { l, timer } = loader(f);
    const snap = await l.ready();
    await timer.fire();
    expect(f.reqs[1]!.inm).toBeUndefined();
    expect(l.current()).toBe(snap);
    expect(l.stats().errors.INVALID_ANSWER).toBe(1);
  });

  it('the same version answered again with 200 keeps the snapshot object', async () => {
    const f = await consoleWith(7, 7);
    f.get = () => ({ status: 200, body: { agentId: 'writer', alias: 'prod', version: 7, config: cfg(7), createdAt: 'x' } });
    const { l, timer } = loader(f);
    const snap = await l.ready();
    await timer.fire();
    expect(l.current()).toBe(snap);
    expect(l.stats().loads).toBe(2);
  });

  it('refresh delay: refreshMs ± 10 % jitter, default 60 s', async () => {
    const f = await consoleWith(1, 1);
    const a = loader(f, { random: () => 0 }); await a.l.ready(); expect(a.timer.last()).toBe(54_000);
    const b = loader(f, { random: () => 0.999999 }); await b.l.ready(); expect(b.timer.last()).toBe(65_999);
    const c = loader(f, { refreshMs: 20_000 }); await c.l.ready(); expect(c.timer.last()).toBe(20_000);
  });
});

// ============================================================================================== item 3
describe('errors after a load keep the version (§12 item 3, D12)', () => {
  const cases: Array<[string, Override, string]> = [
    ['a network error', 'reset', 'UNREACHABLE'],
    ['500', { status: 500, body: { code: 'INTERNAL' } }, 'SERVER_ERROR'],
    ['503 DB_BUSY', { status: 503, body: { code: 'DB_BUSY' }, headers: { 'retry-after': '2' } }, 'SERVER_ERROR'],
    ['429', { status: 429, body: { code: 'RATE_LIMITED' }, headers: { 'retry-after': '1' } }, 'RATE_LIMITED'],
    ['401', { status: 401, body: { code: 'KEY_INVALID' } }, 'KEY_INVALID'],
    ['403', { status: 403, body: { code: 'FORBIDDEN' } }, 'KEY_INVALID'],
    ['404 ALIAS_NOT_FOUND', { status: 404, body: { code: 'ALIAS_NOT_FOUND' } }, 'ALIAS_NOT_FOUND'],
    ['404 AGENT_NOT_FOUND', { status: 404, body: { code: 'AGENT_NOT_FOUND' } }, 'AGENT_NOT_FOUND'],
    ['404 catch-all (rolled back to 0.4.0)', { status: 404, body: { code: 'NOT_FOUND' } }, 'AGENTS_UNSUPPORTED'],
  ];
  it.each(cases)('%s keeps the cached snapshot, counts the class and logs it once', async (_name, o, cls) => {
    const f = await consoleWith(7, 7);
    f.get = (n) => (n === 1 ? undefined : o);
    const { l, timer, logs } = loader(f);
    const snap = await l.ready();
    for (let i = 0; i < 3; i++) await timer.fire();
    expect(l.current()).toBe(snap);
    expect(l.stats().errors[cls as keyof ReturnType<AgentLoader['stats']>['errors']]).toBe(3);
    expect(l.stats().source).toBe('console');
    const lines = logs.filter((s) => s.includes(cls));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('writer');
    expect(lines[0]).toContain('keeping version 7');
    expect(logs.join('\n')).not.toContain(KEY);
  });

  it('two classes in a row log one line each; an answer in between lets the next outage log again', async () => {
    const f = await consoleWith(7, 7);
    const seq: Override[] = [undefined, { status: 500 }, { status: 500 }, 'reset', 'reset', undefined, { status: 500 }];
    f.get = (n) => seq[n - 1];
    const { l, timer, logs } = loader(f);
    await l.ready();
    for (let i = 0; i < 6; i++) await timer.fire();
    expect(logs.filter((s) => s.includes('SERVER_ERROR'))).toHaveLength(2);
    expect(logs.filter((s) => s.includes('UNREACHABLE'))).toHaveLength(1);
    expect(l.stats().errors).toMatchObject({ SERVER_ERROR: 3, UNREACHABLE: 2 });
  });

  it('429 honours Retry-After (seconds and an HTTP date); the next refresh is never sooner than refreshMs', async () => {
    const f = await consoleWith(7, 7);
    const seq: Override[] = [
      undefined,
      { status: 429, headers: { 'retry-after': '300' } },
      { status: 429, headers: { 'retry-after': '5' } },
      { status: 429, headers: { 'retry-after': new Date(Date.now() + 600_000).toUTCString() } },
      { status: 429, headers: { 'retry-after': '999999999' } },
      { status: 503, headers: { 'retry-after': '400' } },
    ];
    f.get = (n) => seq[n - 1];
    const { l, timer } = loader(f, { refreshMs: 15_000 });
    await l.ready();
    expect(timer.last()).toBe(15_000);
    await timer.fire(); expect(timer.last()).toBe(300_000);
    await timer.fire(); expect(timer.last()).toBe(15_000);
    await timer.fire(); expect(timer.last()).toBeGreaterThan(590_000); expect(timer.last()).toBeLessThanOrEqual(600_000);
    await timer.fire(); expect(timer.last()).toBe(3_600_000); // capped at one hour
    await timer.fire(); expect(timer.last()).toBe(400_000); // a 503's Retry-After counts too
  });

  it('a log function that throws breaks neither ready() nor the next refresh', async () => {
    const f = await consoleWith(7, 7);
    f.get = (n) => (n === 1 ? 'reset' : n === 2 ? { status: 500 } : undefined);
    const { l, timer } = loader(f, { fallback: cfg(0), log: () => { throw new Error('log down'); } });
    expect((await l.ready()).version).toBe('fallback');
    await timer.fire();
    expect(l.stats().errors.SERVER_ERROR).toBe(1);
    await timer.fire(); // armed again despite the throwing log
    expect(l.current()!.version).toBe('7');
  });

  it.each([NaN, 7, -1, Infinity])('a jitter source returning %s falls back to the middle of the jitter range', async (r) => {
    const f = await consoleWith(1, 1);
    const { l, timer } = loader(f, { random: () => r, refreshMs: 20_000 });
    await l.ready();
    expect(timer.last()).toBe(20_000);
  });

  it('a timeout (no answer in 5 s) is UNREACHABLE and keeps the version', async () => {
    const f = await consoleWith(7, 7);
    const hang = new Set<number>([2]);
    f.get = (n) => (hang.has(n) ? { status: 200, raw: '' } : undefined);
    // a fetch that never answers the second call but honours the abort signal
    let calls = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      if (calls === 2) {
        return new Promise<Response>((_r, reject) => { init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }); });
      }
      return fetch(input, init);
    };
    const { l, timer } = loader(f, { fetchImpl }, { requestTimeoutMs: 50 });
    const snap = await l.ready();
    await timer.fire();
    expect(l.current()).toBe(snap);
    expect(l.stats().errors.UNREACHABLE).toBe(1);
  });
});

// ============================================================================================== item 4
describe('first start (§12 item 4, D11)', () => {
  const noAnswer: Array<[string, (f: Fake) => void, string, number | null]> = [
    ['the Console is down', (f) => { f.get = () => 'reset'; }, 'UNREACHABLE', null],
    ['a 5xx', (f) => { f.get = () => ({ status: 502 }); }, 'UNREACHABLE', 502],
    ['a 429', (f) => { f.get = () => ({ status: 429, headers: { 'retry-after': '1' } }); }, 'UNREACHABLE', 429],
    ['a 401', (f) => { f.get = () => ({ status: 401, body: { code: 'KEY_INVALID' } }); }, 'KEY_INVALID', 401],
    ['a 403', (f) => { f.get = () => ({ status: 403 }); }, 'KEY_INVALID', 403],
    ['an unknown agent', (f) => { f.agents.clear(); }, 'AGENT_NOT_FOUND', 404],
    ['an unknown alias', (f) => { f.agents.get('writer')!.aliases.clear(); }, 'ALIAS_NOT_FOUND', 404],
    ['the released 0.4.0 catch-all NOT_FOUND', (f) => { f.agentsRoute = false; }, 'AGENTS_UNSUPPORTED', 404],
    ['a 404 with no problem body (a proxy page)', (f) => { f.get = () => ({ status: 404, raw: '<html>nope</html>', headers: { 'content-type': 'text/html' } }); }, 'AGENTS_UNSUPPORTED', 404],
    ['an answer that fails D1', (f) => { f.get = () => ({ status: 200, body: { agentId: 'writer', alias: 'prod', version: 1, config: { ...cfg(1), tools: 'search' }, createdAt: 'x' } }); }, 'INVALID_ANSWER', 200],
    ['an unexpected status', (f) => { f.get = () => ({ status: 418 }); }, 'INVALID_ANSWER', 418],
    ['a 304 to a request with no ETag', (f) => { f.get = () => ({ status: 304 }); }, 'INVALID_ANSWER', 304],
  ];

  it.each(noAnswer)('%s, no fallback → ready() rejects with AgentLoadError %s', async (_name, setup, code, status) => {
    const f = await consoleWith(1, 1);
    setup(f);
    const { l, timer } = loader(f);
    const err = await l.ready().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(AgentLoadError);
    expect(err).toMatchObject({ code, status, agentId: 'writer', alias: 'prod' });
    expect(String((err as Error).message)).not.toContain(KEY);
    expect(l.current()).toBeNull();
    expect(l.stats().source).toBe('none');
    expect(timer.pending).toHaveLength(0); // nothing to keep fresh
  });

  it.each(noAnswer)('%s, with a fallback → ready() resolves with it, stamped "fallback"', async (_name, setup, code) => {
    const f = await consoleWith(1, 1);
    setup(f);
    const fallback = cfg(0, { systemPrompt: 'the app fallback' });
    const { l, logs } = loader(f, { fallback });
    const snap = await l.ready();
    expect(snap).toMatchObject({ agentId: 'writer', alias: 'prod', version: 'fallback', source: 'fallback', agentRef: { id: 'writer', version: 'fallback' } });
    expect(snap.config).toEqual(fallback);
    expect(l.current()).toBe(snap);
    expect(l.stats().source).toBe('fallback');
    expect(logs.some((s) => s.includes(code === 'UNREACHABLE' ? '' : code) && s.includes('fallback'))).toBe(true);
    const r = await runFrom(snap);
    expect(r.versions).toEqual(['fallback']);
  });

  it('a fallback start keeps refreshing, and the first good answer replaces it', async () => {
    const f = await consoleWith(3, 3);
    f.get = (n) => (n === 1 ? 'reset' : undefined);
    const { l, timer } = loader(f, { fallback: cfg(0) });
    const fb = await l.ready();
    expect(fb.version).toBe('fallback');
    await timer.fire();
    expect(l.current()).toMatchObject({ version: '3', source: 'console' });
    expect(fb.version).toBe('fallback'); // the handed-out snapshot did not change
    expect(l.stats().source).toBe('console');
  });

  it('after a rejected ready() a later ready() reads again', async () => {
    const f = await consoleWith(2, 2);
    f.get = (n) => (n === 1 ? { status: 503 } : undefined);
    const { l } = loader(f);
    await expect(l.ready()).rejects.toMatchObject({ code: 'UNREACHABLE' });
    expect((await l.ready()).version).toBe('2');
    expect(f.reqs).toHaveLength(2);
  });

  it('two ready() calls in flight share one read', async () => {
    const f = await consoleWith(2, 2);
    const { l } = loader(f);
    const [a, b] = await Promise.all([l.ready(), l.ready()]);
    expect(a).toBe(b);
    expect(f.reqs).toHaveLength(1);
  });
});

// ============================================================================================== item 5
describe('answers are validated against D1 before they replace the cache (§12 item 5)', () => {
  const env = (config: unknown, over: Record<string, unknown> = {}) => ({ agentId: 'writer', alias: 'prod', version: 8, config, createdAt: 'x', ...over });
  const bad: Array<[string, unknown]> = [
    ['not JSON', null],
    ['config missing', env(undefined)],
    ['an unknown config key', env({ ...cfg(8), note: 'x' })],
    ['a missing config key', env({ systemPrompt: 's', model: 'm', tools: [] })],
    ['systemPrompt over 32 KiB', env(cfg(8, { systemPrompt: 'é'.repeat(16_385) }))],
    ['an empty model', env(cfg(8, { model: '' }))],
    ['a 201-character model', env(cfg(8, { model: 'm'.repeat(201) }))],
    ['129 tools', env(cfg(8, { tools: Array.from({ length: 129 }, (_, i) => `t${i}`) }))],
    ['a duplicate tool', env(cfg(8, { tools: ['a', 'a'] }))],
    ['an empty tool name', env(cfg(8, { tools: [''] }))],
    ['a 129-character tool name', env(cfg(8, { tools: ['t'.repeat(129)] }))],
    ['a non-string tool', env({ ...cfg(8), tools: [1] })],
    ['params an array', env({ ...cfg(8), params: [] })],
    ['a nested param', env({ ...cfg(8), params: { a: { b: 1 } } })],
    ['a 1,001-character param string', env(cfg(8, { params: { a: 'x'.repeat(1_001) } }))],
    ['a 65-character param key', env(cfg(8, { params: { ['k'.repeat(65)]: 1 } }))],
    ['params over 4 KiB', env(cfg(8, { params: Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k${i}`, 'x'.repeat(1_000)])) }))],
    ['a NUL in the prompt', env(cfg(8, { systemPrompt: 'a\u0000b' }))],
    ['a lone surrogate in a tool name', env(cfg(8, { tools: ['a\ud800'] }))],
    ['a lone surrogate in a params key', env(cfg(8, { params: { 'k\udc00': 1 } }))],
    ['version 0', env(cfg(8), { version: 0 })],
    ['version as a string', env(cfg(8), { version: '8' })],
    ['version not an integer', env(cfg(8), { version: 8.5 })],
    ['another agent', env(cfg(8), { agentId: 'other' })],
    ['another alias', env(cfg(8), { alias: 'canary' })],
  ];
  it.each(bad)('%s → INVALID_ANSWER, the old snapshot stays', async (_name, body) => {
    const f = await consoleWith(7, 7);
    f.get = (n) => (n === 1 ? undefined : body === null ? { status: 200, raw: '{not json' } : { status: 200, body });
    const { l, timer, logs } = loader(f);
    const snap = await l.ready();
    await timer.fire();
    expect(l.current()).toBe(snap);
    expect(l.stats().errors.INVALID_ANSWER).toBe(1);
    expect(logs.filter((s) => s.includes('INVALID_ANSWER'))).toHaveLength(1);
    expect(logs.join('\n')).not.toContain('you are writer'); // never the config
  });

  it('the limits themselves pass: 32 KiB prompt, 200-character model, 128 tools, flat params at the bounds', async () => {
    const f = await consoleWith(7, 7);
    const edge = cfg(8, {
      systemPrompt: 'x'.repeat(32_768), model: 'm'.repeat(200), tools: Array.from({ length: 128 }, (_, i) => `t${i}`.padEnd(i === 0 ? 128 : 3, 'x')),
      params: { ['k'.repeat(64)]: 'v'.repeat(1_000), n: -1.5, b: false, z: null },
    });
    f.get = (n) => (n === 1 ? undefined : { status: 200, body: env(edge) });
    const { l, timer } = loader(f);
    await l.ready();
    await timer.fire();
    expect(l.current()!.version).toBe('8');
    expect(l.current()!.config).toEqual(edge);
  });

  it('an oversized body (over 256 KiB) is refused without parsing', async () => {
    const f = await consoleWith(7, 7);
    f.get = (n) => (n === 1 ? undefined : { status: 200, raw: `{"pad":"${'x'.repeat(300_000)}"}` });
    const { l, timer } = loader(f);
    const snap = await l.ready();
    await timer.fire();
    expect(l.current()).toBe(snap);
    expect(l.stats().errors.INVALID_ANSWER).toBe(1);
  });

  it('extra envelope fields are ignored (an additive Console change), the config shape is exact', async () => {
    const f = await consoleWith(7, 7);
    f.get = (n) => (n === 1 ? undefined : { status: 200, body: env(cfg(8), { movedBy: 'admin', future: { x: 1 } }) });
    const { l, timer } = loader(f);
    await l.ready();
    await timer.fire();
    expect(l.current()!.version).toBe('8');
  });
});

// ============================================================================================== item 7
const execNode = promisify(execFile);
const srcPath = (rel: string) => fileURLToPath(new URL(`../src/${rel}`, import.meta.url));

describe('off means off (§12 item 7)', () => {
  it('twin runs: without a loader, and with an exporter but no loader, the events are equal and no agents request is sent', async () => {
    const f = await consoleWith(1, 1);
    const once = async (withExporter: boolean) => {
      const sink = memorySink();
      const ex = withExporter ? consoleExporter({ url: `${f.url}/v1/events`, key: KEY }) : null;
      const telemetry = createTelemetry({ projectId: 'p', observers: [sink.observe, ...(ex ? [ex.observe] : [])] });
      await runLoop('sys', 'go', { provider: new MockProvider(oneToolScript), tools: [tool('search')], telemetry, trace: { agent: { id: 'writer' } } });
      if (ex) await ex.close();
      return normalise(JSON.parse(JSON.stringify(sink.events)));
    };
    const a = await once(false);
    const b = await once(true);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(a.every((e) => e.agent?.id === 'writer' && e.agent.version === undefined)).toBe(true);
    expect(f.reqs.filter((r) => r.path.includes('/agents'))).toEqual([]);
    expect(f.reqs.some((r) => r.path === '/v1/events')).toBe(true); // the exporter did post: the fake saw traffic
  });

  it('the exporter never creates a loader: it does not import the loader module', () => {
    const src = readFileSync(srcPath('console/exporter.ts'), 'utf8');
    expect(src).not.toMatch(/agents\.ts|agentLoader/);
  });

  it('importing the package starts nothing: a child process importing it has no timer and exits', async () => {
    const { stdout } = await execNode(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
      `const m = await import(${JSON.stringify(srcPath('index.ts'))}); console.log(typeof m.agentLoader, process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length);`,
    ], { timeout: 20_000 });
    expect(stdout.trim()).toBe('function 0');
  }, 30_000);
});

// ============================================================================================== item 8
describe('the refresh timer and close() (§12 item 8)', () => {
  it('the real timer is unref\'d: a child holding a loaded loader with an armed 15 s refresh exits by itself', async () => {
    const f = await consoleWith(4, 4);
    const t0 = Date.now();
    // the child records the timers it makes (the loader's is the one near 15 s) and reports whether it holds the loop
    const { stdout } = await execNode(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
      const made = []; const orig = globalThis.setTimeout;
      globalThis.setTimeout = (fn, ms, ...a) => { const t = orig(fn, ms, ...a); made.push({ ms, t }); return t; };
      const { agentLoader } = await import(${JSON.stringify(srcPath('console/agents.ts'))});
      const l = agentLoader({ url: ${JSON.stringify(f.url)}, key: ${JSON.stringify(KEY)}, agentId: 'writer', alias: 'prod', refreshMs: 15000, log: () => {} });
      const s = await l.ready();
      const refresh = made.filter((m) => m.ms >= 13500 && m.ms <= 16500);
      console.log('loaded', s.version, refresh.length, refresh.map((m) => m.t.hasRef()).join(','));
    `], { timeout: 12_000 });
    expect(stdout.trim()).toBe('loaded 4 1 false'); // one refresh timer armed, not holding the loop …
    expect(Date.now() - t0).toBeLessThan(12_000); // … and the child exited before it would fire
    expect(f.reqs).toHaveLength(1);
  }, 20_000);

  it('close() clears the real timer', async () => {
    const f = await consoleWith(1, 1);
    const made: Array<{ ms: number | undefined; t: ReturnType<typeof setTimeout> }> = [];
    const cleared: unknown[] = [];
    const origSet = globalThis.setTimeout; const origClear = globalThis.clearTimeout;
    globalThis.setTimeout = ((fn: () => void, ms?: number) => { const t = origSet(fn, ms); made.push({ ms, t }); return t; }) as typeof setTimeout;
    globalThis.clearTimeout = ((t: ReturnType<typeof setTimeout>) => { cleared.push(t); origClear(t); }) as typeof clearTimeout;
    try {
      const l = agentLoader({ url: f.url, key: KEY, agentId: 'writer', alias: 'prod', refreshMs: 15_000, log: () => undefined });
      loaders.push(l);
      await l.ready();
      const refresh = made.filter((m) => m.ms !== undefined && m.ms >= 13_500 && m.ms <= 16_500);
      expect(refresh).toHaveLength(1);
      expect(refresh[0]!.t.hasRef()).toBe(false);
      await l.close();
      expect(cleared).toContain(refresh[0]!.t);
    } finally { globalThis.setTimeout = origSet; globalThis.clearTimeout = origClear; }
  });

  it('close() stops refreshing: the armed timer is cleared, a callback already queued sends nothing, nothing is re-armed', async () => {
    const f = await consoleWith(1, 1);
    const { l, timer } = loader(f);
    await l.ready();
    const armed = timer.pending[0]!;
    await l.close();
    expect(armed.cleared).toBe(true);
    await armed.fn();
    expect(f.reqs).toHaveLength(1);
    expect(timer.pending.filter((p) => !p.cleared)).toEqual([]);
    expect(l.current()!.version).toBe('1'); // runs that already hold the snapshot keep working
  });

  it('close() aborts a refresh in flight: it settles, counts no error, logs nothing, arms nothing', async () => {
    const f = await consoleWith(1, 1);
    let calls = 0; let aborted = false;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      if (calls === 2) return new Promise<Response>((_r, reject) => { init!.signal!.addEventListener('abort', () => { aborted = true; reject(init!.signal!.reason); }, { once: true }); });
      return fetch(input, init);
    };
    const { l, timer, logs } = loader(f, { fetchImpl });
    await l.ready();
    const inflight = timer.fire();
    await new Promise((r) => setTimeout(r, 20));
    await l.close();
    await inflight;
    expect(aborted).toBe(true);
    expect(Object.values(l.stats().errors).every((n) => n === 0)).toBe(true);
    expect(logs).toEqual([]);
    expect(timer.pending.filter((p) => !p.cleared)).toEqual([]);
  });

  it('close() during the first read rejects ready() (even with a fallback) and arms nothing; ready() after close() rejects', async () => {
    const f = await consoleWith(1, 1);
    const fetchImpl: typeof fetch = async (_input, init) => new Promise<Response>((_r, reject) => { init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }); });
    const { l, timer } = loader(f, { fetchImpl, fallback: cfg(0) });
    const p = l.ready();
    await new Promise((r) => setTimeout(r, 10));
    await l.close();
    await expect(p).rejects.toThrow(/closed/);
    expect(l.current()).toBeNull();
    expect(timer.pending).toEqual([]);
    await expect(l.ready()).rejects.toThrow(/closed/);
    const g = loader(f);
    await g.l.close();
    await expect(g.l.ready()).rejects.toThrow(/closed/);
    expect(f.reqs).toHaveLength(0);
  });

  it('close() is idempotent', async () => {
    const f = await consoleWith(1, 1);
    const { l } = loader(f);
    await l.ready();
    await l.close();
    await expect(l.close()).resolves.toBeUndefined();
  });
});

// ============================================================================================== item 9
describe('the key and the config never appear in log lines or errors (§12 item 9)', () => {
  const secretCfg = (n: number): AgentConfig => ({ systemPrompt: `PROMPT-MARK-${n}`, model: `MODEL-MARK-${n}`, tools: [`TOOL-MARK-${n}`], params: { [`PKEY-MARK-${n}`]: `PVAL-MARK-${n}` } });
  const marks = [KEY, 'PROMPT-MARK', 'MODEL-MARK', 'TOOL-MARK', 'PKEY-MARK', 'PVAL-MARK'];
  const clean = (text: string) => { for (const m of marks) expect(text).not.toContain(m); };

  it('every class, the fallback start, the switch from the fallback and the first-start errors', async () => {
    const f = await fakeConsole();
    f.agents.set('writer', { versions: new Map([[1, secretCfg(1)], [2, secretCfg(2)]]), aliases: new Map([['prod', 2]]) });
    const seq: Override[] = [
      'reset', undefined, { status: 500, body: { detail: KEY } }, { status: 429, headers: { 'retry-after': '1' } }, { status: 401 }, { status: 403 },
      { status: 404, body: { code: 'ALIAS_NOT_FOUND' } }, { status: 404, body: { code: 'AGENT_NOT_FOUND' } }, { status: 404, body: { code: 'NOT_FOUND' } },
      { status: 200, body: { agentId: 'writer', alias: 'prod', version: 3, config: { ...secretCfg(3), extra: KEY }, createdAt: 'x' } },
    ];
    f.get = (n) => seq[n - 1];
    const { l, timer, logs } = loader(f, { fallback: secretCfg(0) });
    await l.ready();
    for (let i = 1; i < seq.length; i++) await timer.fire();
    expect(l.current()!.version).toBe('2');
    expect(logs.length).toBeGreaterThanOrEqual(9);
    clean(logs.join('\n'));
    for (const [code, o] of [['UNREACHABLE', 'reset'], ['KEY_INVALID', { status: 401 }], ['INVALID_ANSWER', { status: 200, raw: `{"config":"${KEY}"}` }]] as const) {
      f.get = () => o as Override;
      const g = loader(f);
      const e = (await g.l.ready().then(() => null, (x: unknown) => x)) as AgentLoadError;
      expect(e.code).toBe(code);
      clean(`${String(e)} ${e.stack ?? ''} ${JSON.stringify(e)}`);
    }
  });

  it('the default log is console.warn, one clean line per class', async () => {
    const f = await consoleWith(1, 1);
    f.get = (n) => (n === 1 ? undefined : { status: 500 });
    const lines: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
    try {
      const timer = manualTimer();
      const l = createAgentLoader({ url: f.url, key: KEY, agentId: 'writer', alias: 'prod' }, { setTimer: timer.setTimer, clearTimer: timer.clearTimer });
      loaders.push(l);
      await l.ready();
      await timer.fire();
      await timer.fire();
    } finally { console.warn = warn; }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('SERVER_ERROR');
    clean(lines.join('\n'));
    expect(lines[0]).not.toContain('you are writer');
  });

  it('TypeErrors at construction never quote the key or the fallback', () => {
    const msgs: string[] = [];
    for (const o of [{ url: `https://u:${KEY}@c.example.com` }, { url: `https://c.example.com/?k=${KEY}` }, { fallback: { ...secretCfg(1), x: 1 } as unknown as AgentConfig }, { alias: KEY }]) {
      try { agentLoader({ url: 'https://c.example.com', key: KEY, agentId: 'writer', alias: 'prod', ...o }); } catch (e) { msgs.push(String(e)); }
    }
    expect(msgs).toHaveLength(4);
    clean(msgs.join('\n'));
  });
});

// ============================================================================================== item 12
describe('refreshMs (§12 item 12)', () => {
  it.each([[1_000, 15_000], [0, 15_000], [-5, 15_000], [15_000.7, 15_000], [2 ** 31, 2 ** 31 - 1], [Number.MAX_SAFE_INTEGER, 2 ** 31 - 1]])('refreshMs %s arms %s ms', async (given, want) => {
    const f = await consoleWith(1, 1);
    const { l, timer } = loader(f, { refreshMs: given, random: () => 0.5 });
    await l.ready();
    expect(timer.last()).toBe(want);
  });

  it('jitter never pushes the clamped period past 2³¹−1 ms', async () => {
    const f = await consoleWith(1, 1);
    const { l, timer } = loader(f, { refreshMs: 2 ** 31 - 1, random: () => 0.999 });
    await l.ready();
    expect(timer.last()).toBe(2 ** 31 - 1);
  });

  it.each([NaN, Infinity, -Infinity, '60000', null])('refreshMs %s throws TypeError at construction', (v) => {
    expect(() => agentLoader({ url: 'http://127.0.0.1:1', key: KEY, agentId: 'writer', alias: 'prod', refreshMs: v as number })).toThrow(TypeError);
  });

  it('with the real timer, refreshMs 2³¹ does not fire at once (no spin, no overflow warning)', async () => {
    const f = await consoleWith(1, 1);
    const warnings: string[] = [];
    const onWarn = (w: Error) => { warnings.push(w.name); };
    process.on('warning', onWarn);
    try {
      const l = agentLoader({ url: f.url, key: KEY, agentId: 'writer', alias: 'prod', refreshMs: 2 ** 31, log: () => undefined });
      loaders.push(l);
      await l.ready();
      await new Promise((r) => setTimeout(r, 100));
      expect(f.reqs).toHaveLength(1);
    } finally { process.off('warning', onWarn); }
    expect(warnings).not.toContain('TimeoutOverflowWarning');
  });
});
