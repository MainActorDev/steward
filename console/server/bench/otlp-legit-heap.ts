/** Probe (stage 9.2, owner ruling on the decode pool): the heap a LEGITIMATE batch needs to decode and map, to size
 *  the decode workers' memory limit. Bodies: the A12 recording (`contracts/otlp/v1/traces.json`, the official
 *  OpenTelemetry JS exporter's output) with its spans copied under new ids until the body reaches 4 MiB and 64 MiB,
 *  in JSON, and in protobuf filling the same size. Each body is decoded and mapped in a fresh process (default heap)
 *  with `--expose-gc`; reported: heap used before, after decode + map with both results alive and garbage
 *  included (the peak a limit must allow), and after a GC with both alive (the live size).
 *
 *    node --max-old-space-size=8000 --import tsx bench/otlp-legit-heap.ts --write <dir>
 *    node --expose-gc --import tsx bench/otlp-legit-heap.ts <file> json|protobuf */

import { readFileSync, writeFileSync } from 'node:fs';
import { fromJson, toBinary } from '@bufbuild/protobuf';
import { decodeJson, decodeProto } from '../src/otlp/decode-json.ts';
import { mapBatch } from '../src/otlp/map.ts';
import { ExportTraceServiceRequestSchema } from '../src/otlp/proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';

type J = Record<string, unknown>;
if (process.argv[2] === '--write') {
  const dir = process.argv[3]!;
  const rec = JSON.parse(readFileSync(new URL('../../../contracts/otlp/v1/traces.json', import.meta.url), 'utf8')) as J;
  const rs = rec['resourceSpans'] as J[];
  const template = (rs[0]!['scopeSpans'] as J[]).flatMap((s) => s['spans'] as J[]);
  const build = (bytes: number): string => {
    const per = JSON.stringify(template).length / template.length + 1;
    const n = Math.floor(bytes / per);
    const spans = Array.from({ length: n }, (_, i) => {
      const t = template[i % template.length]!;
      const trace = Math.floor(i / template.length) + 1;
      const id = (k: unknown) => (typeof k === 'string' && k.length === 16 ? `${trace.toString(16).padStart(10, '0')}${k.slice(10)}` : k);
      return { ...t, traceId: trace.toString(16).padStart(32, '0'), spanId: id(t['spanId']), ...(t['parentSpanId'] ? { parentSpanId: id(t['parentSpanId']) } : {}) };
    });
    return JSON.stringify({ resourceSpans: [{ ...rs[0], scopeSpans: [{ ...(rs[0]!['scopeSpans'] as J[])[0], spans }] }] });
  };
  const toPb = (j: string) => Buffer.from(toBinary(ExportTraceServiceRequestSchema, fromJson(ExportTraceServiceRequestSchema, JSON.parse(j))));
  for (const mib of [4, 64]) {
    const cap = mib * 1024 * 1024;
    const json = build(cap * 0.97);
    const ratio = json.length / toPb(json).length;
    const pb = toPb(build(cap * 0.97 * ratio));
    writeFileSync(`${dir}/legit-${mib}.json`, json);
    writeFileSync(`${dir}/legit-${mib}.pb`, pb);
    process.stdout.write(`${JSON.stringify({ mib, jsonBytes: json.length, protobufBytes: pb.length })}\n`);
  }
} else {
  const [file, enc] = [process.argv[2]!, process.argv[3]!];
  const buf = readFileSync(file);
  const mb = () => Math.round(process.memoryUsage().heapUsed / 1048576);
  global.gc!();
  const before = mb();
  const t0 = performance.now();
  const d = enc === 'protobuf' ? decodeProto(buf) : decodeJson(buf);
  const m = mapBatch('p', d, new Date());
  const ms = Math.round(performance.now() - t0);
  const peak = mb();
  global.gc!();
  const live = mb();
  process.stdout.write(`${JSON.stringify({ file: file.split('/').at(-1), bodyBytes: buf.length, spans: d.spanCount, mapped: m.spans.length, ms, heapBeforeMb: before, heapAfterNoGcMb: peak, heapLiveMb: live })}\n`);
}
