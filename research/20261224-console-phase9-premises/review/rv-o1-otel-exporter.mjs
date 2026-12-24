// (sdk-trace 3.x: BatchSpanProcessor takes { exporter, ...options })
// rv-o1: what the OFFICIAL OpenTelemetry JS exporters (exporter-trace-otlp-http / -proto 0.303.0, sdk-trace 3.2.0)
// send to a local node:http catcher, and how they react to 400 / 413 / 429+Retry-After / 503 / partial_success.
// Usage: OTEL_DIR=<folder outside the repo with the packages> node rv-o1-otel-exporter.mjs
import http from 'node:http';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
const require = createRequire(`${process.env.OTEL_DIR}/package.json`);
const mode = { status: 200, body: null, headers: {} };
const log = [];
const srv = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const enc = req.headers['content-encoding'];
    const body = enc === 'gzip' ? zlib.gunzipSync(raw) : raw;
    let spans = null;
    if ((req.headers['content-type'] || '').includes('json')) {
      const j = JSON.parse(body.toString());
      spans = j.resourceSpans.flatMap((r) => r.scopeSpans.flatMap((s) => s.spans)).length;
    }
    const auth = req.headers.authorization ? req.headers.authorization.replace(/stw_[A-Za-z0-9_]+/, 'stw_<scrubbed>') : null;
    log.push({ t: Date.now(), path: req.url, ct: req.headers['content-type'], enc: enc ?? null, auth, ua: req.headers['user-agent'], raw: raw.length, inflated: body.length, spans, firstBytes: body.subarray(0, 120).toString('latin1').replace(/[^\x20-\x7e]/g, '.') });
    res.writeHead(mode.status, { 'content-type': req.headers['content-type'], ...mode.headers });
    res.end(mode.body ?? (req.headers['content-type'].includes('json') ? '{}' : ''));
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const { TracerProvider, BatchSpanProcessor } = require('@opentelemetry/sdk-trace');
const { resourceFromAttributes } = require('@opentelemetry/resources');
const { diag, DiagLogLevel } = require('@opentelemetry/api');
const diagLines = [];
diag.setLogger({ error: (...a) => diagLines.push('E ' + a.join(' ').slice(0, 200)), warn: (...a) => diagLines.push('W ' + a.join(' ').slice(0, 200)), info: () => {}, debug: () => {}, verbose: () => {} }, DiagLogLevel.WARN);

function attrs(i, extra) {
  const a = { 'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'openai', 'gen_ai.request.model': 'gpt-4o-mini', 'gen_ai.response.model': 'gpt-4o-mini-2024-07-18', 'gen_ai.usage.input_tokens': 1200 + i, 'gen_ai.usage.output_tokens': 300, 'gen_ai.response.id': 'chatcmpl-' + 'x'.repeat(29), 'gen_ai.response.finish_reasons': ['stop'], 'session.id': 'sess-0001', 'gen_ai.agent.id': 'agent-support' };
  for (let k = 0; k < extra; k++) a[`app.extra.attr_${k}`] = 'v'.repeat(40);
  return a;
}
async function batchRun(label, Exporter, opts, n, extra) {
  log.length = 0; mode.status = 200; mode.body = null; mode.headers = {};
  const exporter = new Exporter({ url: `http://127.0.0.1:${port}/otlp/v1/traces`, ...opts });
  const p = new TracerProvider({ resource: resourceFromAttributes({ 'service.name': 'demo-app' }), spanProcessors: [new BatchSpanProcessor({ exporter })] });
  const tr = p.getTracer('demo', '1.0.0');
  for (let i = 0; i < n; i++) { const s = tr.startSpan('chat gpt-4o-mini', { attributes: attrs(i, extra) }); s.end(); }
  await p.forceFlush(); await p.shutdown();
  const rows = log.map((l) => ({ ct: l.ct, enc: l.enc, raw: l.raw, inflated: l.inflated, spans: l.spans }));
  console.log(JSON.stringify({ label, n, extra, requests: rows.length, rows }));
}
const H = require('@opentelemetry/exporter-trace-otlp-http');
const P = require('@opentelemetry/exporter-trace-otlp-proto');
// 1) batch sizes at default BatchSpanProcessor settings (maxQueueSize 2048 drops beyond the queue, so n = 2000)
for (const [lbl, E] of [['http-json', H.OTLPTraceExporter], ['proto', P.OTLPTraceExporter]]) {
  for (const compression of ['none', 'gzip']) for (const extra of [0, 10]) await batchRun(`${lbl} ${compression}`, E, { compression }, 2000, extra);
}
// 2) header env format
process.env.OTEL_EXPORTER_OTLP_HEADERS = 'Authorization=Bearer%20stw_abc_def';
log.length = 0;
{ const e = new H.OTLPTraceExporter({ url: `http://127.0.0.1:${port}/otlp/v1/traces` });
  const p = new TracerProvider({ spanProcessors: [new BatchSpanProcessor({ exporter: e })] }); p.getTracer('x').startSpan('a').end(); await p.forceFlush(); await p.shutdown();
  console.log(JSON.stringify({ label: 'env OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<key>', auth: log[0]?.auth, ua: log[0]?.ua })); }
process.env.OTEL_EXPORTER_OTLP_HEADERS = 'Authorization=Bearer stw_abc_def';
log.length = 0;
{ const e = new H.OTLPTraceExporter({ url: `http://127.0.0.1:${port}/otlp/v1/traces` });
  const p = new TracerProvider({ spanProcessors: [new BatchSpanProcessor({ exporter: e })] }); p.getTracer('x').startSpan('a').end(); await p.forceFlush(); await p.shutdown();
  console.log(JSON.stringify({ label: 'env with a literal space (no %20)', auth: log[0]?.auth })); }
delete process.env.OTEL_EXPORTER_OTLP_HEADERS;
// 3) reactions: one export call, count attempts and spacing
const cases = [
  ['400 Status', 400, JSON.stringify({ code: 3, message: 'bad' }), {}],
  ['413 Status', 413, JSON.stringify({ code: 3, message: 'too large' }), {}],
  ['429 Retry-After: 2', 429, JSON.stringify({ code: 8 }), { 'retry-after': '2' }],
  ['429 no Retry-After', 429, JSON.stringify({ code: 8 }), {}],
  ['503 Retry-After: 5', 503, JSON.stringify({ code: 14 }), { 'retry-after': '5' }],
  ['200 partialSuccess', 200, JSON.stringify({ partialSuccess: { rejectedSpans: 1, errorMessage: 'daily span limit for this project reached' } }), {}],
];
for (const [lbl, E] of [['http-json', H.OTLPTraceExporter], ['proto', P.OTLPTraceExporter]]) {
  for (const [name, status, body, headers] of cases) {
    log.length = 0; diagLines.length = 0;
    mode.status = status; mode.headers = headers;
    mode.body = lbl === 'proto' && status === 200 ? '' : body; // proto partial success needs a protobuf body; JSON only here
    if (lbl === 'proto' && status === 200) { continue; }
    const e = new E({ url: `http://127.0.0.1:${port}/otlp/v1/traces`, timeoutMillis: 30000 });
    const p = new TracerProvider({ spanProcessors: [new BatchSpanProcessor({ exporter: e, exportTimeoutMillis: 60000 })] });
    p.getTracer('x').startSpan('a').end();
    const t0 = Date.now();
    await p.forceFlush().catch((err) => diagLines.push('flush rejected ' + String(err).slice(0, 120)));
    const gaps = log.map((l) => l.t - t0);
    console.log(JSON.stringify({ exporter: lbl, answer: name, attempts: log.length, msSinceStart: gaps, elapsed: Date.now() - t0, diag: [...new Set(diagLines)].slice(0, 3) }));
    await p.shutdown().catch(() => {});
  }
}
srv.close();
