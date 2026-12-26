/** steward serve S2 chunk D (plan D5/D6, §6.1): Console agents and MCP tools in `steward serve`. A fake Console (real
 *  HTTP, port 0) serves `GET /v1/agents/:id/aliases/:alias`; S1's stdio MCP fixture is a real child process. */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { runStewardCli, type StewardCliIo } from '../src/serve/cli.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = pathToFileURL(join(ROOT, 'src', 'index.ts')).href;
const HELP = pathToFileURL(join(ROOT, 'test', 'helpers', 'serve-provider.ts')).href;
const FIXTURE = join(ROOT, 'test', 'fixtures', 'mcp', 'stdio-server.mjs');
const STATIC = `static-${'s'.repeat(40)}`;

let fake: http.Server;
let consoleUrl = '';
let dir = '';
const agentReqs: string[] = [];

beforeAll(async () => {
  fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]!;
      const send = (status: number, body: unknown, headers: Record<string, string> = {}): void => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
      if (path === '/v1/events') { send(200, { accepted: (JSON.parse(raw) as { events: unknown[] }).events.length, rejected: [], contentRejected: [], content: 'off' }); return; }
      if (path === '/v1/serve/authorize') { send(200, { active: false }); return; }
      const m = /^\/v1\/agents\/([^/]+)\/aliases\/([^/]+)$/.exec(path);
      if (m) {
        agentReqs.push(path);
        if (m[1] !== 'writer') { send(404, { code: 'AGENT_NOT_FOUND', status: 404 }); return; }
        send(200, { agentId: 'writer', alias: m[2], version: 3, config: { systemPrompt: 'console prompt', model: 'scripted-model', tools: ['docs__search', 'docs__slow'], params: {} }, createdAt: '2026-12-26T00:00:00.000Z' },
          { etag: '"v3"', 'cache-control': 'private, no-cache' });
        return;
      }
      send(404, { code: 'NOT_FOUND' });
    });
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', ok));
  consoleUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-agents-'));
  // the model: a tool result → answers with it; the Console prompt → calls the MCP tool named in the input; else answers
  const provider = `new ScriptedStreamProvider((_n, msgs) => {
    const last = msgs[msgs.length - 1];
    // after the slow call, one more MCP call: it starts DURING the drain, so MCP must still be open then
    if (last?.role === 'tool' && String(last.content) === 'done') return { kind: 'text', deltas: [''], toolCalls: [{ id: 'c2', type: 'function', function: { name: 'docs__search', arguments: '{"q":"again"}' } }] };
    if (last?.role === 'tool') return { kind: 'text', deltas: ['answer: ' + String(last.content)] };
    const all = JSON.stringify(msgs);
    if (all.includes('console prompt')) return all.includes('slowly')
      ? { kind: 'text', deltas: [''], toolCalls: [{ id: 'c1', type: 'function', function: { name: 'docs__slow', arguments: '{"ms":400}' } }] }
      : { kind: 'text', deltas: [''], toolCalls: [{ id: 'c1', type: 'function', function: { name: 'docs__search', arguments: '{"q":"hi"}' } }] };
    return { kind: 'text', deltas: [all.includes('fallback prompt') ? 'fallback' : 'code'] };
  })`;
  writeFileSync(join(dir, 'agents.ts'), `import { defineServe } from '${SRC}';\nimport { ScriptedStreamProvider } from '${HELP}';\nexport default defineServe({
  provider: ${provider},
  mcpServers: { docs: { command: ${JSON.stringify(process.execPath)}, args: [${JSON.stringify(FIXTURE)}], permission: 'read' } },
  agents: {
    writer: { console: { agentId: 'writer', alias: 'prod' } },
    missing: { console: { agentId: 'nobody', alias: 'prod' } },
    fb: { console: { agentId: 'nobody', alias: 'prod' }, fallback: { systemPrompt: 'fallback prompt', model: 'scripted-model', tools: [], params: {} } },
  },
});\n`);
  writeFileSync(join(dir, 'bad-mcp.ts'), `import { defineServe, MockProvider } from '${SRC}';\nexport default defineServe({ provider: new MockProvider([]), mcpServers: { gone: { command: ${JSON.stringify(join(dir, 'no-such-binary'))} } }, agents: { a: { systemPrompt: 'p', model: 'mock-model' } } });\n`);
});
afterAll(async () => { await new Promise((r) => fake.close(r)); rmSync(dir, { recursive: true, force: true }); });

function io(argv: string[], env: Record<string, string>): StewardCliIo & { outText: () => string; errText: () => string; stop: () => void } {
  let out = ''; let err = '';
  const handlers = new Map<string, () => void>();
  return {
    argv, cwd: dir, env: { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_AUTH: 'static', STEWARD_SERVE_KEY: STATIC, STEWARD_CONSOLE_URL: consoleUrl, STEWARD_CONSOLE_KEY: `stw_${'1'.repeat(16)}_${'k'.repeat(32)}`, STEWARD_CONSOLE_PROJECT: 'p1', ...env },
    out: (s) => { out += s; }, err: (s) => { err += s; }, onSignal: (sig, fn) => { handlers.set(sig, fn); },
    outText: () => out, errText: () => err, stop: () => { handlers.get('SIGTERM')?.(); },
  };
}
async function until(cond: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); }
}
const portOf = (t: string): number => Number(/listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(t)?.[1]);

describe('Console agents and MCP tools in steward serve', () => {
  it('a Console agent runs its loaded version with the MCP tool it allows; a missing one is 503 AGENT_UNAVAILABLE; a fallback serves until the Console has it; MCP stays up through the drain', async () => {
    const a = io(['serve', 'agents.ts'], { STEWARD_SERVE_DRAIN_MS: '5000' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0 || a.errText().includes('steward serve:'));
    expect(a.outText()).toMatch(/^mcp servers: docs$/m);
    const base = `http://127.0.0.1:${portOf(a.outText())}`;
    const call = (path: string, body?: unknown) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${STATIC}`, 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    let stopped = false;
    try {
      const w = (await (await call('/v1/runs', { agent: 'writer', input: 'look it up', mode: 'wait' })).json()) as { run: Record<string, unknown> };
      expect(w.run).toMatchObject({ status: 'succeeded', answer: 'answer: found hi', agentVersion: '3' });
      const miss = await call('/v1/runs', { agent: 'missing', input: 'x', mode: 'wait' });
      expect([miss.status, ((await miss.json()) as { code: string }).code, miss.headers.get('retry-after')]).toEqual([503, 'AGENT_UNAVAILABLE', '5']);
      const fb = (await (await call('/v1/runs', { agent: 'fb', input: 'x', mode: 'wait' })).json()) as { run: Record<string, unknown> };
      expect(fb.run).toMatchObject({ status: 'succeeded', answer: 'fallback', agentVersion: 'fallback' });
      // a run whose MCP call is in flight when SIGTERM comes: the drain lets it finish (MCP closes after the drain)
      const bg = (await (await call('/v1/runs', { agent: 'writer', input: 'slowly please', mode: 'background' })).json()) as { run: { id: string } };
      const waitP = call(`/v1/runs/${bg.run.id}/wait`).catch(() => null);
      await new Promise((r) => setTimeout(r, 100)); // the tool call has started (400 ms in the child)
      a.stop(); stopped = true;
      expect(await done).toBe(0);
      void waitP;
      const { default: Database } = await import('better-sqlite3');
      const db = new Database(join(dir, '.steward', 'serve.db'), { readonly: true });
      expect(db.prepare('SELECT status, answer FROM steward_serve_runs WHERE id = ?').get(bg.run.id)).toEqual({ status: 'succeeded', answer: 'answer: found again' });
      db.close();
    } finally {
      if (!stopped) { a.stop(); await done; }
    }
  });

  it('an MCP server that cannot start refuses startup with its code and the server name', async () => {
    const a = io(['serve', 'bad-mcp.ts'], {});
    expect(await runStewardCli(a)).toBe(1);
    expect(a.errText()).toMatch(/^steward serve: SERVE_MCP_CONNECT: .*gone/);
  });
});
