// rv-j1: JSON-path memory and nesting on a body inside the planned 4 MiB decompressed cap (OQ1 b).
// (1) heap growth of JSON.parse for a 4 MiB OTLP/JSON body made of many tiny attributes;
// (2) a 4 MiB deeply nested AnyValue (kvlistValue/arrayValue) parsed, then flattened with JSON.stringify (D8 "flattened to
//     JSON text before redaction") and walked recursively (a naive mapper).  Usage: node rv-j1-json-bomb.mjs
const MiB = 1024 * 1024;
function mem() { globalThis.gc?.(); return process.memoryUsage().heapUsed; }
// (1) many tiny attributes
const attr = '{"key":"k","value":{"intValue":"1"}},';
const n = Math.floor((4 * MiB - 200) / attr.length);
const body1 = `{"resourceSpans":[{"resource":{},"scopeSpans":[{"scope":{},"spans":[{"traceId":"0af7651916cd43dd8448eb211c80319c","spanId":"b7ad6b7169203331","name":"x","startTimeUnixNano":"1","endTimeUnixNano":"2","attributes":[${attr.repeat(n).slice(0, -1)}]}]}]}]}`;
let before = mem(); let t = performance.now(); let o = JSON.parse(body1); let dt = performance.now() - t;
console.log(`tiny attrs: body ${(body1.length / MiB).toFixed(2)} MiB, ${n} attributes, parse ${dt.toFixed(0)} ms, heap +${((mem() - before) / MiB).toFixed(0)} MiB`);
o = null;
// (2) deep nesting inside one attribute value
const depth = Math.floor((4 * MiB - 300) / ('{"arrayValue":{"values":['.length + ']}}'.length));
const v = '{"arrayValue":{"values":['.repeat(depth) + ']}}'.repeat(depth);
const body2 = `{"resourceSpans":[{"scopeSpans":[{"spans":[{"attributes":[{"key":"gen_ai.input.messages","value":${v}}]}]}]}]}`;
console.log(`deep: body ${(body2.length / MiB).toFixed(2)} MiB, depth ${depth}`);
try { t = performance.now(); o = JSON.parse(body2); console.log(`  JSON.parse ok ${(performance.now() - t).toFixed(0)} ms`); } catch (e) { console.log(`  JSON.parse threw ${e.name}: ${e.message.slice(0, 80)}`); }
if (o) {
  const val = o.resourceSpans[0].scopeSpans[0].spans[0].attributes[0].value;
  try { JSON.stringify(val); console.log('  JSON.stringify ok'); } catch (e) { console.log(`  JSON.stringify threw ${e.name}: ${e.message.slice(0, 80)}`); }
  const walk = (x) => (x.arrayValue ? x.arrayValue.values.reduce((a, y) => a + walk(y), 1) : 1);
  try { walk(val); console.log('  recursive walk ok'); } catch (e) { console.log(`  recursive walk threw ${e.name}: ${e.message.slice(0, 80)}`); }
}
console.log(`node ${process.version}`);
