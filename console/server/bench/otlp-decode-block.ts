/** Probe (stage 9.2, owner review item 2): how long hostile OTLP bodies block the main thread. `decodeJson` /
 *  `decodeProto` and `mapBatch` are synchronous and run on the request's thread, so their time is the event-loop
 *  block (gzip inflate is asynchronous and not counted; the body is read before). Shapes, each at 4 MiB (the default
 *  cap) and 64 MiB (the highest an operator can set):
 *   - attrs: 10,000 spans (the per-request span limit) sharing as many tiny attributes `{"key":"a…","value":{"intValue":"1"}}`
 *     as fit;
 *   - deep: 10,000 spans sharing attributes that are arrays nested 31 deep (just inside the 32-level cap).
 *  JSON, and protobuf with the content scaled until the protobuf body fills the same cap. Each case 3 times; the block = decode + map, max of 3.
 *  Also an event-loop delay histogram around the run, as for the price import.
 *
 *    node --import tsx bench/otlp-decode-block.ts [--mib 4,64] [--shapes attrs,deep] [--write <dir>] */

import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { fromJson, toBinary } from '@bufbuild/protobuf';
import { decodeJson, decodeProto } from '../src/otlp/decode-json.ts';
import { mapBatch } from '../src/otlp/map.ts';
import { ExportTraceServiceRequestSchema } from '../src/otlp/proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';

const { values } = parseArgs({ options: { mib: { type: 'string', default: '4,64' }, write: { type: 'string' }, shapes: { type: 'string', default: 'attrs,deep' } } });
const SIZES = values.mib.split(',').map(Number);
const SPANS = 10_000;
const ns = String(BigInt(Date.now()) * 1_000_000n);

function deepValue(depth: number): unknown {
  let v: unknown = { intValue: '1' };
  for (let i = 0; i < depth; i++) v = { arrayValue: { values: [v] } };
  return v;
}

/** a JSON body of about `bytes`, its attributes spread over SPANS spans */
function body(shape: 'attrs' | 'deep', bytes: number): { json: string; attrs: number } {
  const one = shape === 'attrs' ? (i: number) => ({ key: `a${i % 100}`, value: { intValue: '1' } }) : (i: number) => ({ key: `d${i % 100}`, value: deepValue(31) });
  const per = JSON.stringify(one(0)).length + 1;
  const spanOverhead = 160;
  const attrs = Math.max(0, Math.floor((bytes - SPANS * spanOverhead) / per));
  const spans = Array.from({ length: SPANS }, (_, s) => {
    const n = Math.floor(attrs / SPANS) + (s < attrs % SPANS ? 1 : 0);
    return { traceId: (s + 1).toString(16).padStart(32, '0'), spanId: (s + 1).toString(16).padStart(16, '0'), name: 'x', startTimeUnixNano: ns, endTimeUnixNano: ns,
      attributes: Array.from({ length: n }, (_, i) => one(i)) };
  });
  return { json: JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans }] }] }), attrs };
}

const h = monitorEventLoopDelay({ resolution: 10 });
const out: Record<string, unknown>[] = [];
for (const mib of SIZES) {
  for (const shape of values.shapes.split(',') as ('attrs' | 'deep')[]) {
    const cap = mib * 1024 * 1024;
    const { json, attrs: jsonAttrs } = body(shape, cap);
    const jbuf = Buffer.from(json);
    // protobuf is ~3–6× denser than the same content in JSON: scale the content until the protobuf body fills the cap
    const toPb = (j: string) => Buffer.from(toBinary(ExportTraceServiceRequestSchema, fromJson(ExportTraceServiceRequestSchema, JSON.parse(j))));
    const ratio = jbuf.length / toPb(json).length;
    const pb = body(shape, Math.floor(cap * ratio * 0.98));
    const pbuf = toPb(pb.json);
    if (values.write) {
      // write the bodies for bench/otlp-decode-file.ts (a fresh process per decode, default heap)
      writeFileSync(`${values.write}/${shape}-${mib}.json`, jbuf);
      writeFileSync(`${values.write}/${shape}-${mib}.pb`, pbuf);
      process.stderr.write(`${JSON.stringify({ mib, shape, jsonBytes: jbuf.length, jsonAttrs, protobufBytes: pbuf.length, protobufAttrs: pb.attrs })}\n`);
      continue;
    }
    for (const [enc, buf, dec, attrs] of [['json', jbuf, decodeJson, jsonAttrs], ['protobuf', pbuf, decodeProto, pb.attrs]] as const) {
      const runs: { decodeMs: number; mapMs: number }[] = [];
      let heapMb = 0;
      for (let r = 0; r < 3; r++) {
        global.gc?.();
        const t0 = performance.now();
        const d = dec(buf);
        const t1 = performance.now();
        mapBatch('p', d, new Date());
        const t2 = performance.now();
        heapMb = Math.max(heapMb, Math.round(process.memoryUsage().heapUsed / 1048576));
        runs.push({ decodeMs: Math.round(t1 - t0), mapMs: Math.round(t2 - t1) });
        await new Promise((res) => setTimeout(res, 50));
      }
      h.enable();
      h.reset();
      await new Promise((res) => setTimeout(res, 20));
      const d = dec(buf); mapBatch('p', d, new Date());
      await new Promise((res) => setTimeout(res, 20));
      h.disable();
      const block = Math.max(...runs.map((x) => x.decodeMs + x.mapMs));
      const row = { mib, shape, enc, bodyBytes: buf.length, attributes: attrs, runs, blockMaxMs: block, loopDelayMaxMs: Math.round(h.max / 1e6), heapUsedMb: heapMb };
      out.push(row);
      process.stderr.write(`${JSON.stringify(row)}\n`);
    }
  }
}
process.stdout.write(`${JSON.stringify({ node: process.version, cases: out })}\n`);
