/** steward serve S2 (plan D4, §6.1): `defineServe` and the entry-file loader. A throw or a bad shape refuses startup
 *  with `SERVE_ENTRY_INVALID` and the file's path in the message. */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { defineServe, AGENT_NAME_RE } from '../src/serve/define.ts';
import { checkServeDefinition, loadEntry } from '../src/serve/entry.ts';
import { ServeStartupError } from '../src/serve/config.ts';
import { MockProvider } from '../src/provider/mock.ts';
import { ToolRegistry, READ_ONLY } from '../src/tools.ts';

const SRC = pathToFileURL(join(import.meta.dirname, '..', 'src', 'index.ts')).href;
let dir = '';
beforeAll(() => { dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-entry-')); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

const good = () => ({
  provider: new MockProvider([]),
  agents: { support: { systemPrompt: 'You help.', model: 'mock-model', tools: ['lookup'], policy: READ_ONLY } },
});

const refusal = async (fn: () => unknown): Promise<string> => {
  try { await fn(); } catch (e) {
    expect(e).toBeInstanceOf(ServeStartupError);
    return `${(e as ServeStartupError).code}: ${(e as Error).message}`;
  }
  return 'accepted';
};

describe('defineServe', () => {
  it('is an identity function (it only types the object)', () => {
    const d = good();
    expect(defineServe(d)).toBe(d);
  });

  it('agent names are the adapter model names: ^[a-z0-9][a-z0-9-]{0,62}$', () => {
    for (const ok of ['support', 'a', '0-x', 'a'.repeat(63)]) expect(AGENT_NAME_RE.test(ok), ok).toBe(true);
    for (const bad of ['', '-a', 'A', 'a_b', 'a.b', 'a'.repeat(64)]) expect(AGENT_NAME_RE.test(bad), bad).toBe(false);
  });
});

describe('checkServeDefinition', () => {
  it('accepts code agents, Console agents with a fallback, a ToolRegistry, mcpServers, storage and hooks', async () => {
    const tools = new ToolRegistry();
    const d = {
      ...good(), tools, storage: 'sqlite:./serve.db', runStore: 'postgres://db.example.com/runs', mcpServers: { docs: { command: 'node', args: ['x.js'] } },
      hooks: { interceptors: [], observers: [], redact: (t: string) => t },
      agents: {
        support: { systemPrompt: 'p', model: 'm', budget: { maxHops: 4, wallMs: 60_000 }, approvals: { tools: ['refund'] }, resumeOnRestart: true, exposeToolIO: false, description: 'd' },
        triage: { console: { agentId: 'ag_0123456789abcdef', alias: 'prod' }, fallback: { systemPrompt: 'p', model: 'm', tools: [], params: {} } },
      },
    };
    expect(checkServeDefinition(d, 'agents.ts')).toBe(d);
  });

  it('refuses bad shapes with the path and where in the object', async () => {
    const cases: [string, unknown, RegExp][] = [
      ['not an object', 42, /agents\.ts: the default export must be defineServe\(\{ … \}\)/],
      ['no provider', { agents: good().agents }, /agents\.ts: provider:/],
      ['provider without complete()', { ...good(), provider: {} }, /provider:/],
      ['no agents', { ...good(), agents: {} }, /agents: at least one agent/],
      ['bad agent name', { ...good(), agents: { Support: good().agents.support } }, /agents\.Support: .*\^\[a-z0-9\]/],
      ['agent without a prompt', { ...good(), agents: { a: { model: 'm' } } }, /agents\.a/],
      ['unknown top-level key (a typo never passes silently)', { ...good(), agnets: {} }, /agnets/],
      ['unknown agent key', { ...good(), agents: { a: { systemPrompt: 'p', model: 'm', toolz: [] } } }, /toolz/],
      ['bad storage', { ...good(), storage: 'mysql://x' }, /storage:/],
      ['bad runStore', { ...good(), runStore: 'mysql://x' }, /runStore:/],
      ['runStore as an instance', { ...good(), runStore: { createSession() {}, getSession() {} } }, /runStore:/],
      ['bad budget', { ...good(), agents: { a: { systemPrompt: 'p', model: 'm', budget: { maxHops: -1 } } } }, /agents\.a\.budget\.maxHops/],
      ['tools not a registry', { ...good(), tools: ['x'] }, /tools:/],
    ];
    for (const [name, value, want] of cases) {
      const r = await refusal(() => checkServeDefinition(value, 'agents.ts'));
      expect(r, name).toMatch(/^SERVE_ENTRY_INVALID: /);
      expect(r, name).toMatch(want);
    }
  });
});

describe('loadEntry', () => {
  it('imports the file and returns its checked default export', async () => {
    const f = join(dir, 'ok.ts');
    writeFileSync(f, `import { defineServe, MockProvider } from '${SRC}';\nexport default defineServe({ provider: new MockProvider([]), agents: { support: { systemPrompt: 'p', model: 'mock-model' } } });\n`);
    const d = await loadEntry(f);
    expect(Object.keys(d.agents)).toEqual(['support']);
  });

  it('a throw while loading, a missing file and a missing default export refuse with the path', async () => {
    const thrower = join(dir, 'throws.ts');
    writeFileSync(thrower, `throw new TypeError('boom');\nexport default 1;\n`);
    const nodefault = join(dir, 'nodefault.ts');
    writeFileSync(nodefault, `export const x = 1;\n`);
    expect(await refusal(() => loadEntry(thrower))).toMatch(new RegExp(`^SERVE_ENTRY_INVALID: ${thrower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: .*TypeError`));
    expect(await refusal(() => loadEntry(join(dir, 'missing.ts')))).toMatch(/^SERVE_ENTRY_INVALID: .*missing\.ts: /);
    expect(await refusal(() => loadEntry(nodefault))).toMatch(/nodefault\.ts: the default export must be defineServe/);
  });
});
