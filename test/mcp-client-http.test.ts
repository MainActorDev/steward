/** `steward serve` plan §12a (S1), MCP client over streamable HTTP, §15 SSRF and L3: a REAL HTTPS server on port 0
 *  (self-signed certificate for `mcp.test` / `other.test`, trusted through the `ca` seam) and a plain HTTP one on
 *  loopback, no transport mocks. Every request goes through `pinnedFetch`, which resolves and guards EVERY hop and never
 *  follows a redirect itself; the SDK's default same-origin policy follows a same-origin 307 by calling it again.
 *  Done-when: a same-origin 307 whose host re-resolves to 10.0.0.1 is refused; a cross-origin 307 is an error; https
 *  is required except on loopback; link-local and metadata addresses are refused even with `allowPrivateNetwork`. */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { addressAllowed, type Resolver } from '@mainactordev/steward/net/address-guard';
import { McpToolsError, mcpTools, pinnedFetch, type McpTools, type McpToolsOptions } from '../src/tools/mcp-client.ts';
import { ToolError, type ToolDef } from '../src/tools.ts';

interface Seen { host: string; path: string; method: string; auth: string | undefined }
const TOKEN = ['tok', 'PLANTED', 'mcp', '42'].join('-');

async function handle(req: http.IncomingMessage, res: http.ServerResponse, seen: Seen[], port: () => number): Promise<void> {
  const path = req.url ?? '/';
  seen.push({ host: String(req.headers.host ?? ''), path, method: req.method ?? '', auth: req.headers.authorization });
  if (path === '/redir') { res.writeHead(307, { location: '/mcp' }).end(); return; }
  if (path === '/xredir') { res.writeHead(307, { location: `https://other.test:${port()}/mcp` }).end(); return; }
  if (path !== '/mcp') { res.writeHead(404).end(); return; }
  const s = new McpServer({ name: 'http-fixture', version: '0.0.1' });
  s.registerTool('search', { description: 'search docs', inputSchema: { q: z.string() } }, async ({ q }) => ({ content: [{ type: 'text', text: `found ${q}` }] }));
  s.registerTool('slow', { description: 'sleeps', inputSchema: { ms: z.number() } }, async ({ ms }) => { await new Promise((r) => setTimeout(r, ms)); return { content: [{ type: 'text', text: 'done' }] }; });
  const t = new StreamableHTTPServerTransport({ enableJsonResponse: true }) // no sessionIdGenerator: stateless;
  res.on('close', () => { void t.close(); void s.close(); });
  await s.connect(t);
  await t.handleRequest(req, res);
}

let cert: Buffer;
let tlsSrv: https.Server;
let plainSrv: http.Server;
let tlsPort = 0;
let plainPort = 0;
const seen: Seen[] = [];
const plainSeen: Seen[] = [];

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'steward-mcp-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'),
    '-days', '1', '-subj', '/CN=mcp.test', '-addext', 'subjectAltName=DNS:mcp.test,DNS:other.test,DNS:priv.test'], { stdio: 'ignore' });
  const key = readFileSync(join(dir, 'k.pem'));
  cert = readFileSync(join(dir, 'c.pem'));
  rmSync(dir, { recursive: true, force: true });
  tlsSrv = https.createServer({ key, cert }, (req, res) => { void handle(req, res, seen, () => tlsPort); });
  plainSrv = http.createServer((req, res) => { void handle(req, res, plainSeen, () => plainPort); });
  await new Promise<void>((r) => tlsSrv.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => plainSrv.listen(0, '127.0.0.1', r));
  tlsPort = (tlsSrv.address() as AddressInfo).port;
  plainPort = (plainSrv.address() as AddressInfo).port;
});
afterAll(async () => {
  tlsSrv.closeAllConnections(); plainSrv.closeAllConnections();
  await new Promise((r) => tlsSrv.close(r));
  await new Promise((r) => plainSrv.close(r));
});

let open: McpTools[] = [];
afterEach(async () => { await Promise.all(open.map((m) => m.close())); open = []; seen.length = 0; plainSeen.length = 0; });

/** a counting resolver: each name answers its list in turn, the last answer repeating */
function resolverOf(map: Record<string, string[]>): { resolver: Resolver; calls: string[] } {
  const calls: string[] = [];
  const left = new Map(Object.entries(map).map(([k, v]) => [k, [...v]]));
  const resolver: Resolver = async (host) => {
    calls.push(host);
    const list = left.get(host);
    if (!list || list.length === 0) throw new Error('ENOTFOUND');
    const a = list.length > 1 ? list.shift()! : list[0]!;
    return [{ address: a, family: a.includes(':') ? 6 : 4 }];
  };
  return { resolver, calls };
}
/** the test receivers live on 127.0.0.1; every other address goes through the real guard */
const allow = (a: string): boolean => a === '127.0.0.1' || addressAllowed(a);
const base = (r: Resolver): McpToolsOptions => ({ resolver: r, allow, ca: cert, connectTimeoutMs: 3_000 });
async function start(...args: Parameters<typeof mcpTools>): Promise<McpTools> { const m = await mcpTools(...args); open.push(m); return m; }
const tool = (m: McpTools, name: string): ToolDef => { const t = m.tools.find((x) => x.name === name); if (!t) throw new Error(`no ${name}`); return t; };
const refusedWith = async (p: Promise<unknown>): Promise<McpToolsError> => {
  const e = await p.then(async (m) => { await (m as McpTools).close(); return m; }, (x: unknown) => x);
  expect(e).toBeInstanceOf(McpToolsError);
  return e as McpToolsError;
};

describe('streamable HTTP through the pinned fetch', () => {
  it('lists and calls; config headers arrive; every request was resolved and guarded (one lookup per hop)', async () => {
    const { resolver, calls } = resolverOf({ 'mcp.test': ['127.0.0.1'] });
    const m = await start({ tickets: { url: `https://mcp.test:${tlsPort}/mcp`, headers: { Authorization: `Bearer ${TOKEN}` } } }, base(resolver));
    expect(m.tools.map((t) => t.name).sort()).toEqual(['tickets__search', 'tickets__slow']);
    expect(await tool(m, 'tickets__search').execute({ q: 'h' }, { signal: undefined, sessionId: 's' })).toBe('found h');
    expect(seen.length).toBeGreaterThanOrEqual(3); // initialize, initialized, tools/list, tools/call (+ the GET stream probe)
    expect(seen.every((s) => s.auth === `Bearer ${TOKEN}` && s.host === `mcp.test:${tlsPort}`)).toBe(true);
    expect(calls.length).toBe(seen.length);
  });

  it('a same-origin 307 is followed by the SDK, each hop resolved again', async () => {
    const { resolver, calls } = resolverOf({ 'mcp.test': ['127.0.0.1'] });
    const m = await start({ tickets: { url: `https://mcp.test:${tlsPort}/redir` } }, base(resolver));
    expect(await tool(m, 'tickets__search').execute({ q: 'r' }, { signal: undefined, sessionId: 's' })).toBe('found r');
    expect(seen.filter((s) => s.path === '/redir').length).toBeGreaterThan(0);
    expect(seen.filter((s) => s.path === '/mcp').length).toBeGreaterThan(0);
    expect(calls.length).toBe(seen.length);
  });

  it('L3: a same-origin 307 whose host now resolves to 10.0.0.1 is refused (DNS rebinding)', async () => {
    const { resolver, calls } = resolverOf({ 'mcp.test': ['127.0.0.1', '10.0.0.1'] });
    const e = await refusedWith(mcpTools({ tickets: { url: `https://mcp.test:${tlsPort}/redir`, headers: { Authorization: `Bearer ${TOKEN}` } } }, base(resolver)));
    expect([e.code, e.server, e.reason]).toEqual(['SERVE_MCP_CONNECT', 'tickets', 'blocked_address']);
    expect(seen.map((s) => s.path)).toEqual(['/redir']); // the second hop never connected
    expect(calls).toEqual(['mcp.test', 'mcp.test']);
    expect(e.message).not.toMatch(/mcp\.test|PLANTED|redir/);
  });

  it('L3: a cross-origin 307 is an error; the other origin gets nothing', async () => {
    const { resolver } = resolverOf({ 'mcp.test': ['127.0.0.1'], 'other.test': ['127.0.0.1'] });
    const e = await refusedWith(mcpTools({ tickets: { url: `https://mcp.test:${tlsPort}/xredir`, headers: { Authorization: `Bearer ${TOKEN}` } } }, base(resolver)));
    expect([e.code, e.reason]).toEqual(['SERVE_MCP_CONNECT', 'redirect']);
    expect(seen.some((s) => s.host.startsWith('other.test'))).toBe(false);
    expect(e.message).not.toMatch(/other\.test|PLANTED/);
  });

  it('pinnedFetch itself never follows a redirect, whatever init.redirect says', async () => {
    const { resolver, calls } = resolverOf({ 'mcp.test': ['127.0.0.1'] });
    const f = pinnedFetch({ resolver, allow, ca: cert, requestTimeoutMs: 3_000, streamHeadersTimeoutMs: 3_000 });
    const r = await f(`https://mcp.test:${tlsPort}/redir`, { method: 'POST', body: '{}', redirect: 'follow' });
    expect([r.status, r.headers.get('location')]).toEqual([307, '/mcp']);
    expect(seen.map((s) => s.path)).toEqual(['/redir']);
    expect(calls.length).toBe(1);
  });

  it('a per-call timeout over HTTP is TOOL_TIMEOUT and the next call works', async () => {
    const { resolver } = resolverOf({ 'mcp.test': ['127.0.0.1'] });
    const m = await start({ tickets: { url: `https://mcp.test:${tlsPort}/mcp`, callTimeoutMs: 300 } }, base(resolver));
    const e = await tool(m, 'tickets__slow').execute({ ms: 3_000 }, { signal: undefined, sessionId: 's' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ToolError);
    expect((e as ToolError).code).toBe('TOOL_TIMEOUT');
    expect(await tool(m, 'tickets__search').execute({ q: 'n' }, { signal: undefined, sessionId: 's' })).toBe('found n');
  });

  it('a request that cannot be guarded or sent answers TOOL_UNAVAILABLE for that call', async () => {
    const { resolver } = resolverOf({ 'mcp.test': ['127.0.0.1', '127.0.0.1', '127.0.0.1', '127.0.0.1', '10.0.0.1'] });
    const m = await start({ tickets: { url: `https://mcp.test:${tlsPort}/mcp` } }, base(resolver));
    // startup used the 127.0.0.1 answers; from now on the name re-resolves to 10.0.0.1
    const e = await tool(m, 'tickets__search').execute({ q: 'x' }, { signal: undefined, sessionId: 's' }).catch((x: unknown) => x);
    expect((e as ToolError).code).toBe('TOOL_UNAVAILABLE');
  });
});

describe('scheme and address rules', () => {
  it('http is refused for a non-loopback host (SERVE_CONFIG_INVALID, no request); user info is refused', async () => {
    for (const url of [`http://mcp.test:${plainPort}/mcp`, `https://user:pw@mcp.test:${tlsPort}/mcp`, 'ftp://mcp.test/x', 'not a url']) {
      const e = await refusedWith(mcpTools({ t: { url } }));
      expect(e.code, url).toBe('SERVE_CONFIG_INVALID');
      expect(e.message).not.toMatch(/mcp\.test|pw/);
    }
    expect(seen.length + plainSeen.length).toBe(0);
  });

  it('http works on a loopback host with no seams', async () => {
    const m = await start({ local: { url: `http://127.0.0.1:${plainPort}/mcp` } }, { connectTimeoutMs: 3_000 });
    expect(await tool(m, 'local__search').execute({ q: 'l' }, { signal: undefined, sessionId: 's' })).toBe('found l');
  });

  it('a name resolving to a private address is refused unless the server sets allowPrivateNetwork', async () => {
    const r1 = resolverOf({ 'priv.test': ['127.0.0.1'] });
    const e = await refusedWith(mcpTools({ p: { url: `https://priv.test:${tlsPort}/mcp` } }, { resolver: r1.resolver, ca: cert, connectTimeoutMs: 3_000 }));
    expect([e.code, e.reason]).toEqual(['SERVE_MCP_CONNECT', 'blocked_address']);
    expect(seen.length).toBe(0);
    const r2 = resolverOf({ 'priv.test': ['127.0.0.1'] });
    const m = await start({ p: { url: `https://priv.test:${tlsPort}/mcp`, allowPrivateNetwork: true } }, { resolver: r2.resolver, ca: cert, connectTimeoutMs: 3_000 });
    expect(await tool(m, 'p__search').execute({ q: 'p' }, { signal: undefined, sessionId: 's' })).toBe('found p');
  });

  it.each([
    ['https://169.254.169.254/mcp', {}],
    ['https://[::ffff:a9fe:a9fe]/mcp', {}],
    ['https://meta.test/mcp', { 'meta.test': ['169.254.169.254'] }],
    ['https://imds6.test/mcp', { 'imds6.test': ['fd00:ec2::254'] }],
    ['https://ali.test/mcp', { 'ali.test': ['100.100.100.200'] }],
    ['https://ll6.test/mcp', { 'll6.test': ['fe80::1'] }],
  ] as Array<[string, Record<string, string[]>]>)('%s is refused even with allowPrivateNetwork and an allow-all seam', async (url, names) => {
    const { resolver } = resolverOf(names);
    const e = await refusedWith(mcpTools({ m: { url, allowPrivateNetwork: true } }, { resolver, allow: () => true, connectTimeoutMs: 2_000 }));
    expect([e.code, e.reason]).toEqual(['SERVE_MCP_CONNECT', 'blocked_address']);
  });

  it('only exact metadata addresses are refused in CGNAT: a Tailscale-style 100.100.100.100 passes with allowPrivateNetwork', async () => {
    // the guard decides before any socket opens: with allowPrivateNetwork the 100.64/10 answer passes it (the connect
    // that follows may fail for lack of a route, which is not a refusal); without it the same answer is refused
    const { resolver, calls } = resolverOf({ 'ts.test': ['100.100.100.100'] });
    const hops: Array<{ status?: number; refusal?: string }> = [];
    const f = pinnedFetch({ resolver, allowPrivateNetwork: true, ca: cert, requestTimeoutMs: 1_500, streamHeadersTimeoutMs: 1_500, onHop: (h) => { hops.push(h); } });
    await f(`https://ts.test:${tlsPort}/mcp`, { method: 'POST', body: '{}' }).catch(() => undefined); // the connect itself may fail: no route
    expect(calls).toEqual(['ts.test']);
    expect(hops.some((h) => h.refusal === 'blocked_address')).toBe(false);
    const { resolver: r2 } = resolverOf({ 'ts.test': ['100.100.100.100'] });
    const g = pinnedFetch({ resolver: r2, ca: cert, requestTimeoutMs: 1_500, streamHeadersTimeoutMs: 1_500 });
    await expect(g(`https://ts.test:${tlsPort}/mcp`, { method: 'POST', body: '{}' })).rejects.toMatchObject({ reason: 'blocked_address' });
  });
});
