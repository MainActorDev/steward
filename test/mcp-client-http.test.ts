/** `steward serve` plan §12a (S1), MCP client over streamable HTTP, §15 SSRF and L3: a REAL HTTPS server on port 0
 *  (self-signed certificate for `mcp.test` / `other.test`, trusted through the `ca` seam) and a plain HTTP one on
 *  loopback, no transport mocks. Every request goes through `pinnedFetch`, which resolves and guards EVERY hop and never
 *  follows a redirect itself; the SDK's default same-origin policy follows a same-origin 307 by calling it again.
 *  Done-when: a same-origin 307 whose host re-resolves to 10.0.0.1 is refused; a cross-origin 307 is an error; https
 *  is required except on loopback; link-local and metadata addresses are refused even with `allowPrivateNetwork`. */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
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
import { DEFAULT_MAX_BODY_BYTES, McpFetchRefusal, McpToolsError, caWithSystemRoots, mcpTools, pinnedFetch, type McpTools, type McpToolsOptions } from '../src/tools/mcp-client.ts';
import type { BackoffOptions as IndexBackoff } from '../src/index.ts';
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
const base = (r: Resolver): McpToolsOptions => ({ resolver: r, allow, extraCa: cert, connectTimeoutMs: 3_000 });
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
    const f = pinnedFetch({ resolver, allow, extraCa: cert, requestTimeoutMs: 3_000, streamHeadersTimeoutMs: 3_000 });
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
    const e = await refusedWith(mcpTools({ p: { url: `https://priv.test:${tlsPort}/mcp` } }, { resolver: r1.resolver, extraCa: cert, connectTimeoutMs: 3_000 }));
    expect([e.code, e.reason]).toEqual(['SERVE_MCP_CONNECT', 'blocked_address']);
    expect(seen.length).toBe(0);
    const r2 = resolverOf({ 'priv.test': ['127.0.0.1'] });
    const m = await start({ p: { url: `https://priv.test:${tlsPort}/mcp`, allowPrivateNetwork: true } }, { resolver: r2.resolver, extraCa: cert, connectTimeoutMs: 3_000 });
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
    const f = pinnedFetch({ resolver, allowPrivateNetwork: true, extraCa: cert, requestTimeoutMs: 1_500, streamHeadersTimeoutMs: 1_500, onHop: (h) => { hops.push(h); } });
    await f(`https://ts.test:${tlsPort}/mcp`, { method: 'POST', body: '{}' }).catch(() => undefined); // the connect itself may fail: no route
    expect(calls).toEqual(['ts.test']);
    expect(hops.some((h) => h.refusal === 'blocked_address')).toBe(false);
    const { resolver: r2 } = resolverOf({ 'ts.test': ['100.100.100.100'] });
    const g = pinnedFetch({ resolver: r2, extraCa: cert, requestTimeoutMs: 1_500, streamHeadersTimeoutMs: 1_500 });
    await expect(g(`https://ts.test:${tlsPort}/mcp`, { method: 'POST', body: '{}' })).rejects.toMatchObject({ reason: 'blocked_address' });
  });
});

describe('review fix pass: extra CA (L1), deadlines, body cap and proxy env (L3), exports (L6)', () => {
  it('L1/NL3: extraCa adds to every CA Node trusts by default (tls.getCACertificates(\'default\')), plus the extra one', () => {
    const list = caWithSystemRoots(cert) ?? [];
    const base = tls.getCACertificates('default');
    expect(list.length).toBe(base.length + 1);
    for (const root of base) expect(list).toContain(root);
    expect(list).toContain(cert.toString('utf8'));
    expect(caWithSystemRoots(undefined)).toBeUndefined(); // no option: Node's default store, untouched
  });

  it('L1: verification stays on: a server whose certificate the extra CA did not sign is refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-mcp-tls2-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'),
      '-days', '1', '-subj', '/CN=mcp.test', '-addext', 'subjectAltName=DNS:mcp.test'], { stdio: 'ignore' });
    const other = readFileSync(join(dir, 'c.pem'));
    rmSync(dir, { recursive: true, force: true });
    const { resolver } = resolverOf({ 'mcp.test': ['127.0.0.1'] });
    const f = pinnedFetch({ resolver, allow, extraCa: other, requestTimeoutMs: 3_000, streamHeadersTimeoutMs: 3_000 });
    await expect(f(`https://mcp.test:${tlsPort}/mcp`, { method: 'POST', body: '{}' })).rejects.toThrow(/self[- ]signed|certificate/i);
  });

  describe('deadlines and the body cap against a loopback server', () => {
    let srv2: http.Server;
    let p2 = 0;
    const drips = { body: 0, stream: 0 };
    let streamDone: () => void = () => undefined;
    beforeAll(async () => {
      srv2 = http.createServer((req, res) => {
        req.resume();
        if (req.url === '/drip-body') { // headers at once, then a body byte every 50 ms, never ending
          res.writeHead(200, { 'content-type': 'application/json' });
          const iv = setInterval(() => { drips.body++; res.write(' '); }, 50);
          res.on('close', () => clearInterval(iv));
          return;
        }
        if (req.url === '/nohead') return; // never answers
        if (req.url === '/stream') { // an event stream that outlives the request deadline: 12 events 50 ms apart
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          const iv = setInterval(() => { drips.stream++; res.write('data: x\n\n'); if (drips.stream === 12) { clearInterval(iv); res.end(); streamDone(); } }, 50);
          res.on('close', () => clearInterval(iv));
          return;
        }
        const big = /^\/big\/(\d+)$/.exec(req.url ?? '');
        if (big) { res.writeHead(200); res.end(Buffer.alloc(Number(big[1]), 120)); return; }
        res.writeHead(200).end('ok');
      });
      await new Promise<void>((r) => srv2.listen(0, '127.0.0.1', r));
      p2 = (srv2.address() as AddressInfo).port;
    });
    afterAll(async () => { srv2.closeAllConnections(); await new Promise((r) => srv2.close(r)); });

    it('a POST has a TOTAL deadline: a body that keeps dripping is cut at requestTimeoutMs', async () => {
      const f = pinnedFetch({ requestTimeoutMs: 400, streamHeadersTimeoutMs: 60_000 });
      const before = drips.body;
      const t0 = Date.now();
      const read = f(`http://127.0.0.1:${p2}/drip-body`, { method: 'POST', body: '{}' }).then((r) => r.text());
      await expect(read).rejects.toThrow();
      expect(drips.body - before).toBeGreaterThan(1); // the headers came and the body was flowing: the cut is not a headers timeout
      expect(Date.now() - t0).toBeLessThan(5_000);
    });

    it('a GET (the server event stream) has a headers-only deadline: no headers → refused; a stream longer than requestTimeoutMs is not cut', async () => {
      const f = pinnedFetch({ requestTimeoutMs: 100, streamHeadersTimeoutMs: 300 });
      await expect(f(`http://127.0.0.1:${p2}/nohead`, { method: 'GET' })).rejects.toMatchObject({ reason: 'timeout' });
      const done = new Promise<void>((r) => { streamDone = r; });
      const t0 = Date.now();
      const body = await (await f(`http://127.0.0.1:${p2}/stream`, { method: 'GET', headers: { accept: 'text/event-stream' } })).text();
      await done;
      expect(body.split('data: x').length - 1).toBe(12);
      expect(Date.now() - t0).toBeGreaterThan(100); // it outlived requestTimeoutMs
    });

    it('a response body over maxBodyBytes is refused; one at the cap is read (default 16 MiB)', async () => {
      const f = pinnedFetch({ requestTimeoutMs: 5_000, streamHeadersTimeoutMs: 5_000, maxBodyBytes: 1024 * 1024 });
      expect((await (await f(`http://127.0.0.1:${p2}/big/${1024 * 1024}`, { method: 'POST', body: '{}' })).arrayBuffer()).byteLength).toBe(1024 * 1024);
      await expect(f(`http://127.0.0.1:${p2}/big/${1024 * 1024 + 1}`, { method: 'POST', body: '{}' }).then((r) => r.arrayBuffer())).rejects.toThrow(/too large/);
      expect(DEFAULT_MAX_BODY_BYTES).toBe(16 * 1024 * 1024);
    });

    it('proxy environment variables never route an MCP request (the global agent in the same process does use them)', async () => {
      let proxyHits = 0;
      const proxy = http.createServer((req, res) => { proxyHits++; req.resume(); res.writeHead(502).end(); });
      await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
      const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
      try {
        const env: NodeJS.ProcessEnv = { ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl, NO_PROXY: '', no_proxy: '', TARGET: `http://127.0.0.1:${p2}/ok` };
        delete env['NODE_OPTIONS'];
        const out = await new Promise<string>((resolve, reject) => {
          execFile(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./fixtures/mcp/proxy-probe.ts', import.meta.url))], { env, timeout: 30_000 }, (err, stdout, stderr) => (err ? reject(new Error(stderr || String(err))) : resolve(stdout)));
        });
        const r = JSON.parse(out.trim().split('\n').pop()!) as { pinned: number; control: number };
        expect(r.control).toBe(502); // the env proxy is live in that process: the global agent went through it
        expect(r.pinned).toBe(200); // pinnedFetch went straight to the target
        expect(proxyHits).toBe(1); // the control's request only
      } finally {
        proxy.closeAllConnections(); await new Promise((r) => proxy.close(r));
      }
    }, 40_000);
  });

  it('L6: McpFetchRefusal and BackoffOptions are exported from the package index', async () => {
    const index = await import('../src/index.ts');
    expect(index.McpFetchRefusal).toBe(McpFetchRefusal);
    const b: IndexBackoff = { initialMs: 1, maxMs: 2, healthyMs: 3 };
    expect(index.backoffMs(5, b)).toBe(2);
  });
});

describe('extraCa keeps what Node already trusts (review NL3)', () => {
  it('a server trusted only through NODE_EXTRA_CA_CERTS still verifies when an unrelated extraCa is set (child process)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-mcp-ca-'));
    try {
      const mk = (name: string, cn: string): void => {
        execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.pem`),
          '-days', '1', '-subj', `/CN=${cn}`, '-addext', `subjectAltName=DNS:${cn}`], { stdio: 'ignore' });
      };
      mk('srv', 'env.test');
      mk('other', 'other.test');
      const env: NodeJS.ProcessEnv = { ...process.env, NODE_EXTRA_CA_CERTS: join(dir, 'srv.pem'), SRV_KEY: join(dir, 'srv.key'), SRV_CERT: join(dir, 'srv.pem'), EXTRA_CA: join(dir, 'other.pem') };
      delete env['NODE_OPTIONS'];
      const out = await new Promise<string>((resolve, reject) => {
        execFile(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./fixtures/mcp/ca-probe.ts', import.meta.url))], { env, timeout: 30_000 }, (err, stdout, stderr) => (err ? reject(new Error(stderr || String(err))) : resolve(stdout)));
      });
      expect(JSON.parse(out.trim().split('\n').pop()!)).toEqual({ status: 200, body: 'ok' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 40_000);
});
