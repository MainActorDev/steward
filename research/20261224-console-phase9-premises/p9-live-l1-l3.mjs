// L1–L3: what the released Console 0.6.0 (run from source at console-v0.6.0 = main 0c51ec2, logins off, 127.0.0.1)
// answers to OTLP requests and to a `serve` key request. Usage: BASE=http://127.0.0.1:<port> node p9-live-l1-l3.mjs
import zlib from 'node:zlib';
const BASE = process.env.BASE;
const H = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', origin: BASE };
const show = async (label, res) => { const t = await res.text(); console.log(`${label}: ${res.status} ${res.headers.get('content-type')} ${t.slice(0, 220)}`); return t; };

const pr = await fetch(`${BASE}/api/projects`, { method: 'POST', headers: H, body: JSON.stringify({ id: 'p9-live', name: 'p9 live' }) });
await show('create project', pr);
const kr = await fetch(`${BASE}/api/projects/p9-live/keys`, { method: 'POST', headers: H, body: JSON.stringify({ label: 'otlp' }) });
const kt = await kr.text(); console.log('create ingest key:', kr.status);
const key = JSON.parse(kt).secret ?? JSON.parse(kt).key?.secret;
await show('L3 create key scope serve', await fetch(`${BASE}/api/projects/p9-live/keys`, { method: 'POST', headers: H, body: JSON.stringify({ label: 's', scope: 'serve' }) }));
await show('L3 create key scope evals (control)', await fetch(`${BASE}/api/projects/p9-live/keys`, { method: 'POST', headers: H, body: JSON.stringify({ label: 'e', scope: 'evals' }) }));

const body = JSON.stringify({ resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'x' } }] }, scopeSpans: [{ spans: [{ traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331', name: 'root', kind: 1, startTimeUnixNano: '1798000000000000000', endTimeUnixNano: '1798000001000000000' }] }] }] });
const otlp = `${BASE}/otlp/v1/traces`;
await show('L1 /otlp no key json', await fetch(otlp, { method: 'POST', headers: { 'content-type': 'application/json' }, body }));
await show('L1 /otlp key json', await fetch(otlp, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body }));
await show('L2 /otlp key json gzip', await fetch(otlp, { method: 'POST', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', authorization: `Bearer ${key}` }, body: zlib.gzipSync(body) }));
await show('L2 /otlp key protobuf', await fetch(otlp, { method: 'POST', headers: { 'content-type': 'application/x-protobuf', authorization: `Bearer ${key}` }, body: Buffer.from([0x0a, 0x00]) }));
await show('L1 /otlp/v1/metrics', await fetch(`${BASE}/otlp/v1/metrics`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: '{}' }));
await show('L1 GET /otlp/v1/traces (html accept)', await fetch(otlp, { headers: { accept: 'text/html' } }));
await show('/v1/serve/authorize (ingest key)', await fetch(`${BASE}/v1/serve/authorize`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ key }) }));
