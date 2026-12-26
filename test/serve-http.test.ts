/** steward serve S2 (plan D22, N3, §12b r3/r4 additions): the hardened HTTP server against real sockets on port 0.
 *  Timeouts are scaled down through the server options; the defaults themselves are pinned in serve-config.test.ts. */

import { describe, expect, it, afterEach } from 'vitest';
import net from 'node:net';
import { createServeHttp, type ServeHttp, type ServeHttpOptions } from '../src/serve/server.ts';
import { noneAuth, staticAuth } from '../src/serve/auth.ts';
import { parseTrustList } from '../src/serve/config.ts';

const running: ServeHttp[] = [];
const sockets: net.Socket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.destroy();
  await Promise.all(running.splice(0).map((s) => s.close()));
});

async function start(extra: Partial<ServeHttpOptions> = {}, setup?: (s: ServeHttp) => void): Promise<{ s: ServeHttp; port: number }> {
  const s = createServeHttp({ host: '127.0.0.1', port: 0, auth: noneAuth(), ...extra });
  setup?.(s);
  running.push(s);
  const { port } = await s.listen();
  return { s, port };
}

interface Raw { sock: net.Socket; data: () => string; closed: Promise<number> }
function raw(port: number): Promise<Raw> {
  return new Promise((ok, fail) => {
    const sock = net.connect(port, '127.0.0.1');
    sockets.push(sock);
    let buf = '';
    const t0 = Date.now();
    const closed = new Promise<number>((done) => { sock.on('close', () => done(Date.now() - t0)); });
    sock.on('data', (c: Buffer) => { buf += c.toString('latin1'); });
    sock.on('error', () => {});
    sock.once('connect', () => ok({ sock, data: () => buf, closed }));
    sock.once('error', fail);
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out waiting'); await sleep(10); }
}

describe('review L1: client errors answer the API problem JSON with a code', () => {
  const body = (text: string): Record<string, unknown> => JSON.parse(text.slice(text.indexOf('\r\n\r\n') + 4)) as Record<string, unknown>;
  it('408 (body drip), 431 (a 20 KB header) and 400 (an unparseable request) are problem JSON with a fixed code and Connection: close', async () => {
    const { port } = await start({ requestTimeoutMs: 1_500, headersTimeoutMs: 1_000, connectionsCheckingIntervalMs: 200 },
      (s) => { s.app.post('/drip', async () => ({ ok: true })); });
    const a = await raw(port);
    a.sock.write('POST /drip HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{');
    await waitFor(() => a.data().includes('HTTP/1.1 408') && a.data().includes('}'), 4_000);
    expect(a.data()).toMatch(/content-type: application\/problem\+json/i);
    expect(a.data()).toMatch(/connection: close/i);
    expect(body(a.data())).toMatchObject({ status: 408, code: 'REQUEST_TIMEOUT' });
    const b = await raw(port);
    b.sock.write(`GET /healthz HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${'k'.repeat(20_000)}\r\n\r\n`);
    await waitFor(() => b.data().includes('HTTP/1.1 431') && b.data().includes('}'), 4_000);
    expect(body(b.data())).toMatchObject({ status: 431, code: 'HEADERS_TOO_LARGE' });
    expect(b.data()).not.toContain('kkkkkkkk');
    const c = await raw(port);
    c.sock.write('GARBAGE\r\n\r\n');
    await waitFor(() => c.data().includes('HTTP/1.1 400') && c.data().includes('}'), 4_000);
    expect(body(c.data())).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
    expect(c.data()).not.toContain('GARBAGE');
  });
});

describe('request deadlines (H2, p5, p7)', () => {
  it('a body drip gets 408 within requestTimeout + 1 s and no handler runs', async () => {
    let ran = 0;
    const { port } = await start({ requestTimeoutMs: 1_500, headersTimeoutMs: 1_000, connectionsCheckingIntervalMs: 200 },
      (s) => { s.app.post('/drip', async () => { ran += 1; return { ok: true }; }); });
    const r = await raw(port);
    r.sock.write('POST /drip HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{');
    const t0 = Date.now();
    const drip = setInterval(() => { if (!r.sock.destroyed) r.sock.write(' '); }, 300);
    try {
      await waitFor(() => r.data().includes('HTTP/1.1 408'), 4_000);
    } finally { clearInterval(drip); }
    expect(Date.now() - t0).toBeLessThan(1_500 + 1_000);
    expect(ran).toBe(0);
  });

  it('a headers drip gets 408 within the headers timeout + the check interval', async () => {
    const { port } = await start({ requestTimeoutMs: 3_000, headersTimeoutMs: 800, connectionsCheckingIntervalMs: 200 });
    const r = await raw(port);
    r.sock.write('GET /healthz HTTP/1.1\r\n');
    const t0 = Date.now();
    let i = 0;
    const drip = setInterval(() => { if (!r.sock.destroyed) r.sock.write(`X-Drip-${i++}: a\r\n`); }, 150);
    try {
      await waitFor(() => r.data().includes('HTTP/1.1 408') || r.sock.destroyed, 4_000);
    } finally { clearInterval(drip); }
    expect(Date.now() - t0).toBeLessThan(800 + 200 + 700);
  });

  it('an answer that outlives requestTimeout is not cut (it bounds receiving only)', async () => {
    const { port } = await start({ requestTimeoutMs: 1_000, headersTimeoutMs: 500, connectionsCheckingIntervalMs: 100 }, (s) => {
      s.app.get('/slow', (_req, reply) => {
        reply.hijack();
        reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
        let n = 0;
        const t = setInterval(() => { reply.raw.write(`data: ${n}\n\n`); if (++n === 12) { clearInterval(t); reply.raw.end(); } }, 200);
      });
    });
    const res = await fetch(`http://127.0.0.1:${port}/slow`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text.match(/^data: /gm)?.length).toBe(12); // 2.4 s of answer under a 1 s requestTimeout
  });

  it('refuses headers timeout > request timeout (Node is silent about it with requestTimeout top-level, p7b)', () => {
    expect(() => createServeHttp({ host: '127.0.0.1', port: 0, auth: noneAuth(), requestTimeoutMs: 1_000, headersTimeoutMs: 2_000 })).toThrow(/headersTimeoutMs/);
  });

  it('the Fastify instance carries the top-level requestTimeout (not 0) and the http options', async () => {
    const { s } = await start({ requestTimeoutMs: 12_000 });
    expect(s.app.server.requestTimeout).toBe(12_000);
    expect(s.app.server.headersTimeout).toBe(10_000);
    expect(s.app.server.keepAliveTimeout).toBe(72_000);
    expect(s.app.server.maxRequestsPerSocket).toBe(1_000);
    expect(s.app.server.timeout).toBe(60_000);
    expect(s.app.server.maxConnections).toBe(1_024);
  });
});

describe('connection caps (H2, N3)', () => {
  it('maxConnections: sockets over the cap are dropped, and a later request answers', async () => {
    const { s, port } = await start({ maxConnections: 4 });
    let drops = 0;
    s.app.server.on('drop', () => { drops += 1; });
    const rs: Raw[] = [];
    for (let i = 0; i < 6; i++) rs.push(await raw(port));
    await waitFor(() => drops === 2);
    await Promise.all(rs.slice(4).map((r) => r.closed));
    for (const r of rs) r.sock.destroy();
    await waitFor(() => s.openByAddress().size === 0);
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
  });

  it('per address: the 65th socket from one peer is closed, with exactly one warning', async () => {
    const lines: string[] = [];
    const { s, port } = await start({ trustProxy: parseTrustList('10.0.0.0/8'), log: (l) => lines.push(l) });
    const rs: Raw[] = [];
    for (let i = 0; i < 64; i++) rs.push(await raw(port));
    await waitFor(() => s.openByAddress().get('127.0.0.1') === 64);
    const r65 = await raw(port);
    const r66 = await raw(port);
    await Promise.all([r65.closed, r66.closed]);
    expect(rs.every((r) => !r.sock.destroyed)).toBe(true);
    expect(lines.filter((l) => l.includes('over 64 open connections per address'))).toHaveLength(1);
    expect(lines[0]).toMatch(/127\.0\.0\.1.*STEWARD_SERVE_TRUST_PROXY/);
  });

  it('a listed proxy peer is exempt: 65 sockets from 127.0.0.1 stay open with 127.0.0.1/32 trusted', async () => {
    const lines: string[] = [];
    const { port } = await start({ trustProxy: parseTrustList('127.0.0.1/32'), log: (l) => lines.push(l) });
    const rs: Raw[] = [];
    for (let i = 0; i < 65; i++) rs.push(await raw(port));
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
    expect(rs.every((r) => !r.sock.destroyed)).toBe(true);
    expect(lines).toEqual([]);
  });

  it('request.ip takes X-Forwarded-For only from a listed peer', async () => {
    const route = (s: ServeHttp) => { s.app.get('/ip', async (req) => ({ ip: req.ip })); };
    const a = await start({ trustProxy: parseTrustList('127.0.0.1/32') }, route);
    const b = await start({ trustProxy: parseTrustList('10.0.0.0/8') }, route);
    const c = await start({}, route);
    const ip = async (port: number) => ((await (await fetch(`http://127.0.0.1:${port}/ip`, { headers: { 'x-forwarded-for': '203.0.113.9' } })).json()) as { ip: string }).ip;
    expect(await ip(a.port)).toBe('203.0.113.9');
    expect(await ip(b.port)).toBe('127.0.0.1');
    expect(await ip(c.port)).toBe('127.0.0.1');
  });
});

describe('auth hook and problem answers', () => {
  const KEY = `PLANTED-static-${'k'.repeat(30)}`;

  it('every /v1 route needs the key; /healthz and /readyz do not; answers are fixed-text problem JSON', async () => {
    const lines: string[] = [];
    const { port } = await start({ auth: staticAuth(KEY), log: (l) => lines.push(l), ready: () => false },
      (s) => { s.app.get('/v1/agents', async (req) => ({ agents: [], principal: req.principal?.id })); });
    const base = `http://127.0.0.1:${port}`;
    const no = await fetch(`${base}/v1/agents`);
    expect(no.status).toBe(401);
    expect(no.headers.get('www-authenticate')).toBe('Bearer');
    expect(no.headers.get('content-type')).toMatch(/^application\/problem\+json(; charset=utf-8)?$/);
    expect(await no.json()).toEqual({ type: 'about:blank', title: 'Unauthenticated', status: 401, code: 'UNAUTHENTICATED', detail: 'A valid key is required: send Authorization: Bearer <key>.' });
    const wrong = await fetch(`${base}/v1/agents`, { headers: { authorization: `Bearer ${KEY}x` } });
    expect(wrong.status).toBe(401);
    const ok = await fetch(`${base}/v1/agents`, { headers: { authorization: `Bearer ${KEY}` } });
    expect(await ok.json()).toEqual({ agents: [], principal: 'static' });
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    const ready = await fetch(`${base}/readyz`);
    expect([ready.status, await ready.json()]).toEqual([503, { ready: false }]);
    // an unknown /v1 route is 401 before it is 404 (no route discovery without a key)
    expect((await fetch(`${base}/v1/nope`)).status).toBe(401);
    expect((await fetch(`${base}/v1/nope`, { headers: { authorization: `Bearer ${KEY}` } })).status).toBe(404);
    expect(lines.join('\n')).not.toContain('PLANTED');
  });

  it('a 503 from the authenticator answers AUTH_UNAVAILABLE with Retry-After', async () => {
    const { port } = await start({ auth: { mode: 'console', ready: () => true, authenticate: async () => ({ ok: false, status: 503, code: 'AUTH_UNAVAILABLE', retryAfterS: 7 }) } });
    const r = await fetch(`http://127.0.0.1:${port}/v1/agents`, { headers: { authorization: 'Bearer x' } });
    expect(r.status).toBe(503);
    expect(r.headers.get('retry-after')).toBe('7');
    expect(((await r.json()) as { code: string }).code).toBe('AUTH_UNAVAILABLE');
  });

  it('SERVE_CONSOLE_AUTH: fixed-text 503; /readyz follows the authenticator, /healthz stays live', async () => {
    let ready = false;
    const { port } = await start({ auth: { mode: 'console', ready: () => ready, authenticate: async () => ({ ok: false, status: 503, code: 'SERVE_CONSOLE_AUTH', retryAfterS: 30 }) } });
    const base = `http://127.0.0.1:${port}`;
    const r = await fetch(`${base}/v1/agents`, { headers: { authorization: 'Bearer x' } });
    expect([r.status, r.headers.get('retry-after')]).toEqual([503, '30']);
    expect(await r.json()).toEqual({ type: 'about:blank', title: 'Auth misconfigured', status: 503, code: 'SERVE_CONSOLE_AUTH',
      detail: 'The server cannot check keys: its Console refused the server\'s own key. The operator must fix it.' });
    expect((await fetch(`${base}/readyz`)).status).toBe(503);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    ready = true;
    expect((await fetch(`${base}/readyz`)).status).toBe(200);
  });

  it('413 over the body limit, 415 for text/plain or a Content-Encoding, 400 for bad JSON', async () => {
    const { port } = await start({ bodyLimit: 1_024 }, (s) => { s.app.post('/v1/echo', async (req) => ({ got: req.body })); });
    const post = (body: string, headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/v1/echo`, { method: 'POST', body, headers });
    const code = async (r: Response) => [r.status, ((await r.json()) as { code: string }).code];
    expect(await code(await post(JSON.stringify({ x: 'y'.repeat(2_000) }), { 'content-type': 'application/json' }))).toEqual([413, 'BODY_TOO_LARGE']);
    expect(await code(await post('hello', { 'content-type': 'text/plain' }))).toEqual([415, 'UNSUPPORTED_MEDIA_TYPE']);
    expect(await code(await post('{}', { 'content-type': 'application/json', 'content-encoding': 'gzip' }))).toEqual([415, 'UNSUPPORTED_MEDIA_TYPE']);
    expect(await code(await post('{"a":', { 'content-type': 'application/json' }))).toEqual([400, 'VALIDATION']);
    expect(await (await post('{"a":1}', { 'content-type': 'application/json' })).json()).toEqual({ got: { a: 1 } });
  });

  it('CORS is off by default and an explicit allow-list otherwise (never *)', async () => {
    const off = await start();
    const r1 = await fetch(`http://127.0.0.1:${off.port}/healthz`, { headers: { origin: 'https://a.example.com' } });
    expect(r1.headers.get('access-control-allow-origin')).toBeNull();
    const on = await start({ corsOrigins: ['https://a.example.com'] });
    const r2 = await fetch(`http://127.0.0.1:${on.port}/healthz`, { headers: { origin: 'https://a.example.com' } });
    expect(r2.headers.get('access-control-allow-origin')).toBe('https://a.example.com');
    const r3 = await fetch(`http://127.0.0.1:${on.port}/healthz`, { headers: { origin: 'https://evil.example.com' } });
    expect(r3.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await fetch(`http://127.0.0.1:${on.port}/v1/agents`, { method: 'OPTIONS', headers: { origin: 'https://a.example.com', 'access-control-request-method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-headers')).toMatch(/idempotency-key/);
  });
});
