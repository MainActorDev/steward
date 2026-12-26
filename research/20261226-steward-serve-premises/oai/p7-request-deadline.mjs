// p7 (r3, H2): the planned D22 settings on Fastify 5 — top-level requestTimeout bounds a body drip, Node refuses
// headersTimeout > requestTimeout, requestTimeout does NOT cut a long SSE answer, and a per-process open-connection
// cap (server.maxConnections) refuses connections over the cap. Times are scaled (requestTimeout 3 s, headers 2 s)
// so one run takes ~15 s; the planned values (30 s / 10 s) are checked for acceptance and read back.
import Fastify from 'fastify';
import net from 'node:net';
const out = { node: process.version, fastify: Fastify().version };
const port = (app) => app.server.address().port;

// 1. the planned values are accepted and read back where Node enforces them
{
  const app = Fastify({ requestTimeout: 30_000, connectionTimeout: 60_000, http: { headersTimeout: 10_000, connectionsCheckingInterval: 1_000 } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  out.planned = { requestTimeout: app.server.requestTimeout, headersTimeout: app.server.headersTimeout, timeout: app.server.timeout };
  await app.close();
}
// 2. headersTimeout above a non-zero requestTimeout is refused at construction
try { Fastify({ requestTimeout: 5_000, http: { headersTimeout: 10_000 } }); out.headersAboveRequest = 'accepted'; }
catch (e) { out.headersAboveRequest = { code: e.code, message: e.message.slice(0, 120) }; }
// 3. requestTimeout under http: is overridden by Fastify's own top-level default (0)
{
  const app = Fastify({ http: { requestTimeout: 5_000 } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  out.requestTimeoutUnderHttp = app.server.requestTimeout; await app.close();
}
// scaled server: requestTimeout 3 s, headers 2 s, check every 250 ms; an SSE route that answers for 6 s
const mk = async (extra = {}) => {
  const app = Fastify({ requestTimeout: 3_000, connectionTimeout: 60_000, http: { headersTimeout: 2_000, connectionsCheckingInterval: 250 }, ...extra });
  app.post('/v1/runs', async (req) => ({ ok: true, bytes: JSON.stringify(req.body).length }));
  app.get('/sse', (req, reply) => {
    reply.hijack(); reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
    let n = 0; const t = setInterval(() => { reply.raw.write(`id: ${++n}\ndata: {}\n\n`); if (n === 12) { clearInterval(t); reply.raw.end(); } }, 500);
    reply.raw.on('close', () => clearInterval(t));
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  return app;
};
const drip = (p) => new Promise((resolve) => {
  const t0 = Date.now(); const s = net.connect(p, '127.0.0.1'); let got = '';
  s.write('POST /v1/runs HTTP/1.1\r\nHost: a\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{');
  const iv = setInterval(() => { if (!s.destroyed) s.write(' '); }, 500);
  s.on('data', (b) => { got += b.toString(); });
  const done = (why) => { clearInterval(iv); resolve({ closedAfterMs: Date.now() - t0, why, status: got.split('\r\n')[0] || null }); s.destroy(); };
  s.on('close', () => done('closed')); s.on('error', (e) => done('reset ' + e.code));
  setTimeout(() => done('still open at 10 s'), 10_000);
});
{
  const app = await mk();
  out.bodyDrip = await drip(port(app));
  // 4. a long SSE answer (6 s) is not cut by requestTimeout 3 s: it bounds receiving the request only
  const t0 = Date.now(); const r = await fetch(`http://127.0.0.1:${port(app)}/sse`); const txt = await r.text();
  out.sseLongerThanRequestTimeout = { status: r.status, events: (txt.match(/^id: /gm) ?? []).length, ms: Date.now() - t0 };
  await app.close();
}
// 5. per-process open-connection cap: server.maxConnections = 8; open 12 idle sockets
{
  const app = await mk(); app.server.maxConnections = 8; const dropped = [];
  app.server.on('drop', (d) => dropped.push(d?.remotePort ?? 1));
  const socks = await Promise.all(Array.from({ length: 12 }, () => new Promise((res) => { const s = net.connect(port(app), '127.0.0.1', () => res(s)); s.on('error', () => {}); })));
  await new Promise((r) => setTimeout(r, 400));
  const closed = socks.filter((s) => s.destroyed || s.readyState !== 'open').length;
  // a normal request still gets through after the idle ones go away
  socks.forEach((s) => s.destroy()); await new Promise((r) => setTimeout(r, 200));
  const ok = await fetch(`http://127.0.0.1:${port(app)}/v1/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  out.connectionCap = { maxConnections: 8, opened: 12, dropEvents: dropped.length, clientSeesClosed: closed, afterwardsStatus: ok.status };
  await app.close();
}
console.log(JSON.stringify(out, null, 1));
