/** Probe (stage 9.2, owner review item 2), second half: decode ONE body from a file in a fresh process with the
 *  default heap, so the measurement is not mixed with building the body. Bodies are written by
 *  `bench/otlp-decode-block.ts --write <dir>` (run that with a larger heap).
 *
 *    node --import tsx bench/otlp-decode-file.ts <file> json|protobuf */

import { readFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { decodeJson, decodeProto } from '../src/otlp/decode-json.ts';
import { mapBatch } from '../src/otlp/map.ts';

const [file, enc] = [process.argv[2]!, process.argv[3]!];
const buf = readFileSync(file);
const h = monitorEventLoopDelay({ resolution: 10 });
h.enable();
await new Promise((r) => setTimeout(r, 30));
const t0 = performance.now();
let ok = true;
let err = '';
try {
  const d = enc === 'protobuf' ? decodeProto(buf) : decodeJson(buf);
  const t1 = performance.now();
  mapBatch('p', d, new Date());
  const t2 = performance.now();
  await new Promise((r) => setTimeout(r, 30));
  h.disable();
  process.stdout.write(`${JSON.stringify({ file: file.split('/').at(-1), enc, bodyBytes: buf.length, decodeMs: Math.round(t1 - t0), mapMs: Math.round(t2 - t1), loopDelayMaxMs: Math.round(h.max / 1e6), heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1048576), rssMb: Math.round(process.memoryUsage().rss / 1048576), heapLimitMb: Math.round((await import('node:v8')).getHeapStatistics().heap_size_limit / 1048576) })}\n`);
} catch (e) { ok = false; err = (e as Error).name + ': ' + (e as Error).message.slice(0, 120); }
if (!ok) process.stdout.write(`${JSON.stringify({ file: file.split('/').at(-1), enc, bodyBytes: buf.length, error: err, ms: Math.round(performance.now() - t0) })}\n`);
