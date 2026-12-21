// p6b: through the real POST /v1/events route of a running Console 0.2.0 (main @ 2207b45, logins off, jobs off):
// create a project and a key, post the denied.jsonl run rewritten to carry BUDGET_EXCEEDED and decisions[].code,
// then read the run's trace back through /api. The raw rows are read by the runner with psql.
// usage: node p6b-route-client.mjs <base url> <contracts/events/v1/denied.jsonl>
import { readFileSync } from 'node:fs';
const base = process.argv[2]; const fixture = process.argv[3];
const H = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
const j = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });
console.log('project', (await j(await fetch(`${base}/api/projects`, { method: 'POST', headers: H, body: JSON.stringify({ id: 'p5', name: 'p5 probe' }) }))).status);
const k = await j(await fetch(`${base}/api/projects/p5/keys`, { method: 'POST', headers: H, body: JSON.stringify({ label: 'probe' }) }));
const find = (o) => { if (typeof o === 'string' && o.startsWith('stw_')) return o; if (o && typeof o === 'object') for (const v of Object.values(o)) { const f = find(v); if (f) return f; } return undefined; };
const secret = find(k.body);
console.log('key', k.status, 'secret received:', typeof secret === 'string');
const ev = readFileSync(fixture, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((e) => {
  const x = { ...e, projectId: 'p5', ts: Date.now() };
  if ((x.type === 'model.end' || x.type === 'run.end') && x.errorCode === 'HOOK_DENIED') x.errorCode = 'BUDGET_EXCEEDED';
  if (Array.isArray(x.decisions)) x.decisions = x.decisions.map((d) => (d.action === 'deny' ? { ...d, code: 'BUDGET_EXCEEDED' } : d));
  return x;
});
console.log('events posted', ev.length, '| with BUDGET_EXCEEDED:', ev.filter((e) => e.errorCode === 'BUDGET_EXCEEDED').map((e) => e.type).join(','));
const a = await j(await fetch(`${base}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body: JSON.stringify({ events: ev }) }));
console.log('ingest', a.status, JSON.stringify(a.body));
const run = ev.find((e) => e.type === 'run.start');
const t = await j(await fetch(`${base}/api/projects/p5/runs/${run.runId}/trace`, { headers: H }));
const spans = t.body?.spans ?? t.body?.trace?.spans ?? [];
console.log('trace', t.status, 'spans', spans.length);
for (const s of spans) if (s.errorCode || s.decisions) console.log('  ', s.kind ?? s.name, JSON.stringify({ status: s.status, errorCode: s.errorCode, decisions: s.decisions }));
if (!spans.length) console.log('  trace body keys:', Object.keys(t.body ?? {}).join(','));
