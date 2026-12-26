/** steward serve S2: the `steward` command (`src/serve/cli.ts`, thin `bin/steward.ts`) and its Node version gate.
 *  In-process tests drive `runStewardCli`; the bin is driven through `execFile(node, ['--import', 'tsx', …])` on the
 *  Node running the tests (24.24 in the gates). */

import { describe, expect, it, beforeAll, afterAll, afterEach } from 'vitest';
import { SqliteRunStore } from '../src/serve/store-sqlite.ts';
import { SqliteStorage } from '../src/memory/sqlite.ts';
import { execFile, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { checkNodeVersion, nodeSupport, errorClass } from '../src/serve/node-version.ts';
import { runStewardCli, describeStorage, type StewardCliIo } from '../src/serve/cli.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = pathToFileURL(join(ROOT, 'src', 'index.ts')).href;
const BIN = join(ROOT, 'bin', 'steward.ts');
let dir = '';
let entry = '';
beforeAll(() => {
  dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-cli-'));
  entry = join(dir, 'agents.ts');
  writeFileSync(entry, `import { defineServe, MockProvider } from '${SRC}';\nexport default defineServe({ provider: new MockProvider([]), agents: { support: { systemPrompt: 'p', model: 'mock-model', description: 'Helps.' }, other: { systemPrompt: 'p', model: 'mock-model' } } });\n`);
  writeFileSync(join(dir, 'agents-console.ts'), `import { defineServe, MockProvider } from '${SRC}';\nexport default defineServe({ provider: new MockProvider([]), agents: { support: { systemPrompt: 'p', model: 'mock-model' }, triage: { console: { agentId: 'ag_1', alias: 'prod' } } } });\n`);
  writeFileSync(join(dir, 'old-node.mjs'), `Object.defineProperty(process, 'version', { value: 'v22.1.0', configurable: true, writable: true });\n`);
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe('Node version gate', () => {
  it('crash lines carry the error class and its code, never the message', () => {
    const e = Object.assign(new TypeError('PLANTED secret text'), { code: 'ERR_INVALID_ARG_TYPE' });
    expect(errorClass(e)).toBe('TypeError (ERR_INVALID_ARG_TYPE)');
    expect(errorClass(new RangeError('PLANTED'))).toBe('RangeError');
    expect(errorClass(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe('Error (ECONNRESET)');
    // a code that is not a plain identifier is not printed (it could be anything an app threw)
    expect(errorClass(Object.assign(new Error('x'), { code: 'PLANTED secret: value' }))).toBe('Error');
    expect(errorClass(Object.assign(new Error('x'), { code: 42 }))).toBe('Error (42)');
    expect(errorClass('PLANTED string')).toBe('string');
    expect(errorClass({ code: 'E_X' })).toBe('object (E_X)');
  });
  it('reads >=X[.Y[.Z]] ranges and compares numerically', () => {
    expect(checkNodeVersion('v24.12.0', '>=24.12')).toEqual({ ok: true });
    expect(checkNodeVersion('v24.24.0', '>=24.12')).toEqual({ ok: true });
    expect(checkNodeVersion('v25.0.0', '>=24.12.1')).toEqual({ ok: true });
    expect(checkNodeVersion('v24.11.9', '>=24.12')).toEqual({ ok: false, message: 'Node v24.11.9 is not supported; steward needs Node >=24.12' });
    expect(checkNodeVersion('v22.22.3', '>=24.12').ok).toBe(false);
    expect(checkNodeVersion('v24.12.0', '>=24.12.1').ok).toBe(false);
    expect(() => checkNodeVersion('v24.12.0', '^24')).toThrow(/engines\.node/);
  });

  it('the gate reads the range from package.json engines.node (one source)', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { engines?: { node?: string } };
    expect(pkg.engines?.node).toBe('>=24.12');
    expect(nodeSupport('v24.12.0')).toEqual({ ok: true });
    expect(nodeSupport('v24.11.0').ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------

function io(argv: string[], env: Record<string, string>): StewardCliIo & { outText: () => string; errText: () => string; signal: (s: 'SIGTERM' | 'SIGINT') => void } {
  let out = '';
  let err = '';
  const handlers = new Map<string, () => void>();
  return {
    argv, env, cwd: dir,
    out: (s) => { out += s; },
    err: (s) => { err += s; },
    onSignal: (sig, fn) => { handlers.set(sig, fn); },
    outText: () => out,
    errText: () => err,
    signal: (s) => { handlers.get(s)?.(); },
  };
}
const portOf = (text: string): number => Number(/listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(text)?.[1]);
async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
}

describe('runStewardCli (in process)', () => {
  it('describeStorage masks Postgres credentials; the default store is sqlite under ./.steward/', () => {
    expect(describeStorage('postgres://alice:PLANTEDpw@db.example.com/serve')).toBe('postgres://***@db.example.com/serve');
    expect(describeStorage('postgresql://db.example.com:5433/serve?sslmode=require')).toBe('postgresql://db.example.com:5433/serve');
    expect(describeStorage(undefined)).toBe('sqlite:./.steward/serve.db');
  });

  it('an entry Storage instance needs the run store named (STEWARD_SERVE_STORAGE or runStore); a string storage serves both', async () => {
    const SQL = pathToFileURL(join(ROOT, 'src', 'memory', 'sqlite.ts')).href;
    const head = `import { defineServe, MockProvider } from '${SRC}';\nimport { SqliteStorage } from '${SQL}';\n`;
    const agents = `agents: { support: { systemPrompt: 'p', model: 'mock-model' } }`;
    writeFileSync(join(dir, 'inst.ts'), `${head}export default defineServe({ provider: new MockProvider([]), storage: SqliteStorage.memory(), ${agents} });\n`);
    writeFileSync(join(dir, 'inst-run.ts'), `${head}export default defineServe({ provider: new MockProvider([]), storage: SqliteStorage.memory(), runStore: 'sqlite:./inst-runs.db', ${agents} });\n`);
    writeFileSync(join(dir, 'str.ts'), `${head}export default defineServe({ provider: new MockProvider([]), storage: 'sqlite:./str.db', ${agents} });\n`);
    // refused: runs would silently go to a local file, split from the app's sessions and lost on redeploy
    const a = io(['serve', 'inst.ts'], { STEWARD_SERVE_PORT: '0' });
    expect(await runStewardCli(a)).toBe(1);
    expect(a.errText()).toMatch(/^steward serve: SERVE_CONFIG_INVALID: storage: the entry file passes a Storage instance for sessions; name the run store too: set STEWARD_SERVE_STORAGE or the entry's runStore \(sqlite:<path> or postgres:\/\/…\)\n$/);
    for (const [file, env, line] of [
      ['inst-run.ts', {}, /^storage: sessions: an app-provided Storage instance; runs: sqlite:\.\/inst-runs\.db$/m],
      ['inst.ts', { STEWARD_SERVE_STORAGE: 'sqlite:./env-runs.db' }, /^storage: sessions: an app-provided Storage instance; runs: sqlite:\.\/env-runs\.db$/m],
      ['str.ts', {}, /^storage: sqlite:\.\/str\.db$/m],
    ] as const) {
      const b = io(['serve', file], { STEWARD_SERVE_PORT: '0', ...env });
      const done = runStewardCli(b);
      await until(() => portOf(b.outText()) > 0 || b.errText() !== '');
      expect(b.outText(), file).toMatch(line);
      b.signal('SIGTERM');
      expect(await done).toBe(0);
    }
  });

  it('one process per store: a second serve on the same store refuses (SERVE_STORE_LEASED) until the first stops', async () => {
    const env = { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_STORAGE: 'sqlite:./shared.db' };
    const a = io(['serve', 'agents.ts'], env);
    const doneA = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0);
    const b = io(['serve', 'agents.ts'], env);
    expect(await runStewardCli(b)).toBe(1);
    expect(b.errText()).toMatch(/^steward serve: SERVE_STORE_LEASED: /);
    a.signal('SIGTERM');
    expect(await doneA).toBe(0);
    const c = io(['serve', 'agents.ts'], env);
    const doneC = runStewardCli(c);
    await until(() => portOf(c.outText()) > 0);
    c.signal('SIGTERM');
    expect(await doneC).toBe(0);
  });

  it('help exits 0; an unknown command exits 2 with the usage', async () => {
    const a = io(['--help'], {});
    expect(await runStewardCli(a)).toBe(0);
    expect(a.outText()).toMatch(/usage: steward serve <entry file>/);
    const b = io(['launch'], {});
    expect(await runStewardCli(b)).toBe(2);
    expect(b.errText()).toMatch(/unknown command "launch"/);
  });

  it('a startup refusal exits 1 with one line `steward serve: <CODE>: …`', async () => {
    const a = io(['serve', 'agents.ts'], { STEWARD_SERVE_HOST: '0.0.0.0' });
    expect(await runStewardCli(a)).toBe(1);
    expect(a.errText()).toMatch(/^steward serve: SERVE_OPEN_BIND: STEWARD_SERVE_HOST/);
    expect(a.errText().trim().split('\n')).toHaveLength(1);
    const b = io(['serve'], {});
    expect(await runStewardCli(b)).toBe(1);
    expect(b.errText()).toMatch(/SERVE_ENTRY_INVALID: no entry file given/);
    const c = io(['serve', 'missing.ts'], { STEWARD_SERVE_PORT: '0' });
    expect(await runStewardCli(c)).toBe(1);
    expect(c.errText()).toMatch(/SERVE_ENTRY_INVALID: .*missing\.ts/);
    // a Console agent without a Console can never load: refuse instead of serving an agent that always fails
    const d = io(['serve', 'agents-console.ts'], { STEWARD_SERVE_PORT: '0' });
    expect(await runStewardCli(d)).toBe(1);
    expect(d.errText()).toMatch(/SERVE_ENTRY_INVALID: .*agents-console\.ts: agents\.triage: a Console agent needs STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY/);
    // S3 reads STEWARD_SERVE_CONFIG (test/serve-config-entry.test.ts); next to an entry file it is refused, never ignored
    const e = io(['serve', 'agents.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_CONFIG: './steward-serve.json' });
    expect(await runStewardCli(e)).toBe(1);
    expect(e.errText()).toBe('steward serve: SERVE_CONFIG_INVALID: pass an entry file or a JSON config (--config / STEWARD_SERVE_CONFIG), not both\n');
  });

  it('serves runs end to end: a wait run on a string storage keeps its session and its run in the same file', async () => {
    const HELP = pathToFileURL(join(ROOT, 'test', 'helpers', 'serve-provider.ts')).href;
    writeFileSync(join(dir, 'e2e.ts'), `import { defineServe } from '${SRC}';\nimport { ScriptedStreamProvider } from '${HELP}';\nexport default defineServe({ provider: new ScriptedStreamProvider([{ kind: 'text', deltas: ['Hi ', 'there'] }]), storage: 'sqlite:./e2e.db', agents: { support: { systemPrompt: 'p', model: 'scripted-model' } } });\n`);
    const a = io(['serve', 'e2e.ts'], { STEWARD_SERVE_PORT: '0' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0 || a.errText() !== '');
    const base = `http://127.0.0.1:${portOf(a.outText())}`;
    const r = await fetch(`${base}/v1/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'support', input: 'hello', mode: 'wait' }) });
    const body = await r.json() as { run: { id: string; status: string; answer: string; sessionId: string } };
    expect([r.status, body.run.status, body.run.answer]).toEqual([200, 'succeeded', 'Hi there']);
    const msgs = await (await fetch(`${base}/v1/sessions/${body.run.sessionId}/messages`)).json() as { messages: { role: string; content: string }[] };
    expect(msgs.messages.map((x) => x.content)).toEqual(['hello', 'Hi there']);
    a.signal('SIGTERM');
    expect(await done).toBe(0);
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(join(dir, 'e2e.db'), { readonly: true });
    expect(db.prepare('SELECT count(*) AS n FROM steward_serve_runs WHERE id = ?').get(body.run.id)).toEqual({ n: 1 });
    expect(db.prepare('SELECT count(*) AS n FROM steward_sessions WHERE id = ?').get(body.run.sessionId)).toEqual({ n: 1 });
    db.close();
  });

  it('the OpenAI routes are served by the bin and share one set of limits with the native API (S3)', async () => {
    const HELP = pathToFileURL(join(ROOT, 'test', 'helpers', 'serve-provider.ts')).href;
    writeFileSync(join(dir, 'oai.ts'), `import { defineServe } from '${SRC}';\nimport { ScriptedStreamProvider } from '${HELP}';\nexport default defineServe({ provider: new ScriptedStreamProvider((n) => (n < 4 ? { kind: 'hang' } : { kind: 'text', deltas: ['via openai'] })), storage: 'sqlite::memory:', agents: { support: { systemPrompt: 'p', model: 'scripted-model' } } });\n`);
    const a = io(['serve', 'oai.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_DRAIN_MS: '100' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0 || a.errText() !== '');
    const base = `http://127.0.0.1:${portOf(a.outText())}`;
    expect(a.outText()).toMatch(/^openai: POST \/v1\/responses, GET \/v1\/models \(agents as models\)$/m);
    const { default: OpenAI } = await import('openai');
    const c = new OpenAI({ apiKey: 'unused-on-loopback', baseURL: `${base}/v1`, maxRetries: 0 });
    expect((await c.models.list()).data.map((x) => x.id)).toEqual(['support']);
    // four native runs fill the caller's concurrency (4): the adapter's create is refused by the same limits
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${base}/v1/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'support', input: `n${i}`, mode: 'background' }) });
      expect(r.status).toBe(202);
    }
    const busy = await c.responses.create({ model: 'support', input: 'x' }).then(() => null, (e: unknown) => e as { status?: number; code?: string });
    expect([busy?.status, busy?.code]).toEqual([429, 'server_busy']);
    a.signal('SIGTERM');
    expect(await done).toBe(0);
  });

  it('SIGTERM drains: a run still going after STEWARD_SERVE_DRAIN_MS ends interrupted (SERVE_RESTARTED) in the store, exit 0', async () => {
    const HELP = pathToFileURL(join(ROOT, 'test', 'helpers', 'serve-provider.ts')).href;
    writeFileSync(join(dir, 'hang.ts'), `import { defineServe } from '${SRC}';\nimport { ScriptedStreamProvider } from '${HELP}';\nexport default defineServe({ provider: new ScriptedStreamProvider([{ kind: 'hang' }]), storage: 'sqlite:./hang.db', agents: { support: { systemPrompt: 'p', model: 'scripted-model' } } });\n`);
    const a = io(['serve', 'hang.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_DRAIN_MS: '20' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0 || a.errText() !== '');
    const r = await fetch(`http://127.0.0.1:${portOf(a.outText())}/v1/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'support', input: 'x', mode: 'background' }) });
    const id = ((await r.json()) as { run: { id: string } }).run.id;
    a.signal('SIGTERM');
    expect(await done).toBe(0);
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(join(dir, 'hang.db'), { readonly: true });
    expect(db.prepare('SELECT status, error_code AS code FROM steward_serve_runs WHERE id = ?').get(id)).toEqual({ status: 'interrupted', code: 'SERVE_RESTARTED' });
    db.close();
    // the next start lists it; the agent has no resumeOnRestart, so it waits for POST …/resume, which finishes it
    writeFileSync(join(dir, 'back.ts'), `import { defineServe } from '${SRC}';\nimport { ScriptedStreamProvider } from '${HELP}';\nexport default defineServe({ provider: new ScriptedStreamProvider([{ kind: 'text', deltas: ['back'] }]), storage: 'sqlite:./hang.db', agents: { support: { systemPrompt: 'p', model: 'scripted-model' } } });\n`);
    const b = io(['serve', 'back.ts'], { STEWARD_SERVE_PORT: '0' }); // a new file: the entry module cache keeps hang.ts
    const doneB = runStewardCli(b);
    await until(() => portOf(b.outText()) > 0 || b.errText() !== '');
    expect(b.outText()).toMatch(/^store: after a restart, 0 queued run\(s\) start again, 1 interrupted: 0 resumed on their own \(resumeOnRestart\), 1 wait for POST \/v1\/runs\/\{id\}\/resume; 0 unstored run\(s\) failed \(SERVE_RESTARTED\)$/m);
    const base = `http://127.0.0.1:${portOf(b.outText())}`;
    expect((await fetch(`${base}/v1/runs/${id}/resume`, { method: 'POST' })).status).toBe(202);
    expect(((await (await fetch(`${base}/v1/runs/${id}/wait`)).json()) as { run: { answer: string } }).run.answer).toBe('back');
    b.signal('SIGTERM');
    expect(await doneB).toBe(0);
  });

  it('refuses resumeOnRestart for an agent with a tool that might repeat a side effect (OQ2)', async () => {
    const TOOLS = pathToFileURL(join(ROOT, 'src', 'tools.ts')).href;
    writeFileSync(join(dir, 'unsafe.ts'), `import { defineServe, MockProvider } from '${SRC}';\nimport { ToolRegistry } from '${TOOLS}';\nconst tools = new ToolRegistry().register({ name: 'refund', description: 'r', parameters: {}, permission: 'act', execute: async () => 'ok' });\nexport default defineServe({ provider: new MockProvider([]), tools, agents: { support: { systemPrompt: 'p', model: 'mock-model', tools: ['refund'], policy: { name: 'act', allows: 'act' }, resumeOnRestart: true } } });\n`);
    const a = io(['serve', 'unsafe.ts'], { STEWARD_SERVE_PORT: '0' });
    expect(await runStewardCli(a)).toBe(1);
    expect(a.errText()).toMatch(/^steward serve: SERVE_ENTRY_INVALID: unsafe\.ts: agents\.support: resumeOnRestart needs every tool to be safe to repeat; "refund" \(act\) is not marked idempotent: true\n$/);
  });

  it('retention settings reach the store (review round 2): the startup line names them and the boot purge applies them', async () => {
    const T = Date.now();
    const seed = new SqliteRunStore(join(dir, 'ret.db'));
    await seed.open('seed', 1_000, T);
    await seed.createRun({ id: 'run_aged', sessionId: null, agent: 'support', caller: 'c', mode: 'wait', stored: true, inputBytes: 1, createdAt: T - 3 * 86_400_000 });
    await seed.releaseLease(); await seed.close();
    const a = io(['serve', 'agents.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_STORAGE: 'sqlite:./ret.db', STEWARD_SERVE_RETENTION_RUNS_DAYS: '2', STEWARD_SERVE_RETENTION_EVENTS_HOURS: '6', STEWARD_SERVE_RETENTION_IDEMPOTENCY_HOURS: '12' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0);
    expect(a.outText()).toMatch(/^retention: runs 2 d, events 6 h after a run ends, idempotency keys 12 h$/m);
    const check = new SqliteRunStore(join(dir, 'ret.db'));
    for (let i = 0; (await check.getRun('run_aged')) !== null; i++) { if (i > 200) throw new Error('not purged'); await new Promise((r) => setTimeout(r, 25)); }
    await check.close();
    a.signal('SIGTERM');
    expect(await done).toBe(0);
  });

  it('session idle TTL (review round 2): the startup line names it and a session idle past it is deleted at boot (index + transcript)', async () => {
    const T = Date.now();
    const seed = new SqliteRunStore(join(dir, 'ttl.db'));
    await seed.open('seed', 1_000, T);
    await seed.recordSession({ id: 'sess_aged', caller: 'c', agent: 'support', createdAt: T - 3 * 86_400_000 });
    await seed.recordSession({ id: 'sess_young', caller: 'c', agent: 'support', createdAt: T - 3_600_000 });
    await seed.releaseLease(); await seed.close();
    const st = new SqliteStorage(join(dir, 'ttl.db'));
    for (const id of ['sess_aged', 'sess_young']) {
      await st.createSession({ id, user_id: 'c', title: 'support' });
      await st.appendMessage({ session_id: id, role: 'user', content: `PLANTED-${id}`, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
    }
    const a = io(['serve', 'agents.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_STORAGE: 'sqlite:./ttl.db', STEWARD_SERVE_SESSION_TTL_DAYS: '2' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0);
    expect(a.outText()).toMatch(/^sessions: deleted after 2 d idle \(never one with an active or interrupted run\)$/m);
    for (let i = 0; (await st.getSession('sess_aged')) !== null; i++) { if (i > 200) throw new Error('not deleted'); await new Promise((r) => setTimeout(r, 25)); }
    expect(await st.sessionMessages('sess_aged')).toEqual([]);
    expect((await st.sessionMessages('sess_young')).length).toBe(1);
    a.signal('SIGTERM');
    expect(await done).toBe(0);
    st.close();
  });

  it('session idle TTL with a session Storage that cannot delete sessions refuses startup naming the variable', async () => {
    writeFileSync(join(dir, 'nodelete.ts'), `import { defineServe, MockProvider, SqliteStorage } from '${SRC}';\nconst base = SqliteStorage.memory();\nconst storage = new Proxy(base, { get: (t, k) => (k === 'deleteSession' ? undefined : typeof (t as any)[k] === 'function' ? (t as any)[k].bind(t) : (t as any)[k]) });\nexport default defineServe({ provider: new MockProvider([]), storage, runStore: 'sqlite::memory:', agents: { support: { systemPrompt: 'p', model: 'mock-model' } } });\n`);
    const a = io(['serve', 'nodelete.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_SESSION_TTL_DAYS: '2' });
    expect(await runStewardCli(a)).toBe(1);
    expect(a.errText()).toMatch(/^steward serve: SERVE_CONFIG_INVALID: STEWARD_SERVE_SESSION_TTL_DAYS: the session storage can't delete sessions \(no deleteSession\); unset it or use a storage that can$/m);
  });

  it('serves: startup lines per capability, /healthz, /v1/agents, SIGTERM closes with exit 0; the key never printed', async () => {
    const KEY = `PLANTED-${'k'.repeat(32)}`;
    const a = io(['serve', 'agents.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_SERVE_KEY: KEY, STEWARD_SERVE_STORAGE: 'sqlite:./serve-a.db' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0);
    const base = `http://127.0.0.1:${portOf(a.outText())}`;
    const lines = a.outText();
    expect(lines).toMatch(/^steward serve \d+\.\d+\.\d+: listening on http:\/\/127\.0\.0\.1:\d+$/m);
    expect(lines).toMatch(/^auth: static key$/m);
    expect(lines).toMatch(/^console: off \(budgets, approvals, traces and Console agents need STEWARD_CONSOLE_URL and STEWARD_CONSOLE_KEY\)$/m);
    expect(lines).toMatch(/^agents: support \(code\), other \(code\)$/m);
    expect(lines).toMatch(/^storage: sqlite:\.\/serve-a\.db$/m);
    expect(lines).toMatch(/^connections: at most 1024, 64 per address; trusted proxies: none$/m);
    expect(lines).toMatch(/^deadlines: request 30 s, headers 10 s; holds: wait 55 s, unstored and adapter calls 540 s$/m);
    expect(lines).toMatch(/^retention: runs 30 d, events 24 h after a run ends, idempotency keys 24 h$/m);
    expect(lines).toMatch(/^sessions: kept until deleted \(STEWARD_SERVE_SESSION_TTL_DAYS unset\)$/m);
    expect(lines + a.errText()).not.toContain('PLANTED');
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/v1/agents`)).status).toBe(401);
    const agents = await fetch(`${base}/v1/agents`, { headers: { authorization: `Bearer ${KEY}` } });
    expect(await agents.json()).toEqual({ agents: [{ name: 'support', description: 'Helps.', source: 'code' }, { name: 'other', source: 'code' }] });
    a.signal('SIGTERM');
    expect(await done).toBe(0);
    expect(a.outText()).toMatch(/steward serve: stopped/);
    await expect(fetch(`${base}/healthz`)).rejects.toThrow();
  });

  it('console auth: an unreachable Console still starts; /readyz is not ready, /healthz live; the revocation delay is printed', async () => {
    const dead = http.createServer();
    await new Promise<void>((ok) => dead.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(dead.address() as AddressInfo).port}`;
    await new Promise<void>((ok) => dead.close(() => ok()));
    const a = io(['serve', 'agents-console.ts'], { STEWARD_SERVE_PORT: '0', STEWARD_CONSOLE_URL: url, STEWARD_CONSOLE_KEY: `stw_aaaaaaaaaaaaaaaa_PLANTED${'x'.repeat(36)}`, STEWARD_CONSOLE_PROJECT: 'p1' });
    const done = runStewardCli(a);
    await until(() => portOf(a.outText()) > 0);
    const base = `http://127.0.0.1:${portOf(a.outText())}`;
    expect(a.outText()).toMatch(/^auth: console serve keys \(cached 60 s, unknown keys 5 s; during a Console outage a cached key works 600 s more: worst-case revocation delay 660 s\)$/m);
    expect(a.errText()).toMatch(/could not reach the Console at startup/);
    expect(a.outText()).toMatch(/^agents: support \(code\), triage \(console ag_1@prod\)$/m);
    expect((await fetch(`${base}/readyz`)).status).toBe(503);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect(a.outText() + a.errText()).not.toContain('PLANTED');
    a.signal('SIGINT');
    expect(await done).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------

const children: ChildProcess[] = [];
afterEach(() => { for (const c of children.splice(0)) c.kill('SIGKILL'); });

function runBin(args: string[], env: Record<string, string>, preload: string[] = []): { child: ChildProcess; result: Promise<{ code: number | null; stdout: string; stderr: string }> } {
  let child!: ChildProcess;
  const result = new Promise<{ code: number | null; stdout: string; stderr: string }>((ok) => {
    child = execFile(process.execPath, [...preload.flatMap((p) => ['--import', p]), '--import', 'tsx', BIN, ...args],
      { cwd: ROOT, env: { PATH: process.env['PATH'] ?? '', ...(process.env['TMPDIR'] ? { TMPDIR: process.env['TMPDIR'] } : {}), STEWARD_SERVE_STORAGE: `sqlite:${join(dir, 'bin.db')}`, ...env }, timeout: 60_000 },
      (e, stdout, stderr) => ok({ code: e ? (typeof e.code === 'number' ? e.code : null) : 0, stdout, stderr }));
  });
  children.push(child);
  return { child, result };
}

describe('bin/steward.ts (execFile)', () => {
  it('refuses an unsupported Node with one line and exit 1 (process.version forced to v22.1.0)', async () => {
    const { result } = runBin(['serve', entry], { STEWARD_SERVE_PORT: '0' }, [pathToFileURL(join(dir, 'old-node.mjs')).href]);
    const r = await result;
    expect(r.code).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe('steward: SERVE_NODE_UNSUPPORTED: Node v22.1.0 is not supported; steward needs Node >=24.12\n');
  });

  it(`starts on the current Node (${process.version}), serves, and exits 0 on SIGTERM`, async () => {
    const { child, result } = runBin(['serve', entry], { STEWARD_SERVE_PORT: '0' });
    let out = '';
    child.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
    await until(() => portOf(out) > 0, 30_000);
    expect(out).toMatch(/^auth: none \(loopback only\)$/m);
    const res = await fetch(`http://127.0.0.1:${portOf(out)}/v1/agents`);
    expect(((await res.json()) as { agents: unknown[] }).agents).toHaveLength(2);
    child.kill('SIGTERM');
    const r = await result;
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/steward serve: stopped/);
  }, 40_000);

  it('a startup refusal exits 1 with one stderr line', async () => {
    const r = await runBin(['serve', entry], { STEWARD_SERVE_HOST: '0.0.0.0' }).result;
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^steward serve: SERVE_OPEN_BIND: /);
  }, 40_000);
});
