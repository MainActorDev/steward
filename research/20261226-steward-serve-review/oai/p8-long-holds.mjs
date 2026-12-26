// p8 (r4, N1): long holds on non-stream routes, and what the official `openai` client does when a connection drops.
//  A (scaled): socket idle timeout 2 s; a silent 5 s hold dies at 2 s unless the route raises its own socket timeout
//     (req.raw.setTimeout(hold + 1 s)), then it answers 200 at 5 s.
//  B (real values, optional, argv[2] === 'full'): D22's settings (requestTimeout 30 s, headers 10 s, socket idle 60 s);
//     a native `GET …/wait` held 55 s (the planned clamp) answers 200; a 65 s hold with the route's own timeout raised
//     to 75 s answers 200 too (the adapter rule).
//  C: the `openai` client (7.82.1): connection reset on the first attempt → does it retry, is the body the same, which
//     headers mark the retry, does `idempotencyKey` reach the wire; client timeout shorter than the hold → retries?
import Fastify from 'fastify';
import OpenAI from 'openai';
const out = { node: process.version };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resp = (id) => ({ id, object: 'response', created_at: 1, status: 'completed', model: 'a', output: [{ type: 'message', id: 'm', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }], usage: null, error: null, incomplete_details: null, instructions: null, metadata: {}, parallel_tool_calls: false, temperature: null, tool_choice: 'auto', tools: [], top_p: null });

const holdServer = async (opts) => {
  const app = Fastify({ requestTimeout: opts.requestTimeout, connectionTimeout: opts.idle, http: { headersTimeout: opts.headers, connectionsCheckingInterval: 1_000 } });
  app.get('/hold', async (req) => {
    const ms = Number(req.query.ms); if (req.query.extend === '1') req.raw.setTimeout(ms + opts.margin);
    await sleep(ms); return { held: ms };
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  return app;
};
const hit = async (base, q) => { const t0 = Date.now(); try { const r = await fetch(`${base}/hold?${q}`); return { status: r.status, ms: Date.now() - t0 }; } catch (e) { return { error: e.cause?.code ?? e.message, ms: Date.now() - t0 }; } };

// A
{
  const app = await holdServer({ requestTimeout: 3_000, headers: 2_000, idle: 2_000, margin: 1_000 });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  out.A_scaled = { idleMs: 2_000, hold5sDefault: await hit(base, 'ms=5000&extend=0'), hold5sRaised: await hit(base, 'ms=5000&extend=1') };
  await app.close();
}
// B
if (process.argv[2] === 'full') {
  const app = await holdServer({ requestTimeout: 30_000, headers: 10_000, idle: 60_000, margin: 10_000 });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const [w55, h65] = await Promise.all([hit(base, 'ms=55000&extend=0'), hit(base, 'ms=65000&extend=1')]);
  out.B_full = { idleMs: 60_000, requestTimeoutMs: 30_000, wait55sDefaultIdle: w55, adapterHold65sRaised: h65 };
  await app.close();
}
// C
{
  const seen = []; let mode = 'reset-first';
  const app = Fastify();
  app.post('/v1/responses', async (req, reply) => {
    seen.push({ mode, retry: req.headers['x-stainless-retry-count'] ?? null, idem: req.headers['idempotency-key'] ?? null, body: JSON.stringify(req.body) });
    const n = seen.filter((s) => s.mode === mode).length;
    if (mode === 'reset-first' && n === 1) { req.raw.socket.destroy(); return reply; }
    if (mode === 'slow') { await sleep(1_500); }
    return resp('resp_' + seen.length);
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const baseURL = `http://127.0.0.1:${app.server.address().port}/v1`;
  const client = new OpenAI({ apiKey: 'x', baseURL });
  out.clientDefaults = { maxRetries: client.maxRetries, timeoutMs: client.timeout };
  const r1 = await client.responses.create({ model: 'a', input: 'hi' }, { idempotencyKey: 'idem-123' }).then((r) => r.id, (e) => 'error ' + e.constructor.name);
  out.C_resetFirst = { result: r1, requests: seen.filter((s) => s.mode === 'reset-first').map(({ retry, idem, body }) => ({ retry, idem, body })) };
  mode = 'reset-first-header';
  seen.length = 0; mode = 'reset-first';
  const r2 = await client.responses.create({ model: 'a', input: 'hi' }, { headers: { 'Idempotency-Key': 'hdr-456' } }).then((r) => r.id, (e) => 'error ' + e.constructor.name);
  out.C_resetFirstWithHeader = { result: r2, requests: seen.map(({ retry, idem }) => ({ retry, idem })) };
  seen.length = 0; mode = 'slow';
  const t0 = Date.now();
  const r3 = await client.responses.create({ model: 'a', input: 'hi' }, { timeout: 500 }).then((r) => r.id, (e) => 'error ' + e.constructor.name);
  out.C_clientTimeoutShorterThanHold = { result: r3, ms: Date.now() - t0, requests: seen.length, retryHeaders: seen.map((s) => s.retry) };
  await app.close();
}
console.log(JSON.stringify(out, null, 1));
