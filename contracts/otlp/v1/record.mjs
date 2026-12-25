// Records the A12 fixtures (phase-9 plan §3 item 1a) from the OFFICIAL OpenTelemetry JS exporters:
// @opentelemetry/exporter-trace-otlp-http and -proto 0.303.0 with @opentelemetry/sdk-trace 3.2.0, installed in a
// scratch folder outside the repo (never a dependency). One TracerProvider with four BatchSpanProcessors (JSON and
// protobuf, each plain and gzip) records the SAME spans in all four encodings, so all four must store identical rows.
// A local node:http catcher writes each request body exactly as received (still gzipped where it was) plus a
// manifest with the request headers that matter (content type, encoding; never the key).
//
// Usage: OTEL_DIR=<scratch folder with the packages> OUT_DIR=<this folder> node record.mjs
//
// The spans: an HTTP server root with a priced chat call (cache read tokens, a prompt the Console must not store
// with content off, an attribute outside the allow-list), a tool call and a chat call to an unknown model; a failed
// downstream HTTP call (status ERROR, error.type); a span whose parent never arrives (an orphan); and one trace from
// a tracer named `steward` carrying Steward's own run id and cost.
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(`${process.env.OTEL_DIR}/package.json`);
const out = process.env.OUT_DIR;
const got = [];
const srv = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    got.push({ path: req.url, contentType: req.headers['content-type'], contentEncoding: req.headers['content-encoding'] ?? null, body: Buffer.concat(chunks) });
    res.writeHead(200, { 'content-type': req.headers['content-type'] });
    res.end(req.headers['content-type'].includes('json') ? '{}' : '');
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/otlp/v1/traces`;

const { TracerProvider, BatchSpanProcessor } = require('@opentelemetry/sdk-trace');
const { resourceFromAttributes } = require('@opentelemetry/resources');
const api = require('@opentelemetry/api');
const H = require('@opentelemetry/exporter-trace-otlp-http');
const P = require('@opentelemetry/exporter-trace-otlp-proto');
const processors = [
  new BatchSpanProcessor({ exporter: new H.OTLPTraceExporter({ url, compression: 'none' }) }),
  new BatchSpanProcessor({ exporter: new H.OTLPTraceExporter({ url, compression: 'gzip' }) }),
  new BatchSpanProcessor({ exporter: new P.OTLPTraceExporter({ url, compression: 'none' }) }),
  new BatchSpanProcessor({ exporter: new P.OTLPTraceExporter({ url, compression: 'gzip' }) }),
];
const provider = new TracerProvider({ resource: resourceFromAttributes({ 'service.name': 'checkout-api', 'deployment.environment.name': 'test' }), spanProcessors: processors });
const app = provider.getTracer('checkout-api', '1.4.0');
const steward = provider.getTracer('steward', '0.15.0');
// no context manager is registered, so every parent is passed explicitly as a context
const under = (parent) => api.trace.setSpan(api.ROOT_CONTEXT, parent);

// trace 1: an HTTP request with GenAI calls under it
const root = app.startSpan('POST /chat', { kind: api.SpanKind.SERVER, attributes: { 'http.request.method': 'POST', 'http.response.status_code': 200, 'session.id': 'sess-42' } });
{
  const chat = app.startSpan('chat gpt-4o-mini', { kind: api.SpanKind.CLIENT, attributes: {
    'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'openai', 'gen_ai.request.model': 'gpt-4o-mini', 'gen_ai.response.model': 'gpt-4o-mini',
    'gen_ai.usage.input_tokens': 1200, 'gen_ai.usage.output_tokens': 300, 'gen_ai.usage.cache_read.input_tokens': 200,
    'gen_ai.input.messages': '[{"role":"user","parts":[{"type":"text","content":"where is my parcel 4242?"}]}]',
    'gen_ai.agent.name': 'support-bot', 'app.internal.customer_email': 'someone@example.com',
  } }, under(root));
  app.startSpan('execute_tool track_parcel', { attributes: { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': 'track_parcel' } }, under(chat)).end();
  chat.end();
  const unknown = app.startSpan('chat acme-unknown-1', { kind: api.SpanKind.CLIENT, attributes: {
    'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'acme', 'gen_ai.request.model': 'acme-unknown-1', 'gen_ai.usage.input_tokens': 50, 'gen_ai.usage.output_tokens': 10,
  } }, under(root));
  unknown.end();
  const fail = app.startSpan('GET payments', { kind: api.SpanKind.CLIENT, attributes: { 'http.request.method': 'GET', 'error.type': 'TimeoutError' } }, under(root));
  fail.setStatus({ code: api.SpanStatusCode.ERROR, message: 'card 4242 declined after 30 s' });
  fail.end();
}
root.end();

// trace 2: a span whose parent lives in another service (never arrives)
const remote = api.trace.setSpanContext(api.ROOT_CONTEXT, { traceId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', spanId: '1122334455667788', traceFlags: 1, isRemote: true });
app.startSpan('consume parcel.events', { kind: api.SpanKind.CONSUMER }, remote).end();

// trace 3: Steward's own spans (its run id and its cost)
const run = steward.startSpan('invoke_agent support-bot', { attributes: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.id': 'support-bot', 'steward.status': 'ok' } });
const runId = run.spanContext().spanId;
run.setAttribute('steward.run.id', runId);
{
  steward.startSpan('chat gpt-4o-mini', { attributes: {
    'gen_ai.operation.name': 'chat', 'gen_ai.response.model': 'gpt-4o-mini', 'gen_ai.usage.input_tokens': 1000, 'gen_ai.usage.output_tokens': 100,
    'steward.run.id': runId, 'steward.cost.usd': 0.0012, 'steward.cost.priced': true,
  } }, under(run)).end();
}
run.end();

await provider.forceFlush();
await provider.shutdown();
srv.close();

const names = { 'application/json|none': 'traces.json', 'application/json|gzip': 'traces.json.gz', 'application/x-protobuf|none': 'traces.pb', 'application/x-protobuf|gzip': 'traces.pb.gz' };
const manifest = [];
for (const g of got) {
  const file = names[`${g.contentType}|${g.contentEncoding ?? 'none'}`];
  if (!file) throw new Error(`unexpected request ${g.contentType} ${g.contentEncoding}`);
  if (manifest.some((m) => m.file === file)) throw new Error(`more than one request for ${file}`);
  writeFileSync(join(out, file), g.body);
  manifest.push({ file, path: g.path, contentType: g.contentType, contentEncoding: g.contentEncoding, bytes: g.body.length });
}
if (manifest.length !== 4) throw new Error(`expected 4 requests, got ${manifest.length}`);
const versions = Object.fromEntries(['@opentelemetry/sdk-trace', '@opentelemetry/exporter-trace-otlp-http', '@opentelemetry/exporter-trace-otlp-proto', '@opentelemetry/resources', '@opentelemetry/api']
  .map((p) => [p, JSON.parse(readFileSync(join(process.env.OTEL_DIR, 'node_modules', p, 'package.json'), 'utf8')).version]));
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify({ node: process.version, versions, requests: manifest.sort((a, b) => a.file.localeCompare(b.file)) }, null, 2)}\n`);
console.log(JSON.stringify(manifest));
