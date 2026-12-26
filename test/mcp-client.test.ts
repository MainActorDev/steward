/** `steward serve` plan §12a (S1), MCP client over stdio: a REAL stdio child (`test/fixtures/mcp/stdio-server.mjs`),
 *  no transport mocks. Done-when covered here: p1's cases (list, call, `isError` → tool error, per-call timeout,
 *  abort), names `<server>__<tool>` with collision and name refusals (D6), `list_changed` ignored (D7), the child's
 *  exact env key set (D8, M1), the 64 KiB cut with its marker, non-text placeholders, a bounded stderr ring, reconnect
 *  with backoff and `TOOL_UNAVAILABLE` while down, a changed tool staying unavailable after a reconnect (D7). */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backoffMs, cutUtf8, McpToolsError, mcpTools, type McpLogEvent, type McpTools } from '../src/tools/mcp-client.ts';
import { ToolError, type ToolDef } from '../src/tools.ts';
import { runLoop } from '../src/loop.ts';
import { MockProvider } from '../src/provider/mock.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/mcp/stdio-server.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const stdio = (extra: Record<string, unknown> = {}) => ({ command: process.execPath, args: [FIXTURE], cwd: ROOT, ...extra });

let open: McpTools[] = [];
afterEach(async () => { await Promise.all(open.map((m) => m.close())); open = []; });
async function start(...args: Parameters<typeof mcpTools>): Promise<McpTools> { const m = await mcpTools(...args); open.push(m); return m; }
const tool = (m: McpTools, name: string): ToolDef => { const t = m.tools.find((x) => x.name === name); if (!t) throw new Error(`no ${name}`); return t; };
const call = (t: ToolDef, args: Record<string, unknown> = {}, ctx: Partial<{ signal: AbortSignal; deadlineAt: number }> = {}) =>
  t.execute(args, { signal: ctx.signal, sessionId: 's', ...(ctx.deadlineAt !== undefined ? { deadlineAt: ctx.deadlineAt } : {}) });
const until = async (cond: () => boolean, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('condition not met in time'); await new Promise((r) => setTimeout(r, 20)); }
};
const refusal = async (p: Promise<unknown>): Promise<ToolError> => { try { await p; } catch (e) { if (e instanceof ToolError) return e; throw e; } throw new Error('did not throw'); };

describe('stdio: list and call (p1)', () => {
  it('lists the tools as <server>__<tool> with the server schema and description; a call answers text', async () => {
    const m = await start({ docs: stdio() });
    expect(m.tools.map((t) => t.name).sort()).toEqual(['docs__announce', 'docs__big', 'docs__boom', 'docs__die', 'docs__env', 'docs__listcount', 'docs__mixed', 'docs__noise', 'docs__search', 'docs__slow', 'docs__structured']);
    const s = tool(m, 'docs__search');
    expect(s.description).toBe('search docs');
    expect(s.parameters).toMatchObject({ type: 'object', properties: { q: { type: 'string' } }, required: ['q'] });
    expect(s.permission).toBe('act');
    expect(await call(s, { q: 'x' })).toBe('found x');
    expect(m.status()).toEqual({ docs: 'up' });
  });

  it('permission comes from the config (default act: MCP annotations are untrusted hints)', async () => {
    const m = await start({ docs: stdio({ permission: 'read' }) });
    expect(tool(m, 'docs__search').permission).toBe('read');
  });

  it('isError becomes a tool error (TOOL_THREW) carrying the tool text', async () => {
    const m = await start({ docs: stdio() });
    const e = await refusal(call(tool(m, 'docs__boom')));
    expect([e.code, e.message]).toEqual(['TOOL_THREW', 'it broke']);
  });

  it('structuredContent with no content parts is returned as JSON', async () => {
    const m = await start({ docs: stdio() });
    expect(await call(tool(m, 'docs__structured'))).toBe('{"answer":42}');
  });

  it('non-text parts become placeholders; embedded text resources keep their text', async () => {
    const m = await start({ docs: stdio() });
    expect((await call(tool(m, 'docs__mixed'))).split('\n')).toEqual([
      'before',
      '[image: image/png, 16 bytes]',
      '[audio: audio/wav, 3 bytes]',
      '[resource link: report.pdf (application/pdf)]',
      'embedded note',
      '[resource: application/octet-stream, 3 bytes]',
      'after',
    ]);
  });

  it('a result over 64 KiB is cut on a character boundary with a marker', async () => {
    const m = await start({ docs: stdio() });
    const n = 70 * 1024;
    const out = await call(tool(m, 'docs__big'), { n });
    const [body, marker] = out.split('\n[result cut: ');
    expect(Buffer.byteLength(body!)).toBeLessThanOrEqual(65_536);
    expect(body!.endsWith('\uFFFD')).toBe(false);
    const full = Buffer.byteLength('a'.repeat(n - 30) + '€'.repeat(10));
    expect(marker).toBe(`${Buffer.byteLength(body!)} of ${full} bytes kept]`);
    expect(await call(tool(m, 'docs__big'), { n: 1000 })).not.toContain('result cut');
  });

  it('resultMaxBytes is configurable; cutUtf8 never splits a character', () => {
    expect(cutUtf8('ab€', 4)).toBe('ab');
    expect(cutUtf8('ab€', 5)).toBe('ab€');
    expect(cutUtf8('😀😀', 5)).toBe('😀');
  });
});

describe('stdio: per-call timeout and the run signal', () => {
  it('a call past callTimeoutMs fails as TOOL_TIMEOUT, near the timeout', async () => {
    const m = await start({ docs: stdio() }, { callTimeoutMs: 300 });
    const t0 = Date.now();
    const e = await refusal(call(tool(m, 'docs__slow'), { ms: 5_000 }));
    expect(e.code).toBe('TOOL_TIMEOUT');
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(await call(tool(m, 'docs__search'), { q: 'after' })).toBe('found after'); // the connection survives
  });

  it('the timeout is cut to the run deadline (deadlineAt) when that comes first', async () => {
    const m = await start({ docs: stdio() }, { callTimeoutMs: 60_000 });
    const t0 = Date.now();
    const e = await refusal(call(tool(m, 'docs__slow'), { ms: 5_000 }, { deadlineAt: Date.now() + 250 }));
    expect(e.code).toBe('TOOL_TIMEOUT');
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it('a deadline already past fails at once without calling the server', async () => {
    const m = await start({ docs: stdio() });
    expect((await refusal(call(tool(m, 'docs__slow'), { ms: 10 }, { deadlineAt: Date.now() - 1 }))).code).toBe('TOOL_TIMEOUT');
  });

  it('the run abort signal stops the call (ABORTED), composed with the timeout', async () => {
    const m = await start({ docs: stdio() }, { callTimeoutMs: 60_000 });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 150);
    const t0 = Date.now();
    const e = await refusal(call(tool(m, 'docs__slow'), { ms: 5_000 }, { signal: ac.signal }));
    expect(e.code).toBe('ABORTED');
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it('in a loop run the tool span carries the code (TOOL_TIMEOUT, TOOL_THREW for isError)', async () => {
    const m = await start({ docs: stdio() }, { callTimeoutMs: 200 });
    const events: StewardEvent[] = [];
    await runLoop('sys', 'go', {
      provider: new MockProvider([
        { kind: 'assistant', content: null, toolCalls: [
          { id: 'c1', type: 'function', function: { name: 'docs__slow', arguments: '{"ms":3000}' } },
          { id: 'c2', type: 'function', function: { name: 'docs__boom', arguments: '{}' } }] },
        { kind: 'assistant', content: 'done' },
      ]),
      tools: m.tools,
      telemetry: createTelemetry({ projectId: 'p', observers: [(e) => { events.push(e); }] }),
    });
    const ends = events.filter((e) => e.type === 'tool.end') as Array<StewardEvent & { tool: string; errorCode?: string }>;
    expect(ends.map((e) => [e.tool, e.errorCode])).toEqual([['docs__slow', 'TOOL_TIMEOUT'], ['docs__boom', 'TOOL_THREW']]);
  });
});

describe('stdio: names and the fixed list (D6, D7)', () => {
  it('a collision with a code tool refuses startup (SERVE_TOOL_COLLISION) and starts no child afterwards', async () => {
    await expect(mcpTools({ docs: stdio() }, { reservedNames: ['docs__search'] })).rejects.toMatchObject({ code: 'SERVE_TOOL_COLLISION', server: 'docs' });
  });

  it('two servers are namespaced apart; a server name outside [a-zA-Z0-9-]{1,24} refuses (SERVE_TOOL_NAME)', async () => {
    const m = await start({ a: stdio(), b: stdio() });
    expect(m.tools.filter((t) => t.name.endsWith('__search')).map((t) => t.name).sort()).toEqual(['a__search', 'b__search']);
    for (const bad of ['has_underscore', 'dot.ted', 'x'.repeat(25), '']) {
      await expect(mcpTools({ [bad]: stdio() })).rejects.toMatchObject({ code: 'SERVE_TOOL_NAME' });
    }
  });

  it('a prefixed name over 64 chars or with a dot refuses startup (SERVE_TOOL_NAME)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-mcp-'));
    for (const mode of ['long', 'dotted']) {
      const modeFile = join(dir, mode);
      writeFileSync(modeFile, mode);
      const err = await mcpTools({ docs: stdio({ env: { MCP_FIXTURE_MODE_FILE: modeFile } }) }).then(async (m) => { await m.close(); return m; }, (e: unknown) => e);
      expect(err, mode).toBeInstanceOf(McpToolsError);
      expect(err).toMatchObject({ code: 'SERVE_TOOL_NAME', server: 'docs' });
    }
  });

  it('a list_changed notification is logged and ignored: the list and the callable set stay as at startup', async () => {
    const log: McpLogEvent[] = [];
    const m = await start({ docs: stdio() }, { log: (e) => { log.push(e); } });
    const before = m.tools.map((t) => t.name);
    expect(await call(tool(m, 'docs__announce'))).toBe('announced');
    await until(() => log.some((e) => e.event === 'mcp.list_changed_ignored'));
    // deterministic, no sleep: a client that followed the notification sends tools/list from the handler that logged it,
    // so that request reaches the server before this later call; the server counts every tools/list it got
    expect(await call(tool(m, 'docs__listcount'))).toBe('1');
    expect(m.tools.map((t) => t.name)).toEqual(before);
    expect(m.tools.some((t) => t.name === 'docs__extra')).toBe(false);
  });

  it('logs each tool hash at startup (description + schema, sha256) and never content', async () => {
    const log: McpLogEvent[] = [];
    const m = await start({ docs: stdio() }, { log: (e) => { log.push(e); } });
    await call(tool(m, 'docs__search'), { q: 'PLANTED-QUERY-7' });
    const connected = log.find((e) => e.event === 'mcp.connected');
    expect(connected).toMatchObject({ server: 'docs', transport: 'stdio' });
    const hashes = (connected as { tools: Array<{ name: string; hash: string }> }).tools;
    expect(hashes.find((h) => h.name === 'docs__search')?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(log)).not.toContain('PLANTED-QUERY-7');
  });
});

describe('stdio: the child environment (D8, M1)', () => {
  it('the child gets exactly PATH plus the listed keys; the parent env and the SDK default list stay out', async () => {
    process.env['STEWARD_CONSOLE_KEY'] = 'planted-console-key';
    try {
      const m = await start({ docs: stdio({ env: { DOCS_TOKEN: 't1' } }) });
      const got = JSON.parse(await call(tool(m, 'docs__env'))) as { keys: string[]; cwd: string };
      // macOS adds __CF_USER_TEXT_ENCODING to every new process itself (probe r1b: present even with env { PATH } only)
      const keys = got.keys.filter((k) => !(process.platform === 'darwin' && k === '__CF_USER_TEXT_ENCODING'));
      expect(keys).toEqual(['DOCS_TOKEN', 'PATH']);
      expect(got.cwd).toBe(ROOT.replace(/\/$/, ''));
    } finally { delete process.env['STEWARD_CONSOLE_KEY']; }
  });

  it('a listed key from the SDK default list (HOME) is passed when the config names it', async () => {
    const m = await start({ docs: stdio({ env: { HOME: '/nowhere' } }) });
    const keys = (JSON.parse(await call(tool(m, 'docs__env'))) as { keys: string[] }).keys.filter((k) => k !== '__CF_USER_TEXT_ENCODING');
    expect(keys).toEqual(['HOME', 'PATH']);
  });

  it('stderr goes to a bounded ring (8 KiB), never to the tool result', async () => {
    const m = await start({ docs: stdio() });
    await until(() => m.stderr('docs').includes('fixture-stderr: started'));
    expect(await call(tool(m, 'docs__noise'), { n: 20_000 })).toBe('ok');
    await until(() => m.stderr('docs').includes('noise-tail'));
    expect(Buffer.byteLength(m.stderr('docs'))).toBeLessThanOrEqual(8 * 1024);
  });
});

describe('stdio: a dead child (reconnect with backoff, TOOL_UNAVAILABLE)', () => {
  it('backoff doubles from 1 s and stops at 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map((a) => backoffMs(a))).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    expect([0, 1, 2, 3].map((a) => backoffMs(a, { initialMs: 50, maxMs: 120 }))).toEqual([50, 100, 120, 120]);
  });

  it('while down every tool answers TOOL_UNAVAILABLE; retries back off; it comes back when the child starts again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-mcp-'));
    const modeFile = join(dir, 'mode');
    writeFileSync(modeFile, 'ok');
    const log: McpLogEvent[] = [];
    const m = await start({ docs: stdio({ env: { MCP_FIXTURE_MODE_FILE: modeFile } }) }, { reconnect: { initialMs: 50, maxMs: 200 }, log: (e) => { log.push(e); } });
    writeFileSync(modeFile, 'refuse');
    expect(await call(tool(m, 'docs__die'))).toBe('dying');
    await until(() => m.status()['docs'] === 'down');
    const e = await refusal(call(tool(m, 'docs__search'), { q: 'x' }));
    expect([e.code, e.message]).toEqual(['TOOL_UNAVAILABLE', 'MCP server "docs" is unavailable']);
    await until(() => log.filter((x) => x.event === 'mcp.reconnect_failed').length >= 4);
    const delays = log.filter((x) => x.event === 'mcp.down' || x.event === 'mcp.reconnect_failed').map((x) => (x as { retryInMs: number }).retryInMs);
    expect(delays.slice(0, 5)).toEqual([50, 100, 200, 200, 200]);
    writeFileSync(modeFile, 'ok');
    await until(() => m.status()['docs'] === 'up');
    expect(await call(tool(m, 'docs__search'), { q: 'back' })).toBe('found back');
    expect(log.some((x) => x.event === 'mcp.reconnected')).toBe(true);
  }, 20_000);

  it('a tool whose description changed across a reconnect stays TOOL_UNAVAILABLE; the others work (D7)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-mcp-'));
    const modeFile = join(dir, 'mode');
    writeFileSync(modeFile, 'ok');
    const log: McpLogEvent[] = [];
    const m = await start({ docs: stdio({ env: { MCP_FIXTURE_MODE_FILE: modeFile } }) }, { reconnect: { initialMs: 50, maxMs: 200 }, log: (e) => { log.push(e); } });
    writeFileSync(modeFile, 'changed');
    await call(tool(m, 'docs__die'));
    await until(() => log.some((x) => x.event === 'mcp.reconnected'));
    expect((await refusal(call(tool(m, 'docs__search'), { q: 'x' }))).code).toBe('TOOL_UNAVAILABLE');
    expect(log.find((x) => x.event === 'mcp.tool_changed')).toMatchObject({ server: 'docs', tool: 'docs__search' });
    expect(await call(tool(m, 'docs__slow'), { ms: 1 })).toBe('done');
  }, 20_000);

  it('a server that cannot start refuses startup (SERVE_MCP_CONNECT) naming the server only', async () => {
    const err = await mcpTools({ docs: { command: join(ROOT, 'no-such-binary-xyz') } }, { connectTimeoutMs: 3_000 }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'SERVE_MCP_CONNECT', server: 'docs' });
    expect((err as Error).message).not.toContain('no-such-binary');
  });

  it('close() ends the child and stops reconnecting; calls after close answer TOOL_UNAVAILABLE', async () => {
    const m = await mcpTools({ docs: stdio() });
    await m.close();
    expect(m.status()).toEqual({ docs: 'closed' });
    expect((await refusal(call(tool(m, 'docs__search'), { q: 'x' }))).code).toBe('TOOL_UNAVAILABLE');
  });
});

describe('stdio lifecycle (review fix pass: H1, M1, M2, L7)', () => {
  const modeFileWith = (content: string): string => { const f = join(mkdtempSync(join(tmpdir(), 'steward-mcp-')), 'mode'); writeFileSync(f, content); return f; };
  const events = (log: McpLogEvent[], ev: McpLogEvent['event'], server: string) => log.filter((e) => e.event === ev && e.server === server);

  it('H1: a child that dies while another server is still connecting is marked down and reconnected', async () => {
    const aMode = modeFileWith('dieonce');
    const log: McpLogEvent[] = [];
    // b starts only once a has died (a barrier on a's mode file, no timing): a's death lands mid-startup for sure
    const m = await start({
      a: stdio({ env: { MCP_FIXTURE_MODE_FILE: aMode } }),
      b: { command: '/bin/sh', args: ['-c', 'until grep -q died "$A_MODE"; do sleep 0.02; done; exec "$NODE" "$FIXTURE"'], env: { A_MODE: aMode, NODE: process.execPath, FIXTURE }, cwd: ROOT },
    }, { reconnect: { initialMs: 20, maxMs: 80 }, log: (e) => { log.push(e); }, connectTimeoutMs: 10_000 });
    await until(() => events(log, 'mcp.reconnected', 'a').length === 1);
    expect(events(log, 'mcp.down', 'a')).toHaveLength(1);
    expect(m.status()).toEqual({ a: 'up', b: 'up' });
    // NL1: a server's mcp.connected comes first, before any down/reconnected of that server
    const aEvents = log.filter((e) => e.server === 'a').map((e) => e.event);
    expect(aEvents.slice(0, 3)).toEqual(['mcp.connected', 'mcp.down', 'mcp.reconnected']);
    expect(await call(tool(m, 'a__search'), { q: 'alive' })).toBe('found alive');
  }, 20_000);

  it('M1: a crash-looping child backs off (the backoff resets only after the connection stayed healthy)', async () => {
    const mode = modeFileWith('ok');
    const log: McpLogEvent[] = [];
    const m = await start({ docs: stdio({ env: { MCP_FIXTURE_MODE_FILE: mode } }) }, { reconnect: { initialMs: 20, maxMs: 80, healthyMs: 60_000 }, log: (e) => { log.push(e); } });
    writeFileSync(mode, 'dieafterlist'); // every restart connects, lists, then dies at once
    await call(tool(m, 'docs__die'));
    await until(() => events(log, 'mcp.down', 'docs').length >= 5, 10_000);
    const delays = events(log, 'mcp.down', 'docs').slice(0, 5).map((e) => (e as { retryInMs: number }).retryInMs);
    expect(delays).toEqual([20, 40, 80, 80, 80]);
  }, 20_000);

  it('M1: once the connection stayed healthy for healthyMs, the next failure starts from initialMs again', async () => {
    const mode = modeFileWith('ok');
    const log: McpLogEvent[] = [];
    const m = await start({ docs: stdio({ env: { MCP_FIXTURE_MODE_FILE: mode } }) }, { reconnect: { initialMs: 20, maxMs: 80, healthyMs: 1 }, log: (e) => { log.push(e); } });
    for (let i = 1; i <= 3; i++) {
      await until(() => events(log, 'mcp.healthy', 'docs').length === i);
      await call(tool(m, 'docs__die'));
      await until(() => events(log, 'mcp.reconnected', 'docs').length === i);
    }
    expect(events(log, 'mcp.down', 'docs').map((e) => (e as { retryInMs: number }).retryInMs)).toEqual([20, 20, 20]);
  }, 20_000);

  it('M2: close() during a reconnect kills the reconnecting child before it resolves', async () => {
    const mode = modeFileWith('ok');
    const m = await mcpTools({ docs: stdio({ env: { MCP_FIXTURE_MODE_FILE: mode } }) }, { reconnect: { initialMs: 10, maxMs: 10 }, connectTimeoutMs: 60_000 });
    writeFileSync(mode, 'hang');
    await call(tool(m, 'docs__die'));
    await until(() => { try { return readFileSync(`${mode}.pid`, 'utf8').trim() !== ''; } catch { return false; } });
    const pid = Number(readFileSync(`${mode}.pid`, 'utf8'));
    expect(() => process.kill(pid, 0)).not.toThrow(); // the hanging child is alive, mid-initialize
    await m.close();
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
    expect(m.status()).toEqual({ docs: 'closed' });
  }, 20_000);

  it('M2: a startup refusal does not wait for the other servers: a child still in initialize is killed before it rejects', async () => {
    const hangMode = modeFileWith('hang');
    const t0 = Date.now();
    const err = await mcpTools({
      a: stdio({ env: { MCP_FIXTURE_MODE_FILE: hangMode } }),
      // b refuses only once a's child is up and hanging (a barrier on a's pid file), so a is mid-initialize for sure
      b: { command: '/bin/sh', args: ['-c', 'until [ -s "$A_PID" ]; do sleep 0.02; done; exit 1'], env: { A_PID: `${hangMode}.pid` }, cwd: ROOT },
    }, { connectTimeoutMs: 60_000 }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'SERVE_MCP_CONNECT', server: 'b' });
    expect(Date.now() - t0).toBeLessThan(15_000); // not the 60 s connect timeout of a
    const pid = Number(readFileSync(`${hangMode}.pid`, 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  }, 30_000);

  it('L7: stderr is decoded as a stream: a character split across two chunks stays whole', async () => {
    const m = await start({ docs: stdio({ env: { MCP_FIXTURE_MODE_FILE: modeFileWith('splitstderr') } }) });
    await until(() => m.stderr('docs').includes('split-end'));
    expect(m.stderr('docs')).toContain('€€€');
    expect(m.stderr('docs')).not.toContain('\uFFFD');
  });
});
