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
import { agentModelProblem, agentParamsProblem } from '../src/serve/models.ts';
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
function loader(): AgentLoader & { set: (version: number, config: Partial<AgentConfig>, source?: 'console' | 'fallback') => void } {
  let snap: AgentSnapshot | null = null;
  return {
    set: (version, config, source = 'console') => {
      const full: AgentConfig = { systemPrompt: 'console prompt', model: 'fast', tools: [], params: {}, ...config };
      const v = source === 'fallback' ? 'fallback' : String(version);
      snap = Object.freeze({ agentId: 'ag_writer', alias: 'prod', version: v, config: full, agentRef: { id: 'ag_writer', version: v }, source, loadedAt: 0 }) as AgentSnapshot;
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

  it('review L5: GET /v1/agents shows each Console agent\'s version per request: the one runs use now, the refused newer one, and the fallback', async () => {
    const ep = await modelEndpoint();
    const l = loader();
    const fb = loader();
    const app = await serveApp([], {
      provider: router(ep.url), agentRoutes: true,
      agents: { support: { systemPrompt: 'p', model: 'fast' }, writer: { console: { agentId: 'ag_writer', alias: 'prod' } }, safe: { console: { agentId: 'ag_safe', alias: 'prod' } } },
      consoleAgents: new Map([['writer', l], ['safe', fb]]),
    });
    const list = async () => (await app.call('GET', '/v1/agents')).json['agents'] as Array<Record<string, unknown>>;
    expect(await list()).toEqual([{ name: 'support', source: 'code' }, { name: 'writer', source: 'console' }, { name: 'safe', source: 'console' }]);
    l.set(1, { model: 'fast' });
    fb.set(0, { model: 'fast' }, 'fallback');
    expect(await list()).toEqual([{ name: 'support', source: 'code' }, { name: 'writer', source: 'console', version: '1' }, { name: 'safe', source: 'console', version: 'fallback', fallback: true }]);
    l.set(2, { model: 'gone' }); // refused: runs stay on 1, and the listing says so
    expect((await list())[1]).toEqual({ name: 'writer', source: 'console', version: '1', refusedVersion: '2' });
    expect((await app.call('POST', '/v1/runs', 'a', run('writer'))).json['run']).toMatchObject({ agentVersion: '1' });
    l.set(3, { model: 'smart' });
    expect((await list())[1]).toEqual({ name: 'writer', source: 'console', version: '3' });
    const spec = (await app.call('GET', '/v1/openapi.json')).json as Record<string, any>;
    expect(Object.keys(spec['components']['schemas']['AgentList']['properties']['agents']['items']['properties'])).toEqual(['name', 'description', 'source', 'version', 'fallback', 'refusedVersion']);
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

describe('code agent params (S3 chunk F)', () => {
  it('reach the model call; an opted-in caller parameter on the adapter overrides the agent\'s own for that run only', async () => {
    const ep = await modelEndpoint();
    const app = await serveApp([], { provider: router(ep.url), agent: { model: 'fast', params: { temperature: 0.2, top_p: 0.5, max_tokens: 64 }, callerParams: ['temperature'] }, openaiRoutes: true });
    await app.call('POST', '/v1/runs', 'a', run('support'));
    const r = await app.call('POST', '/v1/responses', 'a', { model: 'support', input: 'hi', temperature: 0.9 });
    expect(r.status).toBe(200);
    await app.call('POST', '/v1/runs', 'a', run('support'));
    expect(ep.bodies.map((b) => [b['temperature'], b['top_p'], b['max_tokens']])).toEqual([[0.2, 0.5, 64], [0.9, 0.5, 64], [0.2, 0.5, 64]]);
    expect(app.logs.filter((x) => x.startsWith('serve.agent_param_dropped'))).toEqual([]);
  });

  it('agentParamsProblem: an unknown key or an invalid value refuses (the author can fix the file), naming the key, never the value; null means unset', () => {
    const r = router('http://127.0.0.1:1');
    const code = (params: Record<string, string | number | boolean | null>) => ({ provider: r, agents: { helper: { systemPrompt: 'p', model: 'fast', params } } });
    expect(agentParamsProblem(code({ temperature: 0.2, max_tokens: 64, stop: null }))).toBeNull();
    expect(agentParamsProblem(code({ temperature: 0.2, tone: 'friendly' }))).toBe('agents.helper.params.tone: not a parameter model "fast" takes');
    expect(agentParamsProblem(code({ temperature: 7.5 }))).toBe('agents.helper.params.temperature: not a valid value for model "fast"');
    // a Console agent's params are checked per version at run time (logged and dropped), not here
    expect(agentParamsProblem({ provider: r, agents: { c: { console: { agentId: 'ag_1', alias: 'prod' }, fallback: { systemPrompt: 'p', model: 'fast', tools: [], params: { tone: 'x' } } } } })).toBeNull();
    // a provider without a params list takes none
    const plain: Provider = { model: 'plain', complete: async () => ({ message: { role: 'assistant', content: 'ok' }, finishReason: 'stop', usage: null }) };
    expect(agentParamsProblem({ provider: plain, agents: { m: { systemPrompt: 'p', model: 'plain', params: { temperature: 0.2 } } } })).toBe('agents.m.params.temperature: not a parameter model "plain" takes');
  });

  it('steward serve refuses startup on bad params: SERVE_ENTRY_INVALID for an entry file, SERVE_CONFIG_INVALID for a JSON config; the value is never printed', async () => {
    const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-params-'));
    try {
      const src = pathToFileURL(join(fileURLToPath(new URL('..', import.meta.url)), 'src', 'index.ts')).href;
      writeFileSync(join(dir, 'agents.ts'), `import { defineServe, MockProvider } from '${src}';\nexport default defineServe({ provider: new MockProvider([]), agents: { support: { systemPrompt: 'p', model: 'mock-model', params: { tone: 'PLANTED-tone' } } } });\n`);
      writeFileSync(join(dir, 'serve.json'), JSON.stringify({ version: 1, models: { version: 2, defaultCombo: 'd', providers: [{ id: 'o', kind: 'openai', baseUrl: 'http://127.0.0.1:1', apiKeyEnv: 'K' }], models: [{ id: 'fast', provider: 'o', model: 'm', priority: 1, enabled: true }], combos: [{ id: 'd', members: ['fast'], strategy: 'fallback' }] },
        agents: [{ name: 'helper', systemPrompt: 'p', model: 'fast', params: { temperature: 'PLANTED-hot' } }] }));
      const start = async (argv: string[]) => {
        let err = '';
        const code = await runStewardCli({ argv, cwd: dir, env: { STEWARD_SERVE_PORT: '0', K: 'k' }, out: () => {}, err: (s) => { err += s; }, onSignal: () => {} });
        return { code, err };
      };
      expect(await start(['serve', 'agents.ts'])).toEqual({ code: 1, err: 'steward serve: SERVE_ENTRY_INVALID: agents.ts: agents.support.params.tone: not a parameter model "mock-model" takes\n' });
      expect(await start(['serve', '--config', 'serve.json'])).toEqual({ code: 1, err: 'steward serve: SERVE_CONFIG_INVALID: serve.json: agents.helper.params.temperature: not a valid value for model "fast"\n' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the entry file and the JSON config refuse a params value that is not a string, number, boolean or null', async () => {
    const { checkServeDefinition } = await import('../src/serve/entry.ts');
    expect(() => checkServeDefinition({ provider: new MockProvider([]), agents: { a: { systemPrompt: 'p', model: 'mock-model', params: { temperature: [1] } } } }, 'agents.ts'))
      .toThrow(/^agents\.ts: agents\.a\.params\.temperature: /);
  });
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('review M4: a picture goes only to a model marked image: true', () => {
  function imageRouter(url: string): ModelRouter {
    return new ModelRouter({ env: { K: 'k' } }, {
      version: 2, defaultCombo: 'eye',
      providers: [{ id: 'o', kind: 'openai', baseUrl: url, apiKeyEnv: 'K' }],
      models: [
        { id: 'blind', provider: 'o', model: 'm-blind', priority: 1, enabled: true, image: false },
        { id: 'plain', provider: 'o', model: 'm-plain', priority: 1, enabled: true },
        { id: 'eye', provider: 'o', model: 'm-eye', priority: 1, enabled: true, image: true },
      ],
      combos: [{ id: 'mixed', members: ['blind', 'eye'], strategy: 'fallback' }],
    });
  }
  const picture = (model: string) => ({ model, input: [{ role: 'user', content: [{ type: 'input_text', text: 'what is it?' }, { type: 'input_image', image_url: `data:image/png;base64,${PNG}` }] }] });

  it('image: false or unset → 400 image_input_unsupported naming the picture, the model never called; image: true and a combo with a reader → it reaches the model', async () => {
    const ep = await modelEndpoint();
    const app = await serveApp([], { provider: imageRouter(ep.url), agent: { model: 'blind' }, agents: { plainer: { systemPrompt: 'p', model: 'plain' }, seer: { systemPrompt: 'p', model: 'eye' }, mix: { systemPrompt: 'p', model: 'mixed' } }, openaiRoutes: true });
    for (const agent of ['support', 'plainer']) {
      const r = await app.call('POST', '/v1/responses', 'a', picture(agent));
      expect([r.status, r.json['error'].code, r.json['error'].param, r.json['error'].type], agent).toEqual([400, 'image_input_unsupported', 'input[0].content[1]', 'invalid_request_error']);
      expect(r.json['error'].message).toBe('This model does not accept image input.');
    }
    expect(ep.bodies).toEqual([]);
    for (const agent of ['seer', 'mix']) expect((await app.call('POST', '/v1/responses', 'a', picture(agent))).status, agent).toBe(200);
    expect(ep.bodies.map((b) => b['model'])).toEqual(['m-eye', 'm-eye']);
    // a text turn still runs on a blind model
    expect((await app.call('POST', '/v1/responses', 'a', { model: 'support', input: 'hi' })).status).toBe(200);
  });

  it('evaluated per run: a Console version that switches the model (or its flag) takes effect at once', async () => {
    const ep = await modelEndpoint();
    const l = loader();
    const app = await serveApp([], { provider: imageRouter(ep.url), agents: { writer: { console: { agentId: 'ag_writer', alias: 'prod' } } }, consoleAgents: new Map([['writer', l]]), openaiRoutes: true });
    l.set(1, { model: 'eye' });
    expect((await app.call('POST', '/v1/responses', 'a', picture('writer'))).status).toBe(200);
    l.set(2, { model: 'blind' });
    expect((await app.call('POST', '/v1/responses', 'a', picture('writer'))).json['error'].code).toBe('image_input_unsupported');
    l.set(3, { model: 'mixed' });
    expect((await app.call('POST', '/v1/responses', 'a', picture('writer'))).status).toBe(200);
  });

  it('the gate is the run manager\'s, so every front end gets it (the native API takes text only today)', async () => {
    const ep = await modelEndpoint();
    const app = await serveApp([], { provider: imageRouter(ep.url), agent: { model: 'blind' }, agents: { seer: { systemPrompt: 'p', model: 'eye' } } });
    const caller = { id: 'key:0123456789abcdef', keyId: '0123456789abcdef' };
    const images = [{ type: 'image' as const, mimeType: 'image/png', data: PNG }];
    expect(await app.m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true, images } as Parameters<typeof app.m.start>[0])).toEqual({ kind: 'images_refused' });
    const ok = await app.m.start({ caller, agent: 'seer', input: 'x', mode: 'wait', stored: true, images } as Parameters<typeof app.m.start>[0]);
    if (ok.kind !== 'started') throw new Error(ok.kind);
    expect((await app.m.waitFor(ok.run.id, 5_000)).answer).toBe('from m-eye');
  });

  it('a provider that is not a router reads pictures only when it says so (image: true)', async () => {
    const seen: unknown[] = [];
    const mk = (image?: boolean): Provider => ({ model: 'm', ...(image !== undefined ? { image } : {}), complete: async (msgs) => { seen.push(msgs.at(-1)); return { message: { role: 'assistant', content: 'ok' }, finishReason: 'stop', usage: null }; } });
    const blind = await serveApp([], { provider: mk(), agent: { model: 'm' }, openaiRoutes: true });
    expect((await blind.call('POST', '/v1/responses', 'a', picture('support'))).json['error'].code).toBe('image_input_unsupported');
    const seer = await serveApp([], { provider: mk(true), agent: { model: 'm' }, openaiRoutes: true });
    expect((await seer.call('POST', '/v1/responses', 'a', picture('support'))).status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it('diff check M7: every image reader cooling → a picture turn answers 503 at once with Retry-After, no request reaches the cooling model; text still runs on the healthy blind member', async () => {
    const hits: Record<string, number> = {};
    const s = createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => { raw += c.toString(); });
      req.on('end', () => {
        const model = String((JSON.parse(raw) as Record<string, unknown>)['model']);
        hits[model] = (hits[model] ?? 0) + 1;
        // the image model fails (400 for the first, so the setup is quick; 500 like the reviewer's after that)
        if (model === 'm-img') { res.writeHead(hits[model] === 1 ? 400 : 500, { 'content-type': 'application/json' }).end('{"error":{"message":"down"}}'); return; }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: `from ${model}` }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
      });
    });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const r = new ModelRouter({ env: { K: 'k' }, retry: { maxRetries: 0, initialDelayMs: 1, maxDelayMs: 1 } }, {
      version: 2, defaultCombo: 'mix', cooldownMs: 60_000,
      providers: [{ id: 'o', kind: 'openai', baseUrl: url, apiKeyEnv: 'K' }],
      models: [{ id: 'img', provider: 'o', model: 'm-img', priority: 1, enabled: true, image: true }, { id: 'txt', provider: 'o', model: 'm-txt', priority: 2, enabled: true }],
      combos: [{ id: 'mix', members: ['img', 'txt'], strategy: 'fallback' }],
    });
    const app = await serveApp([], { provider: r, agent: { model: 'mix' }, openaiRoutes: true });
    // the image model fails once and cools down; the picture never fell to the blind member
    const first = await app.call('POST', '/v1/responses', 'a', picture('support'));
    expect([first.status, first.json['status']]).toEqual([200, 'failed']);
    expect(hits).toEqual({ 'm-img': 1 });
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now();
      const res = await fetch(`${app.base}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer a', 'content-type': 'application/json' }, body: JSON.stringify(picture('support')) });
      const body = await res.json() as { error: { code: string; type: string; message: string; param: unknown } };
      expect(Date.now() - t0).toBeLessThan(500);
      expect([res.status, body.error.type, body.error.code, body.error.param]).toEqual([503, 'server_error', 'image_models_unavailable', null]);
      expect(body.error.message).toBe('Every model of this agent that reads images is cooling down after failures; retry after the Retry-After delay.');
      const after = Number(res.headers.get('retry-after'));
      expect(after).toBeGreaterThanOrEqual(55);
      expect(after).toBeLessThanOrEqual(60);
    }
    expect(hits).toEqual({ 'm-img': 1 });
    // a text turn skips the cooling reader at once, as before
    const text = await app.call('POST', '/v1/responses', 'a', { model: 'support', input: 'hi' });
    expect([text.status, text.json['status']]).toEqual([200, 'completed']);
    expect(hits).toEqual({ 'm-img': 1, 'm-txt': 1 });
    // the manager refuses it the same way for any front end (the native API takes text only)
    const caller = { id: 'key:0123456789abcdef', keyId: '0123456789abcdef' };
    const started = await app.m.start({ caller, agent: 'support', input: 'x', mode: 'wait', stored: true, images: [{ type: 'image', mimeType: 'image/png', data: PNG }] } as Parameters<typeof app.m.start>[0]);
    expect(started.kind).toBe('models_cooling');
  });

  it('diff check L5 (verified on the wire): low and high reach an OpenAI-compatible reader in the real request body; an Anthropic reader refuses low and gets auto without a detail', async () => {
    const seen: Array<{ path: string; body: Record<string, any> }> = [];
    const s = createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => { raw += c.toString(); });
      req.on('end', () => {
        seen.push({ path: req.url ?? '', body: JSON.parse(raw) as Record<string, any> });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        if (req.url?.endsWith('/v1/messages')) {
          const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
          res.end(ev('message_start', { message: { usage: { input_tokens: 3, output_tokens: 0 } } }) + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
            + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'a picture' } }) + ev('content_block_stop', { index: 0 })
            + ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }) + ev('message_stop', {}));
          return;
        }
        res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'a picture' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
      });
    });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const r = new ModelRouter({ env: { K: 'k' } }, {
      version: 2, defaultCombo: 'oai',
      providers: [{ id: 'o', kind: 'openai', baseUrl: url, apiKeyEnv: 'K' }, { id: 'a', kind: 'anthropic', baseUrl: url, apiKeyEnv: 'K' }],
      models: [{ id: 'oai', provider: 'o', model: 'gpt-eye', priority: 1, enabled: true, image: true }, { id: 'claude', provider: 'a', model: 'claude-eye', priority: 1, enabled: true, image: true }],
      combos: [],
    });
    const app = await serveApp([], { provider: r, agent: { model: 'oai' }, agents: { claudia: { systemPrompt: 'p', model: 'claude' } }, openaiRoutes: true });
    const ask = (model: string, detail: string) => ({ model, input: [{ role: 'user', content: [{ type: 'input_text', text: 'what is it?' }, { type: 'input_image', image_url: `data:image/png;base64,${PNG}`, detail }] }] });
    for (const d of ['low', 'high']) {
      const res = await app.call('POST', '/v1/responses', 'a', ask('support', d));
      expect([res.status, res.json['status']], d).toEqual([200, 'completed']);
      const last = seen.at(-1)!;
      expect(last.path).toBe('/chat/completions');
      const part = (last.body['messages'] as Array<{ content: unknown }>).at(-1)!.content as Array<Record<string, any>>;
      expect(part.find((p) => p['type'] === 'image_url')!['image_url']).toEqual({ url: `data:image/png;base64,${PNG}`, detail: d });
    }
    const n = seen.length;
    const refused = await app.call('POST', '/v1/responses', 'a', ask('claudia', 'low'));
    expect([refused.status, refused.json['error'].code, refused.json['error'].param]).toEqual([400, 'unsupported_parameter', 'input[0].content[1].detail']);
    expect(seen).toHaveLength(n);
    const ok = await app.call('POST', '/v1/responses', 'a', ask('claudia', 'auto'));
    expect([ok.status, ok.json['status']]).toEqual([200, 'completed']);
    expect(seen.at(-1)!.path).toBe('/v1/messages');
    const blocks = (seen.at(-1)!.body['messages'] as Array<{ content: unknown }>).at(-1)!.content as Array<Record<string, any>>;
    expect(blocks.find((b) => b['type'] === 'image')).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } });
  });

  it('review L5: input_image.detail — low/high reach an OpenAI-compatible model as image_url.detail; auto everywhere; elsewhere, original or another value refused naming the field', async () => {
    const ep = await modelEndpoint();
    const app = await serveApp([], { provider: imageRouter(ep.url), agent: { model: 'eye' }, openaiRoutes: true });
    const withDetail = (detail: unknown, model = 'support') => ({ model, input: [{ role: 'user', content: [{ type: 'input_text', text: 'what is it?' }, { type: 'input_image', image_url: `data:image/png;base64,${PNG}`, detail }] }] });
    const sentDetail = () => {
      const last = (ep.bodies.at(-1)!['messages'] as Array<{ role: string; content: unknown }>).at(-1)!;
      return (last.content as Array<{ type: string; image_url?: Record<string, unknown> }>).find((p) => p.type === 'image_url')!.image_url!;
    };
    for (const d of ['low', 'high'] as const) {
      expect((await app.call('POST', '/v1/responses', 'a', withDetail(d))).status, d).toBe(200);
      expect(sentDetail()['detail']).toBe(d);
    }
    expect((await app.call('POST', '/v1/responses', 'a', withDetail('auto'))).status).toBe(200);
    expect(Object.keys(sentDetail())).toEqual(['url']);
    const calls = ep.bodies.length;
    for (const [d, code] of [['original', 'unsupported_parameter'], ['huge', 'invalid_request'], [3, 'invalid_request']] as const) {
      const r = await app.call('POST', '/v1/responses', 'a', withDetail(d));
      expect([r.status, r.json['error'].code, r.json['error'].param], String(d)).toEqual([400, code, 'input[0].content[1].detail']);
    }
    expect(ep.bodies).toHaveLength(calls);
    // a provider that can't take a detail level: auto runs, low is refused naming the field
    const own: Provider = { model: 'm', image: true, complete: async () => ({ message: { role: 'assistant', content: 'ok' }, finishReason: 'stop', usage: null }) };
    const other = await serveApp([], { provider: own, agent: { model: 'm' }, openaiRoutes: true });
    expect((await other.call('POST', '/v1/responses', 'a', withDetail('auto'))).status).toBe(200);
    const r = await other.call('POST', '/v1/responses', 'a', withDetail('low'));
    expect([r.status, r.json['error'].code, r.json['error'].param]).toEqual([400, 'unsupported_parameter', 'input[0].content[1].detail']);
  });

  it('the startup line shows each agent\'s picture support', async () => {
    const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-images-'));
    try {
      writeFileSync(join(dir, 'serve.json'), JSON.stringify({ version: 1, models: { version: 2, defaultCombo: 'all', providers: [{ id: 'o', kind: 'openai', baseUrl: 'http://127.0.0.1:1', apiKeyEnv: 'K' }],
        models: [{ id: 'blind', provider: 'o', model: 'b', priority: 1, enabled: true, image: false }, { id: 'eye', provider: 'o', model: 'e', priority: 1, enabled: true, image: true }], combos: [{ id: 'all', members: ['eye', 'blind'], strategy: 'fallback' }] },
        agents: [{ name: 'seer', systemPrompt: 'p', model: 'eye' }, { name: 'reader', systemPrompt: 'p', model: 'blind' }] }));
      let out = '';
      const handlers = new Map<string, () => void>();
      const done = runStewardCli({ argv: ['serve', '--config', 'serve.json'], cwd: dir, env: { STEWARD_SERVE_PORT: '0', K: 'k' }, out: (x) => { out += x; }, err: (x) => { out += x; }, onSignal: (sig, fn) => { handlers.set(sig, fn); } });
      for (let i = 0; i < 400 && !out.includes('listening'); i++) await new Promise((r) => setTimeout(r, 10));
      handlers.get('SIGTERM')?.();
      await done;
      expect(out).toMatch(/^images: seer \(yes\), reader \(no\)$/m);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

afterAll(() => {});
