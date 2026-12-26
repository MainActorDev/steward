// L1–L3: the released Console's serve-side answers, against a running server (logins off, loopback).
// Usage: node l-live.mjs <baseUrl> <label>. Keys stay in memory; the output redacts every secret.
const base = process.argv[2]; const label = process.argv[3];
const H = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
const out = { label, node: process.version };
const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const pid = 'p-s1-' + Date.now().toString(36);
let r = await fetch(`${base}/api/projects`, { method: 'POST', headers: H, body: JSON.stringify({ id: pid, name: 'serve probe' }) });
out.projectCreate = r.status;
const key = async (scope) => { const r = await fetch(`${base}/api/projects/${pid}/keys`, { method: 'POST', headers: H, body: JSON.stringify({ label: scope + ' key', scope }) }); const b = await j(r); return { status: r.status, b }; };
const ing = await key('ingest'); const srv = await key('serve'); const ev = await key('evals');
const secretOf = (k) => k.b.secret ?? k.b.key?.secret ?? k.b.token;
out.keyCreate = { ingest: ing.status, serve: srv.status, evals: ev.status, answerFields: Object.keys(ing.b), keyFields: Object.keys(ing.b.key ?? {}) };
const ingestSecret = secretOf(ing); const serveSecret = secretOf(srv);
const auth = (k) => ({ authorization: `Bearer ${k}`, 'content-type': 'application/json' });
const authorize = async (body, k = ingestSecret, extra = {}) => {
  const r = await fetch(`${base}/v1/serve/authorize`, { method: 'POST', headers: { ...auth(k), ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const b = await j(r);
  return { status: r.status, cacheControl: r.headers.get('cache-control'), body: b && typeof b === 'object' ? { ...b, ...(b.budget ? { budget: b.budget } : {}) } : b };
};
const L1 = {};
L1.active = await authorize({ key: serveSecret });
L1.activeHasKeyBudget = Object.hasOwn(L1.active.body ?? {}, 'keyBudget');
L1.activeHasLimits = Object.hasOwn(L1.active.body ?? {}, 'limits');
L1.activeFields = Object.keys(L1.active.body ?? {});
L1.inactiveUnknown = await authorize({ key: 'stw_0123456789abcdef_' + 'x'.repeat(40) });
L1.inactiveIngestKey = await authorize({ key: ingestSecret });
L1.badShape = await authorize({ nokey: 1 });
L1.tooLarge = await authorize({ key: 'x'.repeat(2000) });
L1.callerIsServeKey = await authorize({ key: serveSecret }, serveSecret);
L1.noAuth = await (async () => { const r = await fetch(`${base}/v1/serve/authorize`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"key":"a"}' }); return { status: r.status, body: await j(r) }; })();
L1.gzip = await authorize({ key: serveSecret }, ingestSecret, { 'content-encoding': 'gzip' });
out.L1 = L1;
// L2: caller on a real /v1/events POST
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n / 2))].map((b) => b.toString(16).padStart(2, '0')).join('');
const traceId = hex(32); const runId = hex(16); const modelSpan = hex(16); const now = Date.now();
const baseEv = { v: 1, projectId: pid, traceId, runId, sessionId: 'sess_probe', caller: { keyId: (srv.b.key ?? srv.b).id } };
const events = [
  { ...baseEv, ts: now - 100, spanId: runId, type: 'run.start', name: 'serve.run' },
  { ...baseEv, ts: now - 10, spanId: modelSpan, parentSpanId: runId, type: 'model.end', name: 'model', hop: 0, requestedModel: 'mock', status: 'ok', served: { model: 'mock' }, usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 }, cost: { usd: 0.001, priced: true }, ms: 50 },
  { ...baseEv, ts: now, spanId: runId, type: 'run.end', name: 'serve.run', status: 'ok', hops: 1, ms: 100 },
];
r = await fetch(`${base}/v1/events`, { method: 'POST', headers: auth(ingestSecret), body: JSON.stringify({ events }) });
out.L2 = { status: r.status, ack: await j(r), traceId, runId, modelSpan, serveKeyId: (srv.b.key ?? srv.b).id, ingestKeyId: (ing.b.key ?? ing.b).id, projectId: pid };
console.log(JSON.stringify(out, null, 1).replaceAll(ingestSecret, '<ingest-secret>').replaceAll(serveSecret, '<serve-secret>'));
