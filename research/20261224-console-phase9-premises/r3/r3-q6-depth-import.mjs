// r3-q6: (a) V4 — a 4 MiB JSON body nesting one AnyValue ~150,000 levels deep: JSON.parse, then an ITERATIVE walk that
// measures AnyValue depth and drops attributes deeper than 32 (no recursion, so no RangeError), vs a recursive walk.
// (b) V13 — the import parser rules: a LiteLLM-shaped file with "__proto__"/"constructor" keys, a negative, NaN-like and
// huge price, and an over-long name, parsed into a plain object vs a Map; (c) Fastify route-level bodyLimit (8 MiB)
// overriding an app-wide 1 MiB limit (the released app sets bodyLimit globally, app.ts:122,166).
// Usage: STEWARD_REPO=<checkout> node r3-q6-depth-import.mjs
import { createRequire } from 'node:module';
const require = createRequire(`${process.env.STEWARD_REPO}/console/server/package.json`);
// (a)
const depth = 149_000;
let s = '{"stringValue":"x"}';
const open = '{"arrayValue":{"values":['; const close = ']}}';
s = open.repeat(depth) + s + close.repeat(depth);
const body = `{"resourceSpans":[{"scopeSpans":[{"spans":[{"traceId":"0af7651916cd43dd8448eb211c80319c","spanId":"b7ad6b7169203331","name":"x","startTimeUnixNano":"1","endTimeUnixNano":"2","attributes":[{"key":"deep","value":${s}},{"key":"ok","value":{"intValue":"3"}}]}]}]}]}`;
console.log(`(a) body ${(body.length / 1048576).toFixed(2)} MiB, AnyValue depth ${depth + 1}`);
let t = performance.now(); const doc = JSON.parse(body); console.log(`    JSON.parse ok in ${(performance.now() - t).toFixed(0)} ms`);
const MAX = 32;
function anyDepthIterative(v) { // returns depth, or Infinity once > MAX (stops early)
  const stack = [[v, 1]]; let max = 0;
  while (stack.length) {
    const [x, d] = stack.pop(); if (d > max) max = d; if (max > MAX) return Infinity;
    const kids = x?.arrayValue?.values ?? (x?.kvlistValue?.values ?? []).map((kv) => kv.value);
    for (const k of kids) stack.push([k, d + 1]);
  }
  return max;
}
t = performance.now();
const attrs = doc.resourceSpans[0].scopeSpans[0].spans[0].attributes;
const kept = attrs.filter((a) => anyDepthIterative(a.value) <= MAX).map((a) => a.key);
console.log(`    iterative walk (cap ${MAX}): kept [${kept}], dropped ${attrs.length - kept.length}, ${(performance.now() - t).toFixed(1)} ms`);
const rec = (v) => 1 + Math.max(0, ...(v?.arrayValue?.values ?? []).map(rec));
try { rec(attrs[0].value); console.log('    recursive walk: ok'); } catch (e) { console.log(`    recursive walk: ${e.constructor.name}: ${e.message}`); }
try { JSON.stringify(attrs[0].value); console.log('    JSON.stringify: ok'); } catch (e) { console.log(`    JSON.stringify: ${e.constructor.name}: ${e.message}`); }
// (b)
const file = '{"gpt-x":{"input_cost_per_token":2.5e-6,"output_cost_per_token":1e-5},"__proto__":{"input_cost_per_token":1,"output_cost_per_token":1,"polluted":true},"constructor":{"input_cost_per_token":1,"output_cost_per_token":1},"neg":{"input_cost_per_token":-1,"output_cost_per_token":1},"huge":{"input_cost_per_token":1e400,"output_cost_per_token":1},"' + 'm'.repeat(201) + '":{"input_cost_per_token":1,"output_cost_per_token":1}}';
const raw = JSON.parse(file);
console.log(`(b) JSON.parse own keys: ${Object.keys(raw).map((k) => k.length > 20 ? k.slice(0, 8) + '…(' + k.length + ')' : k).join(', ')}`);
const plain = {}; for (const [k, v] of Object.entries(raw)) plain[k] = v;
console.log(`    copied into {}: own keys ${Object.keys(plain).length}, prototype polluted: ${Object.getPrototypeOf(plain)?.polluted === true}, plain.polluted = ${plain.polluted}`);
const ok = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const table = new Map(); let skipped = 0;
for (const [k, v] of Object.entries(raw)) {
  if (k.length > 200 || /[\u0000-\u001f]/.test(k) || !ok(v?.input_cost_per_token) || !ok(v?.output_cost_per_token)) { skipped++; continue; }
  table.set(k, v);
}
console.log(`    rules (Map, name ≤ 200, finite ≥ 0): kept [${[...table.keys()].join(', ')}], skipped ${skipped}; Object.prototype.polluted = ${({}).polluted}`);
// (c)
const Fastify = require('fastify');
const app = Fastify({ bodyLimit: 1024 * 1024 });
app.post('/global', async (req) => ({ n: JSON.stringify(req.body).length }));
app.post('/import', { bodyLimit: 8 * 1024 * 1024 }, async (req) => ({ n: JSON.stringify(req.body).length }));
const big = JSON.stringify({ x: 'y'.repeat(2 * 1024 * 1024) });
for (const url of ['/global', '/import']) {
  const r = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: big });
  console.log(`(c) 2 MiB body to ${url}: ${r.statusCode}`);
}
const nine = JSON.stringify({ x: 'y'.repeat(9 * 1024 * 1024) });
console.log(`(c) 9 MiB body to /import: ${(await app.inject({ method: 'POST', url: '/import', headers: { 'content-type': 'application/json' }, payload: nine })).statusCode}`);
console.log('node', process.version, 'fastify', require('fastify/package.json').version);
