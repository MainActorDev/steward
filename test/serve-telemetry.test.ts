/** steward serve S2 chunk D (plan D13/D14, §7 "Unstored runs", r4 N2b): Console telemetry from `steward serve`, against
 *  a real fake Console (HTTP on port 0: `/v1/serve/authorize` and `/v1/events`). A serve-key run's events carry
 *  `caller.keyId`; a static-key run's don't; an unstored run sends its events but no content; model events reach the
 *  run's SSE stream; usage and cost land on the run row. */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { runStewardCli, type StewardCliIo } from '../src/serve/cli.ts';
import { sse } from './helpers/serve-app.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = pathToFileURL(join(ROOT, 'src', 'index.ts')).href;
const HELP = pathToFileURL(join(ROOT, 'test', 'helpers', 'serve-provider.ts')).href;
const SERVE_KEY = `sk_live_${'g'.repeat(40)}`;
const KEY_ID = 'abcdef0123456789';
const STATIC = `static-${'s'.repeat(40)}`;
const MARKER = 'MARKERunstored7f3a';

type Body = { events: Array<Record<string, unknown>>; content?: Array<Record<string, unknown>> };
let console_: http.Server;
let consoleUrl = '';
const posts: Body[] = [];
let dir = '';

beforeAll(async () => {
  console_ = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => { raw += c; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/serve/authorize') {
        const { key } = JSON.parse(raw) as { key: string };
        res.end(JSON.stringify(key === SERVE_KEY ? { active: true, projectId: 'p1', keyId: KEY_ID, keyBudget: { state: 'none', spentUsd: 0, allSpentUsd: 0, softUsd: null, hardUsd: null, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z' }, limits: {} } : { active: false }));
        return;
      }
      if (req.url === '/v1/events') {
        const b = JSON.parse(raw) as Body;
        posts.push(b);
        res.end(JSON.stringify({ accepted: b.events.length, rejected: [], contentRejected: [], content: 'on' }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => console_.listen(0, '127.0.0.1', r));
  consoleUrl = `http://127.0.0.1:${(console_.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-telemetry-'));
  writeFileSync(join(dir, 'agents.ts'), `import { defineServe } from '${SRC}';\nimport { ScriptedStreamProvider } from '${HELP}';\nexport default defineServe({ provider: new ScriptedStreamProvider((_n, msgs) => ({ kind: 'text', deltas: [JSON.stringify(msgs).includes('${MARKER}') ? 'echo ${MARKER}' : 'Hello'] })), agents: { support: { systemPrompt: 'p', model: 'scripted-model' } } });\n`);
});
afterAll(async () => { await new Promise((r) => console_.close(r)); rmSync(dir, { recursive: true, force: true }); });

function io(env: Record<string, string>): StewardCliIo & { outText: () => string; errText: () => string; stop: () => void } {
  let out = ''; let err = '';
  const handlers = new Map<string, () => void>();
  return {
    argv: ['serve', 'agents.ts'], env: { STEWARD_SERVE_PORT: '0', STEWARD_CONSOLE_URL: consoleUrl, STEWARD_CONSOLE_KEY: `stw_${'1'.repeat(16)}_${'k'.repeat(32)}`, STEWARD_CONSOLE_PROJECT: 'p1', ...env },
    cwd: dir, out: (s) => { out += s; }, err: (s) => { err += s; }, onSignal: (sig, fn) => { handlers.set(sig, fn); },
    outText: () => out, errText: () => err, stop: () => { handlers.get('SIGTERM')?.(); },
  };
}
async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); }
}
const portOf = (t: string): number => Number(/listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(t)?.[1]);

async function serveOnce(env: Record<string, string>, key: string, fn: (call: (path: string, body?: unknown) => Promise<Response>) => Promise<void>): Promise<void> {
  const a = io(env);
  const done = runStewardCli(a);
  await until(() => portOf(a.outText()) > 0 || a.errText().includes('steward serve:'));
  const base = `http://127.0.0.1:${portOf(a.outText())}`;
  try {
    await fn((path, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }));
  } finally {
    a.stop();
    expect(await done).toBe(0); // the exporter is closed (flushed) on the way out
  }
}
const eventsOf = (traceIds: Set<string>) => posts.flatMap((p) => p.events).filter((e) => traceIds.has(String(e['traceId'])));
const runEndTraces = (): Set<string> => new Set(posts.flatMap((p) => p.events).filter((e) => e['type'] === 'run.end').map((e) => String(e['traceId'])));

describe('Console telemetry from steward serve', () => {
  it('a serve-key run: every event carries caller.keyId and the project; model events reach the SSE stream; usage on the run', async () => {
    posts.length = 0;
    await serveOnce({}, SERVE_KEY, async (call) => {
      const r = await call('/v1/runs', { agent: 'support', input: 'hi', mode: 'stream' });
      const ev = sse(await r.text()).filter((b) => b.event);
      expect(ev.map((b) => b.event)).toEqual(['run.start', 'model.start', 'text.delta', 'model.end', 'run.end']);
      expect(ev[1]!.data).toEqual({ model: 'scripted-model', hop: 1 });
      expect(ev[3]!.data).toMatchObject({ model: 'scripted-model', hop: 1, status: 'ok', usage: { input: 11, output: 7 }, cost: { usd: null, priced: false } });
      const runId = (ev[0]!.data as { runId: string }).runId;
      const row = (await (await call(`/v1/runs/${runId}`)).json()) as { run: Record<string, unknown> };
      expect(row.run).toMatchObject({ usage: { input: 11, cacheRead: 0, cacheWrite: 0, output: 7 }, cost: { usd: null, priced: false } });
    });
    const evs = eventsOf(runEndTraces());
    expect(evs.length).toBeGreaterThanOrEqual(4);
    for (const e of evs) expect([e['caller'], e['projectId']]).toEqual([{ keyId: KEY_ID }, 'p1']);
    expect(evs.map((e) => e['type'])).toEqual(expect.arrayContaining(['run.start', 'model.start', 'model.end', 'run.end']));
    expect(posts.flatMap((p) => p.content ?? []).length).toBeGreaterThan(0); // a stored run's content goes when the project stores it
  });

  it('a static-key run: events without caller', async () => {
    posts.length = 0;
    await serveOnce({ STEWARD_SERVE_AUTH: 'static', STEWARD_SERVE_KEY: STATIC }, STATIC, async (call) => {
      expect((await call('/v1/runs', { agent: 'support', input: 'hi', mode: 'wait' })).status).toBe(200);
    });
    const evs = eventsOf(runEndTraces());
    expect(evs.length).toBeGreaterThanOrEqual(4);
    for (const e of evs) expect(e['caller']).toBeUndefined();
  });

  it('an unstored run sends its events but no content (and no byte of the marker)', async () => {
    posts.length = 0;
    await serveOnce({}, SERVE_KEY, async (call) => {
      const r = await call('/v1/runs', { agent: 'support', input: `secret ${MARKER}`, mode: 'wait', store: false });
      expect(((await r.json()) as { run: { answer: string } }).run.answer).toBe(`echo ${MARKER}`);
    });
    const evs = eventsOf(runEndTraces());
    expect(evs.map((e) => e['type'])).toEqual(expect.arrayContaining(['run.start', 'model.end', 'run.end']));
    expect(posts.flatMap((p) => p.content ?? [])).toEqual([]);
    expect(JSON.stringify(posts)).not.toContain(MARKER);
  });

  it('a serve key answered for another project than STEWARD_CONSOLE_PROJECT: 503 SERVE_CONSOLE_PROJECT_MISMATCH, no run, /readyz not ready', async () => {
    posts.length = 0;
    await serveOnce({ STEWARD_CONSOLE_PROJECT: 'p2' }, SERVE_KEY, async (call) => {
      const r = await call('/v1/runs', { agent: 'support', input: 'hi', mode: 'wait' });
      expect([r.status, ((await r.json()) as { code: string }).code]).toEqual([503, 'SERVE_CONSOLE_PROJECT_MISMATCH']);
      expect((await call('/readyz')).status).toBe(503);
    });
    expect(posts.flatMap((p) => p.events).filter((e) => e['type'] === 'run.start')).toEqual([]);
  });

  it('STEWARD_CONSOLE_PROJECT is required with a Console (the Console rejects events of another project)', async () => {
    const a = io({ STEWARD_CONSOLE_PROJECT: '' });
    expect(await runStewardCli(a)).toBe(1);
    expect(a.errText()).toMatch(/^steward serve: SERVE_CONFIG_INVALID: STEWARD_CONSOLE_PROJECT: /);
  });
});
