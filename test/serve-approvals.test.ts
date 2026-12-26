/** steward serve S2 chunk D (plan D12, §7, S1 approvals + option 1): approvals in serve. One process-wide Console
 *  exporter gates by the calling agent's OWN `approvals.tools` (the predicate's `ctx.traceId` → run → agent): agent A is
 *  gated on `refund`, agent B (same tool, no approvals) runs it ungated. A gated run shows `waiting_approval` and the
 *  `approval.waiting` / `approval.settled` events. The fake Console is real HTTP on port 0. */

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
const TOOLS = pathToFileURL(join(ROOT, 'src', 'tools.ts')).href;
const HELP = pathToFileURL(join(ROOT, 'test', 'helpers', 'serve-provider.ts')).href;
const STATIC = `static-${'s'.repeat(40)}`;

interface Row { id: string; tool: string; traceId: string; state: string; expiresAt: number }
const rows = new Map<string, Row>();
const waiters = new Set<() => void>();
let fake: http.Server;
let consoleUrl = '';
let dir = '';

beforeAll(async () => {
  fake = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => { raw += c; });
    req.on('end', () => {
      const send = (status: number, body: unknown): void => { if (!res.writableEnded) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); } };
      const [path, query = ''] = (req.url ?? '').split('?');
      const view = (r: Row) => ({ id: r.id, state: r.state, expiresAt: new Date(r.expiresAt).toISOString(), ...(r.state === 'approved' ? { decision: { by: 'ana' } } : {}) });
      if (path === '/v1/events') { const b = JSON.parse(raw) as { events: unknown[] }; send(200, { accepted: b.events.length, rejected: [], contentRejected: [], content: 'off' }); return; }
      if (path === '/v1/serve/authorize') { send(200, { active: false }); return; }
      if (req.method === 'POST' && path === '/v1/approvals') {
        const b = JSON.parse(raw) as Record<string, unknown>;
        const r: Row = { id: `00000000-0000-4000-8000-${String(rows.size + 1).padStart(12, '0')}`, tool: String(b['tool']), traceId: String(b['traceId']), state: 'pending', expiresAt: Date.now() + Math.min(Number(b['expiresInMs']), 600_000) };
        rows.set(r.id, r);
        send(201, view(r));
        return;
      }
      const m = /^\/v1\/approvals\/([^/]+)$/.exec(path!);
      const r = m ? rows.get(decodeURIComponent(m[1]!)) : undefined;
      if (m && !r) { send(404, { code: 'NOT_FOUND' }); return; }
      if (req.method === 'GET' && r) {
        const wait = Number(new URLSearchParams(query).get('wait') ?? 0) * 1_000;
        if (r.state !== 'pending') { send(200, view(r)); return; }
        const fin = (): void => { clearTimeout(t); waiters.delete(fin); send(200, view(r)); };
        const t = setTimeout(fin, Math.min(wait, 2_000));
        waiters.add(fin);
        res.on('close', () => { clearTimeout(t); waiters.delete(fin); });
        return;
      }
      if (req.method === 'DELETE' && r) { if (r.state === 'pending') r.state = 'cancelled'; send(200, { state: r.state }); return; }
      send(404, { code: 'NOT_FOUND' });
    });
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', ok));
  consoleUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-approvals-'));
  const tools = `const tools = new ToolRegistry().register({ name: 'refund', description: 'refund', parameters: { type: 'object' }, permission: 'act', execute: async () => { const g = globalThis as { __refunds?: number }; g.__refunds = (g.__refunds ?? 0) + 1; return 'refunded'; } });`;
  const provider = `new ScriptedStreamProvider((_n, msgs) => msgs[msgs.length - 1]?.role === 'tool' ? { kind: 'text', deltas: ['done'] } : { kind: 'text', deltas: [''], toolCalls: [{ id: 'c1', type: 'function', function: { name: 'refund', arguments: '{}' } }] })`;
  const agent = (extra: string) => `{ systemPrompt: 'p', model: 'scripted-model', tools: ['refund'], policy: { name: 'act', allows: 'act' }${extra} }`;
  writeFileSync(join(dir, 'agents.ts'), `import { defineServe } from '${SRC}';\nimport { ToolRegistry } from '${TOOLS}';\nimport { ScriptedStreamProvider } from '${HELP}';\n${tools}\nexport default defineServe({ provider: ${provider}, tools, agents: { a: ${agent(", approvals: { tools: ['refund'] }")}, b: ${agent('')} } });\n`);
  writeFileSync(join(dir, 'no-console.ts'), `import { defineServe } from '${SRC}';\nimport { ToolRegistry } from '${TOOLS}';\nimport { ScriptedStreamProvider } from '${HELP}';\n${tools}\nexport default defineServe({ provider: ${provider}, tools, agents: { a: ${agent(", approvals: { tools: ['refund'] }")} } });\n`);
});
afterAll(async () => { for (const w of [...waiters]) w(); await new Promise((r) => fake.close(r)); rmSync(dir, { recursive: true, force: true }); });

function io(argv: string[], env: Record<string, string>): StewardCliIo & { outText: () => string; errText: () => string; stop: () => void } {
  let out = ''; let err = '';
  const handlers = new Map<string, () => void>();
  return {
    argv, env: { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_DRAIN_MS: '0', ...env }, cwd: dir,
    out: (s) => { out += s; }, err: (s) => { err += s; }, onSignal: (sig, fn) => { handlers.set(sig, fn); },
    outText: () => out, errText: () => err, stop: () => { handlers.get('SIGTERM')?.(); },
  };
}
async function until(cond: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); }
}
const portOf = (t: string): number => Number(/listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(t)?.[1]);
const refunds = (): number => (globalThis as { __refunds?: number }).__refunds ?? 0;

describe('approvals in steward serve (option 1: each agent its own list)', () => {
  it('agent B runs refund ungated; agent A waits (waiting_approval, approval.waiting), then runs it once approved (approval.settled)', async () => {
    const a = io(['serve', 'agents.ts'], { STEWARD_SERVE_AUTH: 'static', STEWARD_SERVE_KEY: STATIC, STEWARD_CONSOLE_URL: consoleUrl, STEWARD_CONSOLE_KEY: `stw_${'1'.repeat(16)}_${'k'.repeat(32)}`, STEWARD_CONSOLE_PROJECT: 'p1' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0 || a.errText().includes('steward serve:'));
    const base = `http://127.0.0.1:${portOf(a.outText())}`;
    const call = async (method: string, path: string, body?: unknown) => fetch(base + path, { method, headers: { authorization: `Bearer ${STATIC}`, 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    try {
      const before = refunds();
      const b = (await (await call('POST', '/v1/runs', { agent: 'b', input: 'refund it', mode: 'wait' })).json()) as { run: { status: string; answer: string } };
      expect([b.run.status, b.run.answer]).toEqual(['succeeded', 'done']);
      expect(refunds()).toBe(before + 1);
      expect(rows.size).toBe(0); // B's call never reached the approvals inbox

      const bg = (await (await call('POST', '/v1/runs', { agent: 'a', input: 'refund it', mode: 'background' })).json()) as { run: { id: string } };
      const id = bg.run.id;
      await until(async () => ((await (await call('GET', `/v1/runs/${id}`)).json()) as { run: { status: string } }).run.status === 'waiting_approval');
      expect(refunds()).toBe(before + 1); // not yet
      const row = [...rows.values()][0]!;
      expect(row.tool).toBe('refund');
      row.state = 'approved';
      for (const w of [...waiters]) w();
      const end = (await (await call('GET', `/v1/runs/${id}/wait`)).json()) as { run: { status: string; answer: string } };
      expect([end.run.status, end.run.answer]).toEqual(['succeeded', 'done']);
      expect(refunds()).toBe(before + 2);
      const ev = sse(await (await call('GET', `/v1/runs/${id}/events`)).text()).filter((x) => x.event);
      const names = ev.map((x) => x.event);
      expect(names).toEqual(expect.arrayContaining(['approval.waiting', 'approval.settled']));
      expect(names.indexOf('approval.waiting')).toBeLessThan(names.indexOf('approval.settled'));
      expect(ev.find((x) => x.event === 'approval.waiting')!.data).toMatchObject({ approvalId: row.id, tool: 'refund' });
      expect(ev.find((x) => x.event === 'approval.settled')!.data).toEqual({ approvalId: row.id, outcome: 'approved' });
      expect(ev.filter((x) => x.event === 'run.status').map((x) => (x.data as { status: string }).status)).toEqual(['waiting_approval', 'running']);
    } finally {
      a.stop();
      expect(await done).toBe(0);
    }
  });

  it('an agent with approvals and no Console refuses startup (approvals need the Console inbox)', async () => {
    const a = io(['serve', 'no-console.ts'], {});
    expect(await runStewardCli(a)).toBe(1);
    expect(a.errText()).toMatch(/^steward serve: SERVE_ENTRY_INVALID: no-console\.ts: agents\.a: approvals need STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY\n$/);
  });
});
