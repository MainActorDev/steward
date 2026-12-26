/** steward serve S3 chunk E (plan D5, §6.4, §12c): the JSON config entry (`steward serve --config steward-serve.json`
 *  or `STEWARD_SERVE_CONFIG`). Strict (an unknown field refuses), `${env:NAME}` only inside string values (resolved
 *  after JSON parsing, so a value can never change the file's structure), the model router's registry v2 inline or by
 *  path. The CLI test starts the real command with one stdio MCP server (S1's fixture child), one HTTP MCP server (real
 *  HTTP, port 0), a Console alias (fake Console) and a model endpoint (real SSE), and runs both agents. */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { envScrubber, parseConfigEntry } from '../src/serve/config-entry.ts';
import { ServeStartupError } from '../src/serve/config.ts';
import { ModelRouter } from '../src/provider/router.ts';
import { runStewardCli, type StewardCliIo } from '../src/serve/cli.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE = join(ROOT, 'test', 'fixtures', 'mcp', 'stdio-server.mjs');
const STATIC = `static-${'s'.repeat(40)}`;
const SECRET = ['PLANTED', 'env', 'value', '7'].join('-');

const registry = (baseUrl = 'https://api.example.com/v1') => ({
  version: 2, defaultCombo: 'default',
  providers: [{ id: 'main', kind: 'openai', baseUrl, apiKeyEnv: 'PROVIDER_KEY' }],
  models: [{ id: 'fast', provider: 'main', model: 'some-model', priority: 1, enabled: true }],
  combos: [{ id: 'default', members: ['fast'], strategy: 'fallback' }],
});
const base = (extra: Record<string, unknown> = {}) => ({ version: 1, models: registry(), agents: [{ name: 'support', systemPrompt: 'p', model: 'fast' }], ...extra });

let dir = '';
beforeAll(() => { dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-config-')); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

function parse(value: unknown, env: Record<string, string> = {}) {
  return parseConfigEntry(typeof value === 'string' ? value : JSON.stringify(value), { path: 'steward-serve.json', env, dir });
}
function refusal(value: unknown, env: Record<string, string> = {}): { code: string; message: string } {
  try { parse(value, env); } catch (e) {
    if (e instanceof ServeStartupError) return { code: e.code, message: e.message };
    throw e;
  }
  throw new Error('no refusal');
}

describe('the JSON config entry: strict shape', () => {
  it('a minimal file gives a definition: agents by name, a model router from the inline registry', () => {
    const c = parse(base(), { PROVIDER_KEY: 'k' });
    expect(Object.keys(c.def.agents)).toEqual(['support']);
    expect(c.def.agents['support']).toEqual({ systemPrompt: 'p', model: 'fast' });
    expect(c.def.provider).toBeInstanceOf(ModelRouter);
    expect((c.def.provider as ModelRouter).registrySnapshot().models.map((m) => m.id)).toEqual(['fast']);
    expect([c.limits, c.mcp]).toEqual([{}, {}]);
  });

  it('an unknown field refuses startup, at the top, in an agent, in limits, in an MCP server, in tools', () => {
    const cases: Array<[unknown, RegExp]> = [
      [base({ limit: { burst: 1 } }), /^steward-serve\.json: unknown key\(s\) limit$/],
      [base({ agents: [{ name: 'a', systemPrompt: 'p', model: 'fast', tool: ['x'] }] }), /^steward-serve\.json: agents\.0: unknown key\(s\) tool$/],
      [base({ limits: { burts: 1 } }), /^steward-serve\.json: limits: unknown key\(s\) burts$/],
      [base({ mcpServers: { docs: { comand: 'node' } } }), /^steward-serve\.json: mcpServers\.docs: unknown key\(s\) comand$/],
      [base({ tools: { callTimeout: 5 } }), /^steward-serve\.json: tools: unknown key\(s\) callTimeout$/],
      [{ ...base(), version: 2 }, /^steward-serve\.json: version: /],
      [base({ agents: [] }), /^steward-serve\.json: agents: at least one agent$/],
      [base({ agents: [{ name: 'a', systemPrompt: 'p', model: 'fast' }, { name: 'a', agentId: 'ag_1', alias: 'prod' }] }), /^steward-serve\.json: agents\.1\.name: duplicate agent name a$/],
      [base({ agents: [{ name: 'Bad Name', systemPrompt: 'p', model: 'fast' }] }), /^steward-serve\.json: agents\.0\.name: /],
      [base({ models: registry(), modelsPath: 'models.json' }), /^steward-serve\.json: models, modelsPath: name one, not both$/],
      ['{ "version": 1, ', /^steward-serve\.json: not valid JSON/],
    ];
    for (const [v, re] of cases) {
      const r = refusal(v, { PROVIDER_KEY: 'k' });
      expect(r.code, String(re)).toBe('SERVE_CONFIG_INVALID');
      expect(r.message).toMatch(re);
    }
  });

  it('agents: a Console alias, a code-free agent with the shared settings; limits and tool timeouts come back', () => {
    const c = parse(base({
      agents: [
        { name: 'triage', agentId: 'ag_1', alias: 'prod', description: 'Routes.', fallback: { systemPrompt: 'fb', model: 'fast', tools: [], params: {} } },
        { name: 'support', systemPrompt: 'p', model: 'fast', tools: ['docs__search'], policy: { name: 'ro', allows: 'read' }, budget: { maxHops: 3 }, callerParams: ['temperature'], resumeOnRestart: false },
      ],
      limits: { runsPerMinute: 30, burst: 2, concurrentPerCaller: 1, concurrentRuns: 8, streamsPerRun: 2 },
      tools: { callTimeoutMs: 30_000, resultMaxBytes: 4_096, connectTimeoutMs: 5_000 },
      storage: 'sqlite:./serve.db',
    }), { PROVIDER_KEY: 'k' });
    expect(c.def.agents['triage']).toEqual({ console: { agentId: 'ag_1', alias: 'prod' }, description: 'Routes.', fallback: { systemPrompt: 'fb', model: 'fast', tools: [], params: {} } });
    expect(c.def.agents['support']).toMatchObject({ tools: ['docs__search'], policy: { name: 'ro', allows: 'read' }, budget: { maxHops: 3 }, callerParams: ['temperature'] });
    expect(c.limits).toEqual({ runsPerMinute: 30, burst: 2, concurrentPerCaller: 1, concurrentRuns: 8, streamsPerRun: 2 });
    expect(c.mcp).toEqual({ callTimeoutMs: 30_000, resultMaxBytes: 4_096, connectTimeoutMs: 5_000 });
    expect(c.def.storage).toBe('sqlite:./serve.db');
  });

  it('models: by path (relative to the config file), else the legacy single-model env, else refused', () => {
    writeFileSync(join(dir, 'models.json'), JSON.stringify(registry()));
    const { models: _m, ...noModels } = base();
    const byPath = parse({ ...noModels, modelsPath: 'models.json' });
    expect((byPath.def.provider as ModelRouter).registrySnapshot().combos[0]!.id).toBe('default');
    const legacy = parse({ ...noModels, agents: [{ name: 'a', systemPrompt: 'p', model: 'primary' }] }, { STEWARD_PROVIDER_BASE_URL: 'https://api.example.com/v1', STEWARD_MODEL: 'm', STEWARD_API_KEY: 'k' });
    expect((legacy.def.provider as ModelRouter).registrySnapshot().models[0]!.id).toBe('primary');
    expect(refusal(noModels).message).toMatch(/^steward-serve\.json: models: no model registry: add "models" or "modelsPath", or set STEWARD_PROVIDER_BASE_URL, STEWARD_MODEL and STEWARD_API_KEY$/);
    expect(refusal({ ...noModels, modelsPath: 'nope.json' }).message).toMatch(/^steward-serve\.json: modelsPath: cannot read .*nope\.json \(ENOENT\)$/);
    expect(refusal(base({ models: { ...registry(), defaultCombo: 'other' } })).message).toMatch(/^steward-serve\.json: models: defaultCombo other not in combos$/);
  });
});

describe('review L4: __proto__, constructor and prototype keys are refused anywhere, never dropped', () => {
  it('at the top, in an agent, in a fallback, in an MCP server env, in the model registry', () => {
    const raw = (json: string) => refusal(json, { PROVIDER_KEY: 'k' });
    const top = JSON.stringify(base()).slice(0, -1);
    expect(raw(`${top},"__proto__":{"x":1}}`)).toEqual({ code: 'SERVE_CONFIG_INVALID', message: 'steward-serve.json: unknown key(s) __proto__' });
    expect(raw(JSON.stringify(base()).replace('"model":"fast"}', '"model":"fast","__proto__":{"x":1}}'))).toEqual({ code: 'SERVE_CONFIG_INVALID', message: 'steward-serve.json: agents.0: unknown key(s) __proto__' });
    expect(raw(JSON.stringify(base({ mcpServers: { docs: { command: 'node', env: { A: 'b' } } } })).replace('"A":"b"', '"A":"b","constructor":"x"')).message).toBe('steward-serve.json: mcpServers.docs.env: unknown key(s) constructor');
    expect(raw(JSON.stringify(base({ agents: [{ name: 'a', agentId: 'ag_1', alias: 'prod', fallback: { systemPrompt: 'p', model: 'fast', tools: [], params: {} } }] })).replace('"params":{}', '"params":{"prototype":1}')).message).toBe('steward-serve.json: agents.0.fallback.params: unknown key(s) prototype');
    expect(raw(JSON.stringify(base()).replace('"strategy":"fallback"', '"strategy":"fallback","__proto__":null')).message).toBe('steward-serve.json: models.combos.0: unknown key(s) __proto__');
    // a value that merely says __proto__ is fine
    expect(parse(base({ agents: [{ name: 'a', systemPrompt: '__proto__', model: 'fast' }] }), { PROVIDER_KEY: 'k' }).def.agents['a']).toMatchObject({ systemPrompt: '__proto__' });
  });
});

describe('${env:NAME} only inside string values', () => {
  it('is replaced after parsing: a value with quotes and backslashes stays one string and cannot add fields', () => {
    const evil = 'x", "allowPrivateNetwork": true, "y": "\\';
    const c = parse(base({ mcpServers: { tickets: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${env:TICKETS_TOKEN}' } } } }), { TICKETS_TOKEN: evil, PROVIDER_KEY: 'k' });
    expect(c.def.mcpServers?.['tickets']).toEqual({ url: 'https://mcp.example.com/mcp', headers: { Authorization: `Bearer ${evil}` } });
  });

  it('outside a string it is not JSON: refused even when the variable is set', () => {
    const text = JSON.stringify(base()).replace('"version":1', '"version":${env:V}');
    expect(refusal(text, { V: '1', PROVIDER_KEY: 'k' })).toMatchObject({ code: 'SERVE_CONFIG_INVALID', message: expect.stringMatching(/^steward-serve\.json: not valid JSON/) });
    const inLimits = JSON.stringify(base({ limits: { burst: 1 } })).replace('"burst":1', '"burst":${env:B}');
    expect(refusal(inLimits, { B: '1', PROVIDER_KEY: 'k' }).message).toMatch(/^steward-serve\.json: not valid JSON/);
  });

  it('a number field written as "${env:B}" stays a string and is refused by the schema (no type coercion)', () => {
    expect(refusal(base({ limits: { burst: '${env:B}' } }), { B: '1', PROVIDER_KEY: 'k' }).message).toMatch(/^steward-serve\.json: limits\.burst: /);
  });

  it('keys are never interpolated; an unset, empty or malformed reference refuses with its path and name, never a value', () => {
    const c = parse(base({ mcpServers: { docs: { command: 'node', env: { '${env:K}': 'v' } } } }), { K: 'NAME', PROVIDER_KEY: 'k' });
    expect(c.def.mcpServers?.['docs']).toEqual({ command: 'node', env: { '${env:K}': 'v' } });
    const unset = refusal(base({ mcpServers: { docs: { command: 'node', env: { TOKEN: '${env:DOCS_TOKEN}', OTHER: SECRET } } } }), { PROVIDER_KEY: 'k' });
    expect(unset).toEqual({ code: 'SERVE_CONFIG_INVALID', message: 'steward-serve.json: mcpServers.docs.env.TOKEN: ${env:DOCS_TOKEN} is not set' });
    expect(refusal(base({ storage: '${env:DB}' }), { DB: '', PROVIDER_KEY: 'k' }).message).toBe('steward-serve.json: storage: ${env:DB} is not set');
    expect(refusal(base({ storage: 'sqlite:${env:bad-name}' }), { PROVIDER_KEY: 'k' }).message).toBe('steward-serve.json: storage: ${env:…} needs a variable name ([A-Za-z_][A-Za-z0-9_]*)');
    // a schema refusal after interpolation names the field, never the value it got
    const bad = refusal(base({ storage: '${env:DB}' }), { DB: SECRET, PROVIDER_KEY: 'k' });
    expect(bad.message).toMatch(/^steward-serve\.json: storage: /);
    expect(bad.message).not.toContain(SECRET);
    const reg = refusal(base({ models: { ...registry(), providers: [{ id: 'main', kind: 'openai', baseUrl: '${env:URL}', apiKeyEnv: 'K', extra: 1 }] } }), { URL: SECRET });
    expect(reg.message).not.toContain(SECRET);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// the command: stdio + HTTP MCP servers, a Console alias, a code-free agent, a model endpoint

let consoleSrv: http.Server;
let mcpSrv: http.Server;
let modelSrv: http.Server;
let consoleUrl = '';
let mcpUrl = '';
let modelUrl = '';
const mcpAuth: string[] = [];
const modelKeys: string[] = [];

beforeAll(async () => {
  consoleSrv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]!;
      const send = (status: number, body: unknown, headers: Record<string, string> = {}): void => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
      if (path === '/v1/events') { send(200, { accepted: (JSON.parse(raw) as { events: unknown[] }).events.length, rejected: [], contentRejected: [], content: 'off' }); return; }
      if (path === '/v1/agents/ag_writer/aliases/prod') {
        send(200, { agentId: 'ag_writer', alias: 'prod', version: 4, config: { systemPrompt: 'console prompt', model: 'fast', tools: ['docs__search', 'tickets__lookup'], params: {} }, createdAt: '2026-12-26T00:00:00.000Z' }, { etag: '"v4"' });
        return;
      }
      send(404, { code: 'NOT_FOUND' });
    });
  });
  mcpSrv = http.createServer((req, res) => {
    void (async () => {
      mcpAuth.push(String(req.headers.authorization ?? ''));
      const s = new McpServer({ name: 'tickets', version: '0.0.1' });
      s.registerTool('lookup', { description: 'look up a ticket', inputSchema: { id: z.string() } }, async ({ id }) => ({ content: [{ type: 'text', text: `ticket ${id} open` }] }));
      const t = new StreamableHTTPServerTransport({ enableJsonResponse: true });
      res.on('close', () => { void t.close(); void s.close(); });
      await s.connect(t);
      await t.handleRequest(req, res);
    })();
  });
  // a chat-completions endpoint: first turn calls both MCP tools, then answers with the tool results
  modelSrv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString(); });
    req.on('end', () => {
      modelKeys.push(String(req.headers.authorization ?? ''));
      const body = JSON.parse(raw) as { messages: Array<{ role: string; content: unknown }> };
      const tools = body.messages.filter((m) => m.role === 'tool').map((m) => String(m.content));
      const sys = String(body.messages[0]?.content ?? '');
      const chunk = (delta: unknown): string => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (sys.includes('console prompt') && tools.length === 0) {
        res.end(chunk({ tool_calls: [
          { index: 0, id: 'c1', type: 'function', function: { name: 'docs__search', arguments: '{"q":"refunds"}' } },
          { index: 1, id: 'c2', type: 'function', function: { name: 'tickets__lookup', arguments: '{"id":"T-9"}' } },
        ] }) + 'data: [DONE]\n\n');
        return;
      }
      res.end(chunk({ content: tools.length > 0 ? `answer: ${tools.join(' | ')}` : `plain: ${sys}` }) + 'data: [DONE]\n\n');
    });
  });
  const listen = async (s: http.Server): Promise<string> => { await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };
  [consoleUrl, mcpUrl, modelUrl] = await Promise.all([listen(consoleSrv), listen(mcpSrv), listen(modelSrv)]);
  writeFileSync(join(dir, 'steward-serve.json'), JSON.stringify({
    version: 1,
    agents: [
      { name: 'writer', agentId: 'ag_writer', alias: 'prod' },
      { name: 'helper', systemPrompt: 'helper prompt', model: 'fast' },
    ],
    models: registry(`${modelUrl}/v1`),
    mcpServers: {
      docs: { command: process.execPath, args: [FIXTURE], permission: 'read' },
      tickets: { url: `${mcpUrl}/mcp`, headers: { Authorization: 'Bearer ${env:TICKETS_TOKEN}' }, allowPrivateNetwork: true, permission: 'read' },
    },
    tools: { callTimeoutMs: 20_000, connectTimeoutMs: 10_000 },
    limits: { burst: 2, runsPerMinute: 1 },
    storage: 'sqlite:./.steward/config-serve.db',
  }, null, 2));
});
afterAll(async () => {
  await Promise.all([consoleSrv, mcpSrv, modelSrv].map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); })));
});

function io(argv: string[], env: Record<string, string>): StewardCliIo & { outText: () => string; errText: () => string; stop: () => void } {
  let out = ''; let err = '';
  const handlers = new Map<string, () => void>();
  return {
    argv, cwd: dir,
    env: { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_AUTH: 'static', STEWARD_SERVE_KEY: STATIC, STEWARD_CONSOLE_URL: consoleUrl, STEWARD_CONSOLE_KEY: `stw_${'1'.repeat(16)}_${'k'.repeat(32)}`, STEWARD_CONSOLE_PROJECT: 'p1', TICKETS_TOKEN: SECRET, PROVIDER_KEY: 'provider-key-1', ...env },
    out: (s) => { out += s; }, err: (s) => { err += s; }, onSignal: (sig, fn) => { handlers.set(sig, fn); },
    outText: () => out, errText: () => err, stop: () => { handlers.get('SIGTERM')?.(); },
  };
}
async function until(cond: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); }
}
const portOf = (t: string): number => Number(/listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(t)?.[1]);

describe('review L2: a value filled from ${env:…} is never printed, on any error path', () => {
  const S1 = ['PLANTED', 'model', 'value', '41'].join('-');
  const S2 = ['PLANTED', 'model', 'value', '42'].join('-');
  const S3 = ['PLANTED', 'combo', 'value', '43'].join('-');
  const S4 = ['PLANTED', 'cmd', 'value', '44'].join('-');
  const start = async (cfg: unknown, env: Record<string, string>) => {
    writeFileSync(join(dir, 'l2.json'), JSON.stringify(cfg));
    let out = ''; let err = '';
    const code = await runStewardCli({ argv: ['serve', '--config', 'l2.json'], cwd: dir, env: { STEWARD_SERVE_PORT: '0', PROVIDER_KEY: 'k', ...env }, out: (x) => { out += x; }, err: (x) => { err += x; }, onSignal: () => {} });
    return { code, text: out + err };
  };
  const reg = (extra: Record<string, unknown> = {}) => ({ ...registry(), models: [{ id: 'fast', provider: 'main', model: 'some-model', priority: 1, enabled: true }, { id: S2, provider: 'main', model: 'm2', priority: 1, enabled: true }], ...extra });

  it('the model cross-check names the field and the variable, never the model value', async () => {
    const r = await start({ version: 1, models: reg(), agents: [{ name: 'a', systemPrompt: 'p', model: '${env:M}' }] }, { M: S1 });
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/^steward serve: SERVE_CONFIG_INVALID: l2\.json: agents\.a: model "\$\{env:M\}": /);
    expect(r.text).not.toContain(S1);
  });

  it('the params cross-check names the model by its variable', async () => {
    const r = await start({ version: 1, models: reg(), agents: [{ name: 'a', systemPrompt: 'p', model: '${env:M}', params: { tone: 'x' } }] }, { M: S2 });
    expect(r.code).toBe(1);
    expect(r.text).toBe('steward serve: SERVE_CONFIG_INVALID: l2.json: agents.a.params.tone: not a parameter model "${env:M}" takes\n');
  });

  it('a model registry error quoting a value names the variable instead', () => {
    const e = refusal({ version: 1, models: { ...reg(), defaultCombo: '${env:C}' }, agents: [{ name: 'a', systemPrompt: 'p', model: 'fast' }] }, { C: S3, PROVIDER_KEY: 'k' });
    expect(e.code).toBe('SERVE_CONFIG_INVALID');
    expect(e.message).toBe('steward-serve.json: models: defaultCombo ${env:C} not in combos');
    // a value composed of two references, neither a whole word of it alone, is named by its template
    const two = refusal({ version: 1, models: { ...reg(), defaultCombo: '${env:P}${env:Q}' }, agents: [{ name: 'a', systemPrompt: 'p', model: 'fast' }] }, { P: 'PLANTEDx', Q: 'combo9', PROVIDER_KEY: 'k' });
    expect(two.message).toBe('steward-serve.json: models: defaultCombo ${env:P}${env:Q} not in combos');
  });

  it('the scrubber: regex characters, $ patterns, JSON-escaped forms, whole words only, longest first', () => {
    const scrub = envScrubber([{ template: '${env:A}', value: 'a.b+c$&(x)' }, { template: '${env:Q}', value: 'say "hi"' }, { template: '${env:W}', value: 'fast' }, { template: 'Bearer ${env:T}', value: 'Bearer tok-1' }, { template: '${env:T}', value: 'tok-1' }]);
    expect(scrub('model "a.b+c$&(x)" and aXb+c$&(x)')).toBe('model "${env:A}" and aXb+c$&(x)');
    expect(scrub(JSON.stringify('say "hi"'))).toBe('"${env:Q}"');
    expect(scrub('fast, breakfast, fast_lane')).toBe('${env:W}, breakfast, fast_lane');
    expect(scrub('header Bearer tok-1; tok-1')).toBe('header Bearer ${env:T}; ${env:T}');
    // a value that starts with a shorter one is replaced whole (the longer first, whatever the order they came in)
    expect(envScrubber([{ template: '${env:T}', value: 'tok-1' }, { template: '${env:X}', value: 'tok-1-extra' }])('tok-1-extra')).toBe('${env:X}');
  });

  it('an MCP server that cannot start, a Console alias whose id fails the pattern: no value in the line', async () => {
    const mcp = await start({ version: 1, models: reg(), agents: [{ name: 'a', systemPrompt: 'p', model: 'fast' }], mcpServers: { docs: { command: '${env:CMD}' } } }, { CMD: join(dir, S4) });
    expect(mcp.code).toBe(1);
    expect(mcp.text).toMatch(/SERVE_MCP_CONNECT/);
    expect(mcp.text).not.toContain(S4);
    const alias = refusal({ version: 1, models: reg(), agents: [{ name: 'a', agentId: '${env:A}', alias: 'prod' }] }, { A: S1, PROVIDER_KEY: 'k' });
    expect(alias.message).toMatch(/^steward-serve\.json: agents\.0\.agentId: must match /);
    expect(alias.message).not.toContain(S1);
  });
});

describe('steward serve --config', () => {
  it('starts from the JSON file (stdio + HTTP MCP servers, a Console alias, a code-free agent) and runs; limits apply; no secret is printed', async () => {
    const a = io(['serve', '--config', 'steward-serve.json'], {});
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0 || a.errText().includes('steward serve:'));
    expect(a.errText()).not.toMatch(/steward serve: [A-Z_]+:/);
    const out = a.outText();
    expect(out).toMatch(/^config: .*steward-serve\.json \(JSON\)$/m);
    expect(out).toMatch(/^agents: writer \(console ag_writer@prod\), helper \(code-free\)$/m);
    expect(out).toMatch(/^mcp servers: docs, tickets$/m);
    expect(out).toMatch(/^limits: 1 run\(s\)\/min per caller \(burst 2\), 4 concurrent per caller, 32 per process; streams 4 per run$/m);
    const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${portOf(out)}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${STATIC}`, 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    try {
      const w = (await (await call('/v1/runs', { agent: 'writer', input: 'look it up', mode: 'wait' })).json()) as { run: Record<string, unknown> };
      expect(w.run).toMatchObject({ status: 'succeeded', answer: 'answer: found refunds | ticket T-9 open', agentVersion: '4' });
      const h = (await (await call('/v1/runs', { agent: 'helper', input: 'hi', mode: 'wait' })).json()) as { run: Record<string, unknown> };
      expect(h.run).toMatchObject({ status: 'succeeded', answer: 'plain: helper prompt' });
      // limits from the file: burst 2 at 1 a minute, so the third run is refused
      const third = await call('/v1/runs', { agent: 'helper', input: 'again', mode: 'wait' });
      expect([third.status, ((await third.json()) as { code: string }).code]).toEqual([429, 'RATE_LIMITED']);
      expect(mcpAuth.length).toBeGreaterThan(0);
      expect(mcpAuth.every((x) => x === `Bearer ${SECRET}`)).toBe(true);
      expect(modelKeys.every((x) => x === 'Bearer provider-key-1')).toBe(true);
    } finally {
      a.stop();
      expect(await done).toBe(0);
    }
    expect(a.outText() + a.errText()).not.toContain(SECRET);
    expect(a.outText() + a.errText()).not.toContain('provider-key-1');
  });

  it('STEWARD_SERVE_CONFIG names the file too; an entry file AND a config, a missing file or a bad field refuse with SERVE_CONFIG_INVALID', async () => {
    const viaEnv = io(['serve'], { STEWARD_SERVE_CONFIG: 'steward-serve.json', TICKETS_TOKEN: '' });
    // the env path is read (and its ${env:} checked) before anything starts
    expect(await runStewardCli(viaEnv)).toBe(1);
    expect(viaEnv.errText()).toBe('steward serve: SERVE_CONFIG_INVALID: steward-serve.json: mcpServers.tickets.headers.Authorization: ${env:TICKETS_TOKEN} is not set\n');
    const both = io(['serve', 'agents.ts', '--config', 'steward-serve.json'], {});
    expect(await runStewardCli(both)).toBe(1);
    expect(both.errText()).toBe('steward serve: SERVE_CONFIG_INVALID: pass an entry file or a JSON config (--config / STEWARD_SERVE_CONFIG), not both\n');
    const missing = io(['serve', '--config', 'nope.json'], {});
    expect(await runStewardCli(missing)).toBe(1);
    expect(missing.errText()).toMatch(/^steward serve: SERVE_CONFIG_INVALID: nope\.json: cannot read the config file \(ENOENT\)\n$/);
    writeFileSync(join(dir, 'typo.json'), JSON.stringify({ ...base(), limts: {} }));
    const typo = io(['serve', '--config=typo.json'], {});
    expect(await runStewardCli(typo)).toBe(1);
    expect(typo.errText()).toBe('steward serve: SERVE_CONFIG_INVALID: typo.json: unknown key(s) limts\n');
    const noValue = io(['serve', '--config'], {});
    expect(await runStewardCli(noValue)).toBe(2);
  });
});
