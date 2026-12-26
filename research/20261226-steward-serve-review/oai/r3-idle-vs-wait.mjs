// r3: does Fastify's connectionTimeout (socket idle; D22 60 s) cut a long-poll that writes nothing until it answers
// (GET …/wait holds ≤ 60 s)? Scaled: connectionTimeout 2 s, waits of 1.5 s and 3 s; also requestTimeout 30 s as planned.
import Fastify from 'fastify'; import http from 'node:http';
const out = { node: process.version };
const app = Fastify({ connectionTimeout: 2_000, requestTimeout: 30_000, http: { headersTimeout: 10_000, connectionsCheckingInterval: 1_000 } });
app.get('/wait', async (req) => { await new Promise((r) => setTimeout(r, Number(req.query.ms))); return { done: true }; });
await app.listen({ port: 0, host: '127.0.0.1' }); const port = app.server.address().port;
const get = (ms) => new Promise((resolve) => { const t0 = Date.now();
  http.get({ host: '127.0.0.1', port, path: `/wait?ms=${ms}`, agent: false }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b, ms: Date.now() - t0 })); })
    .on('error', (e) => resolve({ error: e.code ?? e.message, ms: Date.now() - t0 })); });
out.serverTimeout = app.server.timeout;
out['wait 1.5 s under idle 2 s'] = await get(1_500);
out['wait 3 s under idle 2 s'] = await get(3_000);
await app.close();
console.log(JSON.stringify(out, null, 1));
