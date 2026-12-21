/** Console stage 1.1 — the SDK's Console exporter (plan 20261216T045901Z-butler-console-v1, §5.7).
 *  Every case runs against a real `node:http` server on port 0 that plays the Console. T1–T10 are the
 *  archived prototype's cases (research/20261216-console-plan-premises/exporter-proto.mts). Backoff and
 *  auth waits go through the `sleep` seam (recorded, then a 2 ms real wait), so no case waits minutes. */

import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { consoleExporter, type ConsoleExporterOptions } from '../src/console/exporter.ts';
import { STEWARD_VERSION } from '../src/version.ts';
import { runLoop, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';

// ---------------------------------------------------------------------------------------------- fake Console
interface Req { n: number; bytes: number; events: StewardEvent[]; body: Record<string, unknown>; headers: http.IncomingHttpHeaders }
type Answer = { status: number; headers?: Record<string, string>; body?: unknown; store?: boolean; hang?: boolean };
type Script = (req: Req) => Answer;

interface Fake { url: string; port: number; stored: Map<string, StewardEvent>; reqs: Req[]; maxBody: number; server: http.Server; close(): Promise<void> }
const open: Fake[] = [];

async function fakeConsole(script: Script, port = 0): Promise<Fake> {
  const stored = new Map<string, StewardEvent>();
  const reqs: Req[] = [];
  const fake = { stored, reqs, maxBody: 0 } as Fake;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      fake.maxBody = Math.max(fake.maxBody, raw.length);
      const body = JSON.parse(raw.toString()) as Record<string, unknown>;
      const r: Req = { n: reqs.length + 1, bytes: raw.length, events: body['events'] as StewardEvent[], body, headers: req.headers };
      reqs.push(r);
      const a = script(r);
      if (a.store) for (const e of r.events) stored.set(`${e.spanId}:${e.type}`, e); // idempotent on its natural key
      if (a.hang) return; // never answers: the exporter's own timeout must cut it
      res.writeHead(a.status, { 'content-type': 'application/json', ...(a.headers ?? {}) });
      res.end(JSON.stringify(a.body ?? { accepted: r.events.length, rejected: [] }));
    });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  const p = (server.address() as AddressInfo).port;
  Object.assign(fake, {
    url: `http://127.0.0.1:${p}/v1/events`, port: p, server,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  });
  open.push(fake);
  return fake;
}

afterEach(async () => { await Promise.all(open.splice(0).map((f) => f.close().catch(() => undefined))); });

// ---------------------------------------------------------------------------------------------- helpers
let seq = 0;
function ev(pad = 0): StewardEvent {
  const spanId = (seq++).toString(16).padStart(16, '0');
  return {
    v: 1, ts: 1_767_225_600_000, projectId: 'pa', traceId: '0'.repeat(32), spanId, runId: spanId, type: 'tool.end', name: pad ? 'x'.repeat(pad) : 'tool.echo',
    hop: 1, tool: 'echo', status: 'ok', argBytes: 2, resultBytes: 2, ms: 1,
  };
}
const many = (n: number, pad = 0): StewardEvent[] => Array.from({ length: n }, () => ev(pad));
const key = (e: StewardEvent): string => `${e.spanId}:${e.type}`;

/** records every requested delay, then waits 2 ms for real (so the loop yields) */
function recSleep(): { delays: number[]; sleep: (ms: number) => Promise<void> } {
  const delays: number[] = [];
  return { delays, sleep: async (ms) => { delays.push(ms); await new Promise((r) => setTimeout(r, 2)); } };
}

async function until(cond: () => boolean, ms = 5_000): Promise<boolean> {
  const t0 = Date.now();
  while (!cond() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 5));
  return cond();
}

const exporters: Array<{ close(d?: number): Promise<void> }> = [];
function make(o: Omit<ConsoleExporterOptions, 'key'> & { key?: string }): ReturnType<typeof consoleExporter> {
  const x = consoleExporter({ key: 'stw_0123456789abcdef_secret', flushMs: 10, log: () => undefined, ...o });
  exporters.push(x);
  return x;
}
afterEach(async () => { await Promise.all(exporters.splice(0).map((x) => x.close(200))); });

// ---------------------------------------------------------------------------------------------- the status-code table
describe('consoleExporter — what each answer means (design §Console exporter)', () => {
  it('T1 5xx (incl. Caddy\'s 502) is retried until stored; every event stored once', async () => {
    const fc = await fakeConsole(({ n }) => (n <= 3 ? { status: n === 2 ? 502 : 503 } : { status: 200, store: true }));
    const s = recSleep();
    const x = make({ url: fc.url, sleep: s.sleep });
    many(450).forEach(x.observe);
    // the fake stores before it answers: wait for the exporter to have read the last answer too
    expect(await until(() => fc.stored.size === 450 && x.stats().queued === 0)).toBe(true);
    expect(x.stats()).toMatchObject({ dropped: 0, rejected: 0, sent: 450, retries: 3 });
  });

  it('T2 connection refused keeps the queue; delivered when the Console is back on the same port', async () => {
    const first = await fakeConsole(() => ({ status: 200, store: true }));
    const { url, port } = first;
    await first.close();
    const s = recSleep();
    const x = make({ url, sleep: s.sleep });
    many(300).forEach(x.observe);
    expect(await until(() => x.stats().retries >= 3, 3_000)).toBe(true);
    expect(x.stats()).toMatchObject({ queued: 300, dropped: 0, lastStatus: 0 });
    const back = await fakeConsole(() => ({ status: 200, store: true }), port);
    expect(await until(() => back.stored.size === 300)).toBe(true);
    expect(x.stats().dropped).toBe(0);
  });

  it('T3 Retry-After: 7 waits 7 s; backoff is full jitter growing 1 s → 60 s and never above 60 s', async () => {
    const fc = await fakeConsole(({ n }) => (n === 1 ? { status: 429, headers: { 'retry-after': '7' } } : n <= 12 ? { status: 503 } : { status: 200, store: true }));
    const s = recSleep();
    const x = make({ url: fc.url, sleep: s.sleep, random: () => 0.999 });
    many(10).forEach(x.observe);
    expect(await until(() => fc.stored.size === 10)).toBe(true);
    expect(s.delays[0]).toBe(7_000);
    const rest = s.delays.slice(1);
    expect(rest.slice(0, 6)).toEqual([1998, 3996, 7992, 15984, 31968, 59940]);
    expect(Math.max(...rest)).toBeLessThanOrEqual(60_000);
    expect(rest.filter((d) => d === 59940).length).toBeGreaterThanOrEqual(4);
  });

  it('T3b Retry-After as an HTTP date, and capped at 300 s', async () => {
    let n = 0;
    const fc = await fakeConsole(() => {
      n += 1;
      if (n === 1) return { status: 503, headers: { 'retry-after': new Date(Date.now() + 20_000).toUTCString() } };
      if (n === 2) return { status: 503, headers: { 'retry-after': '86400' } };
      return { status: 200, store: true };
    });
    const s = recSleep();
    const x = make({ url: fc.url, sleep: s.sleep });
    many(3).forEach(x.observe);
    expect(await until(() => fc.stored.size === 3)).toBe(true);
    expect(s.delays[0]).toBeGreaterThan(15_000);
    expect(s.delays[0]).toBeLessThanOrEqual(20_000);
    expect(s.delays[1]).toBe(300_000);
  });

  it('T4 401: keeps every event, reports authFailing, retries every 60 s, logs once a minute; delivers once the key works', async () => {
    let authOk = false;
    const logs: string[] = [];
    const fc = await fakeConsole(() => (authOk ? { status: 200, store: true } : { status: 401, body: { type: 'about:blank', title: 'key refused' } }));
    const s = recSleep();
    const x = make({ url: fc.url, sleep: s.sleep, log: (l) => logs.push(l) });
    many(250).forEach(x.observe);
    expect(await until(() => s.delays.length >= 5, 3_000)).toBe(true);
    expect(x.stats()).toMatchObject({ authFailing: true, queued: 250, rejected: 0, dropped: 0, lastStatus: 401 });
    expect(s.delays.slice(0, 5)).toEqual([60_000, 60_000, 60_000, 60_000, 60_000]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/key refused \(401\)/);
    expect(logs[0]).not.toContain('secret');
    authOk = true;
    expect(await until(() => fc.stored.size === 250 && x.stats().queued === 0)).toBe(true);
    expect(x.stats().authFailing).toBe(false);
  });

  it('T4b 403 is treated like 401', async () => {
    let ok = false;
    const fc = await fakeConsole(() => (ok ? { status: 200, store: true } : { status: 403 }));
    const s = recSleep();
    const x = make({ url: fc.url, sleep: s.sleep });
    many(5).forEach(x.observe);
    expect(await until(() => s.delays.length >= 2, 3_000)).toBe(true);
    expect(x.stats()).toMatchObject({ authFailing: true, queued: 5, rejected: 0 });
    ok = true;
    expect(await until(() => fc.stored.size === 5)).toBe(true);
  });

  it('T5 413: the batch is split in half until it fits; nothing lost', async () => {
    const fc = await fakeConsole(({ bytes }) => (bytes > 40_000 ? { status: 413 } : { status: 200, store: true }));
    const x = make({ url: fc.url, sleep: recSleep().sleep });
    many(200, 600).forEach(x.observe); // ~150 KB batch
    expect(await until(() => fc.stored.size === 200 && x.stats().queued === 0)).toBe(true);
    expect(x.stats().splits).toBeGreaterThan(0);
    expect(x.stats()).toMatchObject({ rejected: 0, dropped: 0, sent: 200 });
  });

  it('T5b 413 on a one-event batch: dropped as rejected (the backstop), the queue moves on', async () => {
    const fc = await fakeConsole(({ events }) => (events.some((e) => e.name.length > 1000) ? { status: 413 } : { status: 200, store: true }));
    const x = make({ url: fc.url, sleep: recSleep().sleep, batchSize: 4 });
    const evs = [ev(), ev(5_000), ev(), ev()];
    evs.forEach(x.observe);
    expect(await until(() => fc.stored.size === 3)).toBe(true);
    expect(x.stats()).toMatchObject({ rejected: 1, dropped: 0 });
    expect(fc.stored.has(key(evs[1]!))).toBe(false);
  });

  it('T6 other 4xx (malformed batch): dropped and counted as rejected; the next batch still goes', async () => {
    const fc = await fakeConsole(({ n }) => (n === 1 ? { status: 400 } : { status: 200, store: true }));
    const x = make({ url: fc.url, batchSize: 50, sleep: recSleep().sleep });
    many(100).forEach(x.observe);
    expect(await until(() => fc.stored.size === 50, 2_000)).toBe(true);
    expect(x.stats()).toMatchObject({ rejected: 50 });
    expect(fc.reqs).toHaveLength(2);
  });

  it('T6b a URL without /v1/events (404): batches dropped as rejected and logged', async () => {
    const logs: string[] = [];
    const fc = await fakeConsole(() => ({ status: 404 }));
    const x = make({ url: fc.url.replace('/v1/events', '/'), log: (l) => logs.push(l) });
    many(3).forEach(x.observe);
    expect(await until(() => x.stats().rejected === 3)).toBe(true);
    expect(logs.join('\n')).toMatch(/refused \(404\); dropped/);
  });

  it('T6c per-item rejections in a 200 answer are counted as rejected, the rest as sent', async () => {
    const fc = await fakeConsole(({ events }) => ({ status: 200, store: true, body: { accepted: events.length - 2, rejected: [{ index: 0, code: 'INVALID_EVENT' }, { index: 1, code: 'PROJECT_MISMATCH' }] } }));
    const x = make({ url: fc.url });
    many(10).forEach(x.observe);
    expect(await until(() => x.stats().batches === 1)).toBe(true);
    expect(x.stats()).toMatchObject({ sent: 8, rejected: 2 });
  });

  it('T7 bounded memory: 1,300 events into a 1,000-event queue → the newest 1,000 delivered, 300 dropped', async () => {
    let up = false;
    const fc = await fakeConsole(() => (up ? { status: 200, store: true } : { status: 503 }));
    const x = make({ url: fc.url, maxQueue: 1_000, batchSize: 200, sleep: recSleep().sleep });
    const evs = many(1_300);
    evs.forEach(x.observe);
    expect(x.stats().queued).toBe(1_000);
    up = true;
    expect(await until(() => fc.stored.size >= 1_000)).toBe(true);
    await until(() => x.stats().queued === 0);
    expect(x.stats().dropped).toBe(300);
    expect(fc.stored.size).toBe(1_000);
    expect(evs.slice(-1_000).every((e) => fc.stored.has(key(e)))).toBe(true);
  });

  it('T8 a lost ack (stored, then 502): the resent batch is stored once by an idempotent Console', async () => {
    const fc = await fakeConsole(({ n }) => (n === 1 ? { status: 502, store: true } : { status: 200, store: true }));
    const x = make({ url: fc.url, sleep: recSleep().sleep });
    many(120).forEach(x.observe);
    expect(await until(() => fc.reqs.length >= 2)).toBe(true);
    expect(fc.stored.size).toBe(120);
    expect(fc.reqs.map((r) => r.events.length)).toEqual([120, 120]);
  });

  it('T9 batches are cut at 512 KiB, so a normal batch never meets the 1 MiB server limit', async () => {
    const fc = await fakeConsole(() => ({ status: 200, store: true }));
    const x = make({ url: fc.url });
    many(200, 8_000).forEach(x.observe); // ~1.6 MB of events
    expect(await until(() => fc.stored.size === 200)).toBe(true);
    expect(fc.maxBody).toBeLessThanOrEqual(512 * 1024 + 512);
    expect(fc.reqs.length).toBeGreaterThan(1);
  });

  it('T10 close() flushes a partial batch before the flush timer fires', async () => {
    const fc = await fakeConsole(() => ({ status: 200, store: true }));
    const x = make({ url: fc.url, flushMs: 60_000 });
    many(37).forEach(x.observe);
    await x.close(2_000);
    expect(fc.stored.size).toBe(37);
    expect(x.stats()).toMatchObject({ queued: 0, dropped: 0, sent: 37 });
  });
});

// ---------------------------------------------------------------------------------------------- wire, flush, close
describe('consoleExporter — wire format, flush and shutdown', () => {
  it('sends Authorization: Bearer <key> and the exporter envelope (dropped, rejected, sdkVersion, instanceId)', async () => {
    const fc = await fakeConsole(() => ({ status: 200, store: true }));
    const x = make({ url: fc.url, key: 'stw_00112233445566aa_k3y-with_both-chars' });
    many(2).forEach(x.observe);
    await x.flush();
    expect(fc.reqs).toHaveLength(1);
    const r = fc.reqs[0]!;
    expect(r.headers['authorization']).toBe('Bearer stw_00112233445566aa_k3y-with_both-chars');
    expect(r.headers['content-type']).toBe('application/json');
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(r.body['exporter']).toEqual({ dropped: 0, rejected: 0, sdkVersion: STEWARD_VERSION, instanceId: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(Object.keys(r.body).sort()).toEqual(['events', 'exporter']);
  });

  it('flush() resolves once what was queued is delivered', async () => {
    const fc = await fakeConsole(() => ({ status: 200, store: true }));
    const x = make({ url: fc.url, flushMs: 60_000 });
    many(5).forEach(x.observe);
    await x.flush();
    expect(fc.stored.size).toBe(5);
  });

  it('flush() does not hang while the Console is down: it resolves after the failed attempt', async () => {
    const fc = await fakeConsole(() => ({ status: 503 }));
    const x = make({ url: fc.url, flushMs: 60_000, sleep: () => new Promise(() => undefined) /* a backoff that never ends */ });
    many(5).forEach(x.observe);
    await x.flush();
    expect(x.stats()).toMatchObject({ queued: 5, lastStatus: 503 });
  });

  it('a request that never answers is cut by timeoutMs and retried', async () => {
    const fc = await fakeConsole(({ n }) => (n === 1 ? { status: 200, hang: true } : { status: 200, store: true }));
    const x = make({ url: fc.url, timeoutMs: 100, sleep: recSleep().sleep });
    many(4).forEach(x.observe);
    expect(await until(() => fc.stored.size === 4)).toBe(true);
    expect(x.stats().retries).toBe(1);
  });

  it('close() keeps its deadline when the Console hangs; what is left is counted as dropped', async () => {
    const fc = await fakeConsole(() => ({ status: 200, hang: true }));
    const x = make({ url: fc.url, flushMs: 60_000, timeoutMs: 30_000 });
    many(9).forEach(x.observe);
    const t0 = Date.now();
    await x.close(300);
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(x.stats()).toMatchObject({ queued: 0, dropped: 9 });
  });

  it('close() during a long backoff makes one last attempt instead of waiting out the backoff', async () => {
    let n = 0;
    const fc = await fakeConsole(() => { n += 1; return n === 1 ? { status: 503, headers: { 'retry-after': '120' } } : { status: 200, store: true }; });
    const x = make({ url: fc.url, flushMs: 60_000 }); // real sleep: 120 s
    many(6).forEach(x.observe);
    await x.flush();
    expect(x.stats().queued).toBe(6);
    const t0 = Date.now();
    await x.close(2_000);
    expect(Date.now() - t0).toBeLessThan(1_500);
    expect(fc.stored.size).toBe(6);
  });

  it('events observed after close() are ignored', async () => {
    const fc = await fakeConsole(() => ({ status: 200, store: true }));
    const x = make({ url: fc.url });
    await x.close(500);
    many(3).forEach(x.observe);
    expect(x.stats().queued).toBe(0);
  });

  it('a key that is wrong from the start: the queue fills to maxQueue, then the oldest are dropped and counted', async () => {
    const fc = await fakeConsole(() => ({ status: 401 }));
    const x = make({ url: fc.url, maxQueue: 50, sleep: recSleep().sleep });
    many(80).forEach(x.observe);
    expect(await until(() => x.stats().authFailing)).toBe(true);
    expect(x.stats()).toMatchObject({ queued: 50, dropped: 30, rejected: 0 });
  });

  it('refuses a bad url or an empty key at construction (app start), like createTelemetry', () => {
    expect(() => consoleExporter({ url: 'not a url', key: 'k' })).toThrow(TypeError);
    expect(() => consoleExporter({ url: 'ftp://x/v1/events', key: 'k' })).toThrow(TypeError);
    expect(() => consoleExporter({ url: 'http://127.0.0.1:1/v1/events', key: '' })).toThrow(TypeError);
  });

  it('never keeps a process alive: a script that observes and never closes exits by itself', async () => {
    const code = [
      "import { consoleExporter } from './src/console/exporter.ts';",
      "const x = consoleExporter({ url: 'http://127.0.0.1:9/v1/events', key: 'k', flushMs: 60000, log: () => {} });",
      "x.observe({ v: 1, ts: 1, projectId: 'p', traceId: '0'.repeat(32), spanId: '0'.repeat(16), runId: '0'.repeat(16), type: 'run.start', name: 'agent.run' });",
      "console.log('observed');",
    ].join('\n');
    const t0 = Date.now();
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: process.cwd(), timeout: 15_000 });
    expect(stdout.trim()).toBe('observed');
    expect(Date.now() - t0).toBeLessThan(15_000);
  });
});

// ---------------------------------------------------------------------------------------------- the observer contract
describe('consoleExporter — observer contract (done-when 2)', () => {
  it('observe never throws: an event that cannot be serialised is counted as dropped', async () => {
    const fc = await fakeConsole(() => ({ status: 200, store: true }));
    const x = make({ url: fc.url });
    const circular = ev() as unknown as Record<string, unknown>;
    circular['self'] = circular;
    const big = { ...ev(), n: 10n } as unknown as StewardEvent;
    expect(() => x.observe(circular as unknown as StewardEvent)).not.toThrow();
    expect(() => x.observe(big)).not.toThrow();
    x.observe(ev());
    await x.flush();
    expect(x.stats()).toMatchObject({ dropped: 2, sent: 1 });
  });

  it('a run with the exporter attached returns exactly what a run without it returns', async () => {
    const fc = await fakeConsole(() => ({ status: 200, store: true }));
    const echo: LoopTool = { name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute(args) { return `R:${String(args['x'])}`; } };
    const script = (): ScriptedTurn[] => [
      { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'echo', arguments: '{"x":"a"}' } }], usage: { promptTokens: 100, completionTokens: 20 } },
      { kind: 'assistant', content: 'done', usage: { promptTokens: 1000, completionTokens: 50 } },
    ];
    const plainEvents: unknown[] = [];
    const plainTools: unknown[] = [];
    const plain = await runLoop('sys', 'hi', { provider: new MockProvider(script()), tools: [echo], onEvent: (e) => plainEvents.push(e), onTool: (t) => plainTools.push(t) });
    const x = make({ url: fc.url });
    const telEvents: unknown[] = [];
    const telTools: unknown[] = [];
    const withExp = await runLoop('sys', 'hi', { provider: new MockProvider(script()), tools: [echo], onEvent: (e) => telEvents.push(e), onTool: (t) => telTools.push(t), telemetry: createTelemetry({ projectId: 'pa', observers: [x.observe] }) });
    expect({ ...withExp, wallMs: 0 }).toEqual({ ...plain, wallMs: 0 });
    expect(telEvents).toEqual(plainEvents);
    expect(telTools).toEqual(plainTools);
    await x.flush();
    expect([...fc.stored.values()].map((e) => e.type).sort()).toEqual(['model.end', 'model.end', 'model.start', 'model.start', 'run.end', 'run.start', 'tool.end', 'tool.start']);
  });
});

// ---------------------------------------------------------------------------------------------- run content (4.1)
describe('consoleExporter — run content (phase 4 stage 4.1, 11.2-5)', () => {
  const ack = (r: Req, content: 'on' | 'off' | null, contentRejected: Array<{ index: number; code: string }> = []): Answer =>
    ({ status: 200, body: { accepted: r.events.length, rejected: [], contentRejected, ...(content !== null ? { content } : {}) } });
  const echoTool = (result: (i: number) => string): LoopTool => {
    let i = 0;
    return { name: 'echo', description: 'echo', parameters: { type: 'object' }, async execute() { return result(i++); } };
  };
  const calls = (n: number): ScriptedTurn[] => [
    ...Array.from({ length: n }, (_, i): ScriptedTurn => ({ kind: 'assistant', content: null, toolCalls: [{ id: `c${i}`, type: 'function', function: { name: 'echo', arguments: `{"i":${i}}` } }] })),
    { kind: 'assistant', content: 'done' },
  ];
  async function run(x: ReturnType<typeof consoleExporter>, n = 1, result: (i: number) => string = (i) => `r${i}`): Promise<void> {
    const telemetry = createTelemetry({ projectId: 'pa', observers: [x.observe], interceptors: [...x.interceptors] });
    await runLoop('sys', 'hi', { provider: new MockProvider(calls(n)), tools: [echoTool(result)], telemetry });
  }

  it('the body is { events, content, exporter }; content items never appear in events (and without content the body is unchanged)', async () => {
    const fc = await fakeConsole((r) => ack(r, 'on'));
    const x = make({ url: fc.url, flushMs: 60_000, content: true });
    await run(x);
    await x.close();
    expect(fc.reqs.length).toBeGreaterThanOrEqual(2);
    for (const r of fc.reqs) {
      expect(Object.keys(r.body)).toEqual(['events', 'content', 'exporter']);
      expect(r.events.every((e) => (e as { type: string }).type !== 'content')).toBe(true);
      expect((r.body['content'] as Array<{ type: string }>).every((c) => c.type === 'content')).toBe(true);
    }
    expect(fc.reqs.flatMap((r) => r.body['content'] as unknown[]).length).toBe(x.stats().contentSent);
    expect(x.stats().contentSent).toBeGreaterThan(0);
    const plain = await fakeConsole((r) => ack(r, 'on'));
    const y = make({ url: plain.url, flushMs: 60_000 });
    await run(y);
    await y.close();
    for (const r of plain.reqs) expect(Object.keys(r.body)).toEqual(['events', 'exporter']);
    expect(y.interceptors).toEqual([]);
    expect(y.stats()).toMatchObject({ contentState: 'disabled', contentSent: 0 });
  });

  it.each([['on', 'on'], ['off', 'off'], [null, 'unsupported']] as const)('the ack\'s content field %s sets the state %s', async (field, state) => {
    const fc = await fakeConsole((r) => ack(r, field));
    const x = make({ url: fc.url, flushMs: 60_000, content: true });
    expect(x.stats().contentState).toBe('unknown');
    await run(x);
    await x.flush();
    expect(x.stats().contentState).toBe(state);
    await x.close();
    if (state !== 'on') expect(fc.reqs.flatMap((r) => r.body['content'] as unknown[])).toEqual([]);
  });

  it('contentRejected counts into rejected (and contentRejected), never into sent', async () => {
    const fc = await fakeConsole((r) => ack(r, 'on', (r.body['content'] as unknown[]).length > 0 ? [{ index: 0, code: 'CONTENT_OFF' }, { index: 2, code: 'CONTENT_OFF' }] : []));
    const x = make({ url: fc.url, flushMs: 60_000, content: true });
    await run(x);
    await x.close();
    const posted = fc.reqs.flatMap((r) => r.body['content'] as unknown[]).length;
    const events = fc.reqs.flatMap((r) => r.events).length;
    expect(x.stats()).toMatchObject({ rejected: 2, contentRejected: 2, contentSent: posted - 2, sent: events });
  });

  it('batches stay ≤ 512 KiB with 64 KiB content items', async () => {
    const fc = await fakeConsole((r) => ack(r, 'on'));
    const x = make({ url: fc.url, flushMs: 60_000, content: true });
    await run(x, 10, (i) => `${i} ${'word '.repeat(40_000)}`); // 200 KiB results → items cut to 64 KiB
    await x.close();
    const items = fc.reqs.flatMap((r) => r.body['content'] as Array<{ kind: string; truncated: boolean }>);
    expect(items.filter((c) => c.kind === 'tool.result' && c.truncated)).toHaveLength(10);
    expect(fc.reqs.filter((r) => (r.body['content'] as unknown[]).length > 1).length).toBeGreaterThan(1); // more than one content batch
    expect(fc.maxBody).toBeLessThanOrEqual(512 * 1024 + 512);
    expect(x.stats()).toMatchObject({ contentDropped: 0, dropped: 0 });
  });
});
