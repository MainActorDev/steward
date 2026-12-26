/** steward serve S2 (owner decisions on dead controls): each run goes to its agent's model through the model router,
 *  startup refuses an agent model the provider can't serve, a Console version naming an unservable model keeps the last
 *  good version, and a Console version's params reach the model (unknown keys and invalid values logged once per agent
 *  and dropped). The model endpoint is a local OpenAI-compatible HTTP server that records each request body. */

import { describe, expect, it, afterEach, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { closeServeApps, serveApp } from './helpers/serve-app.ts';
import { ModelRouter, MockProvider, type Provider } from '../src/provider/index.ts';
import type { AgentLoader, AgentSnapshot, AgentConfig } from '../src/console/agents.ts';
import { agentModelProblem } from '../src/serve/models.ts';
import { runStewardCli } from '../src/serve/cli.ts';

const servers: Server[] = [];
afterEach(async () => { await closeServeApps(); await Promise.all(servers.splice(0).map((s) => new Promise((r) => { s.closeAllConnections(); s.close(r); }))); });

async function modelEndpoint(): Promise<{ url: string; bodies: Array<Record<string, unknown>> }> {
  const bodies: Array<Record<string, unknown>> = [];
  const s = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString(); });
    req.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      bodies.push(body);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: `from ${String(body['model'])}` }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, bodies };
}

function router(url: string): ModelRouter {
  return new ModelRouter({ env: { K: 'k' } }, {
    version: 2, defaultCombo: 'fast',
    providers: [{ id: 'o', kind: 'openai', baseUrl: url, apiKeyEnv: 'K' }],
    models: [
      { id: 'fast', provider: 'o', model: 'm-fast', priority: 1, enabled: true },
      { id: 'smart', provider: 'o', model: 'm-smart', priority: 1, enabled: true },
      { id: 'off', provider: 'o', model: 'm-off', priority: 1, enabled: false },
    ],
    combos: [],
  });
}

/** a loader whose current snapshot the test sets (the real loader's refresh is tested in console-agents) */
function loader(): AgentLoader & { set: (version: number, config: Partial<AgentConfig>) => void } {
  let snap: AgentSnapshot | null = null;
  return {
    set: (version, config) => {
      const full: AgentConfig = { systemPrompt: 'console prompt', model: 'fast', tools: [], params: {}, ...config };
      snap = Object.freeze({ agentId: 'ag_writer', alias: 'prod', version: String(version), config: full, agentRef: { id: 'ag_writer', version: String(version) }, source: 'console', loadedAt: 0 }) as AgentSnapshot;
    },
    ready: async () => snap!, current: () => snap, close: async () => {},
    stats: () => ({}) as ReturnType<AgentLoader['stats']>,
  };
}

const run = (agent: string) => ({ agent, input: 'hi', mode: 'wait' });

describe('per-agent model', () => {
  it('each run goes to its own agent\'s model', async () => {
    const ep = await modelEndpoint();
    const app = await serveApp([], { provider: router(ep.url), agent: { model: 'fast' }, agents: { writer: { systemPrompt: 'w', model: 'smart' } } });
    const a = await app.call('POST', '/v1/runs', 'a', run('support'));
    const b = await app.call('POST', '/v1/runs', 'a', run('writer'));
    expect([a.json['run'].answer, b.json['run'].answer]).toEqual(['from m-fast', 'from m-smart']);
    expect(ep.bodies.map((x) => x['model'])).toEqual(['m-fast', 'm-smart']);
  });

  it('agentModelProblem names the agent and the model the provider can\'t serve', () => {
    const r = router('http://127.0.0.1:1');
    expect(agentModelProblem({ provider: r, agents: { a: { systemPrompt: 'p', model: 'fast' } } })).toBeNull();
    expect(agentModelProblem({ provider: r, agents: { a: { systemPrompt: 'p', model: 'fast' }, b: { systemPrompt: 'p', model: 'nope' } } })).toMatch(/^agents\.b: model "nope": /);
    expect(agentModelProblem({ provider: r, agents: { c: { systemPrompt: 'p', model: 'off' } } })).toMatch(/^agents\.c: model "off": /);
    expect(agentModelProblem({ provider: new MockProvider([]), agents: { d: { systemPrompt: 'p', model: 'gpt-x' } } })).toMatch(/^agents\.d: model "gpt-x": the provider serves only "mock-model"/);
    expect(agentModelProblem({ provider: new MockProvider([]), agents: { d: { systemPrompt: 'p', model: 'mock-model' } } })).toBeNull();
    expect(agentModelProblem({ provider: r, agents: { e: { console: { agentId: 'ag_1', alias: 'prod' }, fallback: { systemPrompt: 'p', model: 'nope', tools: [], params: {} } } } })).toMatch(/^agents\.e\.fallback: model "nope": /);
  });

  it('steward serve refuses startup with SERVE_ENTRY_INVALID naming the agent and model', async () => {
    const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-models-'));
    try {
      const src = pathToFileURL(join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'index.ts')).href;
      writeFileSync(join(dir, 'agents.ts'), `import { defineServe, MockProvider } from '${src}';\nexport default defineServe({ provider: new MockProvider([]), agents: { support: { systemPrompt: 'p', model: 'gpt-x' } } });\n`);
      let err = '';
      const code = await runStewardCli({ argv: ['serve', 'agents.ts'], cwd: dir, env: { STEWARD_SERVE_PORT: '0' }, out: () => {}, err: (s) => { err += s; }, onSignal: () => {} });
      expect(code).toBe(1);
      expect(err).toMatch(/^steward serve: SERVE_ENTRY_INVALID: .*agents\.support: model "gpt-x": /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('a Console version naming a model the provider can\'t serve keeps the last good version (logged once); a first version like that is AGENT_UNAVAILABLE', async () => {
    const ep = await modelEndpoint();
    const l = loader();
    const fresh = loader();
    const app = await serveApp([], { provider: router(ep.url), agents: { writer: { console: { agentId: 'ag_writer', alias: 'prod' } }, fresh: { console: { agentId: 'ag_fresh', alias: 'prod' } } }, consoleAgents: new Map([['writer', l], ['fresh', fresh]]) });
    l.set(1, { model: 'fast' });
    expect((await app.call('POST', '/v1/runs', 'a', run('writer'))).json['run']).toMatchObject({ answer: 'from m-fast', agentVersion: '1' });
    l.set(2, { model: 'gone' });
    for (let i = 0; i < 2; i++) expect((await app.call('POST', '/v1/runs', 'a', run('writer'))).json['run']).toMatchObject({ answer: 'from m-fast', agentVersion: '1' });
    expect(app.logs.filter((x) => x.includes('serve.agent_version_unservable'))).toEqual(['serve.agent_version_unservable agent=writer version=2 model="gone" kept=1']);
    l.set(3, { model: 'smart' });
    expect((await app.call('POST', '/v1/runs', 'a', run('writer'))).json['run']).toMatchObject({ answer: 'from m-smart', agentVersion: '3' });
    fresh.set(1, { model: 'gone' });
    const r = await app.call('POST', '/v1/runs', 'a', run('fresh'));
    expect([r.status, r.json['code']]).toEqual([503, 'AGENT_UNAVAILABLE']);
    expect(ep.bodies.map((x) => x['model'])).toEqual(['m-fast', 'm-fast', 'm-fast', 'm-smart']);
  });
});

describe('Console agent params', () => {
  it('reach the model call; unknown keys and invalid values are logged once per agent (key only) and dropped', async () => {
    const ep = await modelEndpoint();
    const l = loader();
    const app = await serveApp([], { provider: router(ep.url), agents: { writer: { console: { agentId: 'ag_writer', alias: 'prod' } } }, consoleAgents: new Map([['writer', l]]) });
    l.set(1, { params: { temperature: 0.2, max_tokens: 64, top_k: 3, presence_penalty: 9, seed: 1.5, tone: 'friendly', stop: null } });
    for (let i = 0; i < 2; i++) await app.call('POST', '/v1/runs', 'a', run('writer'));
    for (const b of ep.bodies) {
      expect(b).toMatchObject({ temperature: 0.2, max_tokens: 64 });
      for (const k of ['top_k', 'presence_penalty', 'seed', 'tone', 'stop']) expect(b).not.toHaveProperty(k);
    }
    expect(app.logs.filter((x) => x.startsWith('serve.agent_param_dropped')).sort()).toEqual([
      'serve.agent_param_dropped agent=writer key=presence_penalty reason=invalid',
      'serve.agent_param_dropped agent=writer key=seed reason=invalid',
      'serve.agent_param_dropped agent=writer key=tone reason=unknown',
      'serve.agent_param_dropped agent=writer key=top_k reason=unknown',
    ]);
    expect(app.logs.join('\n')).not.toMatch(/friendly|\b9\b|1\.5/);
  });

  it('a provider without a params list takes none: every key is logged once and dropped', async () => {
    const seen: unknown[] = [];
    const plain: Provider = { model: 'fast', complete: async (_m, _t, o) => { seen.push(o.params); return { message: { role: 'assistant', content: 'ok' }, finishReason: 'stop', usage: null }; } };
    const l = loader();
    const app = await serveApp([], { provider: plain, agents: { writer: { console: { agentId: 'ag_writer', alias: 'prod' } } }, consoleAgents: new Map([['writer', l]]) });
    l.set(1, { params: { temperature: 0.2 } });
    await app.call('POST', '/v1/runs', 'a', run('writer'));
    expect(seen).toEqual([undefined]);
    expect(app.logs.filter((x) => x.startsWith('serve.agent_param_dropped'))).toEqual(['serve.agent_param_dropped agent=writer key=temperature reason=unknown']);
  });
});

afterAll(() => {});
