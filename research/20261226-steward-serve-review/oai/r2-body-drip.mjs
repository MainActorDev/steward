// r2: does D22's config (requestTimeout 0, headersTimeout 10 s, check 1 s, connectionTimeout 60 s) bound a client that
// sends headers at once and then drips the BODY? Compare with requestTimeout 5 s. Bounded run: 20 s per leg.
import Fastify from 'fastify'; import net from 'node:net';
const out = { node: process.version };
async function leg(label, opts) {
  const { top = {}, ...rest } = opts; opts = rest;
  const app = Fastify({ ...top, bodyLimit: 1 << 20, connectionTimeout: 60_000, keepAliveTimeout: 72_000, http: { headersTimeout: 10_000, connectionsCheckingInterval: 1_000, ...opts } });
  let handlerAt = null;
  app.post('/v1/runs', async (req) => { handlerAt = Date.now(); return { ok: true }; });
  await app.listen({ port: 0, host: '127.0.0.1' }); const port = app.server.address().port;
  const t0 = Date.now();
  const r = await new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1'); let status = null; let iv;
    s.on('data', (d) => { status ??= d.toString().split('\r\n')[0]; });
    s.on('close', () => { clearInterval(iv); resolve({ closedAfterMs: Date.now() - t0, status }); });
    s.on('error', () => {});
    s.write('POST /v1/runs HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{');
    iv = setInterval(() => s.write(' '), 2_000);
    setTimeout(() => { clearInterval(iv); resolve({ closedAfterMs: null, why: 'still open at 20 s', status }); s.destroy(); }, 20_000);
  });
  out[label] = { ...r, handlerRan: handlerAt !== null };
  out[label].serverRequestTimeout = app.server.requestTimeout; await app.close();
}
await leg('D22 as planned (requestTimeout 0)', {});
await leg('Fastify top-level requestTimeout 12 s', { top: { requestTimeout: 12_000 } });
console.log(JSON.stringify(out, null, 1));
