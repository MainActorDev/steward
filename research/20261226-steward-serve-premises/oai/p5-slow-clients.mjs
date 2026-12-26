// p5: slow clients against Fastify 5 on Node 24 — what the defaults are, what a headers-drip client and a
// never-reading SSE client do, and that the planned caps (headers deadline, SSE write-buffer cap) end them.
import Fastify from 'fastify';
import net from 'node:net';
const out = { node: process.version };
const mk = async (opts) => {
  const app = Fastify(opts);
  app.get('/sse', (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = `data: ${'x'.repeat(1000)}\n\n`;
    let peak = 0; let dropped = false;
    const t = setInterval(() => {
      reply.raw.write(chunk);
      peak = Math.max(peak, reply.raw.writableLength);
      if (opts.sseCap && reply.raw.writableLength > opts.sseCap) { dropped = true; clearInterval(t); reply.raw.destroy(); }
    }, 2);
    reply.raw.on('close', () => { clearInterval(t); app.sseResult = { peak, dropped }; });
    setTimeout(() => { clearInterval(t); app.sseResult ??= { peak, dropped, stillOpen: !reply.raw.destroyed }; app.sseResultFinal = { peak, dropped }; reply.raw.destroy(); }, 6000);
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  return app;
};
// 1. defaults
const d = await mk({});
out.defaults = { headersTimeout: d.server.headersTimeout, requestTimeout: d.server.requestTimeout, keepAliveTimeout: d.server.keepAliveTimeout, timeout: d.server.timeout, maxHeadersCount: d.server.maxHeadersCount, maxRequestsPerSocket: d.server.maxRequestsPerSocket };
await d.close();
// 2. headers drip: a client sends one header byte per second; with the planned settings the server must cut it
const drip = async (app, label, maxMs) => new Promise((resolve) => {
  const t0 = Date.now(); const s = net.connect(app.server.address().port, '127.0.0.1');
  s.write('GET /x HTTP/1.1\r\nHost: a\r\n');
  const iv = setInterval(() => { if (!s.destroyed) s.write('X-A: b\r\n'); }, 500);
  let got = '';
  s.on('data', (b) => { got += b.toString(); });
  const done = (why) => { clearInterval(iv); resolve({ label, closedAfterMs: Date.now() - t0, why, status: got.split('\r\n')[0] || null }); s.destroy(); };
  s.on('close', () => done('server closed'));
  s.on('error', (e) => done('server reset: ' + e.code));
  setTimeout(() => done('still open at limit'), maxMs);
});
const tuned = await mk({ connectionTimeout: 10_000, keepAliveTimeout: 72_000, requestTimeout: 30_000, http: { headersTimeout: 3_000 } });
tuned.server.headersTimeout = 3_000; // Node checks headers every connectionsCheckingInterval (30 s default)
out.tunedAfter = { headersTimeout: tuned.server.headersTimeout, requestTimeout: tuned.server.requestTimeout, timeout: tuned.server.timeout };
out.dripTuned = await drip(tuned, 'headersTimeout 3 s, default 30 s check interval', 12_000);
await tuned.close();
const fast = Fastify({ http: { headersTimeout: 3_000, connectionsCheckingInterval: 500 }, connectionTimeout: 10_000 });
await fast.listen({ host: '127.0.0.1', port: 0 });
out.dripFastCheck = await drip(fast, 'headersTimeout 3 s, check interval 500 ms', 12_000);
await fast.close();
// 3. SSE client that never reads (socket paused, tiny receive buffer)
const sse = async (cap) => {
  const app = await mk({ sseCap: cap });
  const s = net.connect({ port: app.server.address().port, host: '127.0.0.1' });
  s.write('GET /sse HTTP/1.1\r\nHost: a\r\n\r\n');
  s.on('error', () => {});
  s.pause();
  await new Promise((r) => setTimeout(r, 6500));
  const res = app.sseResultFinal ?? app.sseResult; s.destroy(); await app.close();
  return { cap, ...res, rssMiB: Math.round(process.memoryUsage().rss / 1048576) };
};
out.sseNoCap = await sse(0);
out.sseCap1MiB = await sse(1024 * 1024);
console.log(JSON.stringify(out, null, 1));
