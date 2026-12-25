/** The OTLP decode pool (stage 9.2, owner ruling on the hostile-body probe): decode + map run in a fixed pool of
 *  worker threads with a memory limit, so a body that decodes to too much answers 413 and the process survives, the
 *  request thread stays responsive, and a full queue answers 503 + Retry-After 5. */

import { monitorEventLoopDelay } from 'node:perf_hooks';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { fromJson, toBinary } from '@bufbuild/protobuf';
import { DEFAULT_OTLP } from '../src/config.ts';
import { createDecodePool, decodeLimitMb, QUEUE_MAX } from '../src/otlp/decode-pool.ts';
import { ExportTraceServiceRequestSchema } from '../src/otlp/proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';
import { call, makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const MIB = 1_048_576;
const ns = String(BigInt(Date.now() - 5_000) * 1_000_000n);
function deepValue(depth: number): unknown {
  let v: unknown = { intValue: '1' };
  for (let i = 0; i < depth; i++) v = { arrayValue: { values: [v] } };
  return v;
}
/** a protobuf request of about `bytes`: one resourceSpans entry (a span with 300 attributes nested 31 deep, inside
 *  the 32-level cap) repeated — repeated protobuf fields concatenate, so the copies form one valid request */
function deepProto(bytes: number): Buffer {
  const one = Buffer.from(toBinary(ExportTraceServiceRequestSchema, fromJson(ExportTraceServiceRequestSchema, { resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: [{
    traceId: 'ab'.repeat(16), spanId: '00000000000000a1', name: 'x', startTimeUnixNano: ns, endTimeUnixNano: ns,
    attributes: Array.from({ length: 300 }, (_, i) => ({ key: `d${i}`, value: deepValue(31) })),
  }] }] }] } as never)));
  return Buffer.concat(Array.from({ length: Math.max(1, Math.floor(bytes / one.length)) }, () => one));
}
const legit = JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: [{ traceId: 'cd'.repeat(16), spanId: '00000000000000c1', name: 'ok', startTimeUnixNano: ns, endTimeUnixNano: ns }] }] }] });

describeDb('OTLP decode pool', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false, otlp: { ...DEFAULT_OTLP, maxBytes: 64 * MIB } }, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => { await truncateAll(t.pool); key = (await seedKey(t.pool, 'pa')).key; });
  const post = (body: Buffer | string, type: string) => t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': type, authorization: `Bearer ${key}` }, payload: body });
  const decodeRow = async () => JSON.parse((await call(t.app, 'GET', '/api/system')).body).otlp.decode as { workers: number; limitMb: number; queueFull: number; outOfMemory: number };

  it('the limit: 2 × the legitimate peak, floor 256 MB (256 at the 4 MiB default, 640 at 64 MiB)', () => {
    expect([decodeLimitMb(4 * MIB), decodeLimitMb(16 * MIB), decodeLimitMb(64 * MIB)]).toEqual([256, 293, 640]);
  });

  it('a 64 MB protobuf body of nested arrays (it aborted the process before): 413 with the message, the worker is replaced, the process and the next batch are fine; the event loop stays responsive', async () => {
    const body = deepProto(64 * MIB);
    expect(body.length).toBeGreaterThan(60 * MIB);
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    const r = await post(body, 'application/x-protobuf');
    h.disable();
    expect(r.statusCode).toBe(413);
    expect(r.headers['content-type']).toBe('application/x-protobuf');
    expect(r.rawPayload.toString('latin1')).toContain('the body decodes to more than this Console accepts');
    expect(h.percentile(99) / 1e6).toBeLessThan(100);
    process.stdout.write(`64 MB deep protobuf: event-loop delay p99 ${(h.percentile(99) / 1e6).toFixed(1)} ms, max ${(h.max / 1e6).toFixed(1)} ms\n`);
    expect((await decodeRow()).outOfMemory).toBe(1);
    expect((await post(legit, 'application/json')).statusCode).toBe(200);
    expect((await t.pool.query(`SELECT span_id FROM spans`)).rows).toEqual([{ span_id: '00000000000000c1' }]);
  }, 120_000);

  it('twelve 3 MB deep bodies at once at the default cap: every one answered 413 (over the 256 MB limit), none 5xx; the process survives', async () => {
    const d = await createTestDb();
    const t4 = await makeApp(d, { logins: false }, { ingestBucket: noLimit() });
    try {
      const k = (await seedKey(t4.pool, 'pb')).key;
      const body = deepProto(3 * MIB);
      const h = monitorEventLoopDelay({ resolution: 10 });
      h.enable();
      const rs = await Promise.all(Array.from({ length: 12 }, () => t4.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/x-protobuf', authorization: `Bearer ${k}` }, payload: body })));
      h.disable();
      const codes = rs.map((r) => r.statusCode);
      process.stdout.write(`12 × 3 MB deep protobuf: ${JSON.stringify(codes)}; event-loop delay p99 ${(h.percentile(99) / 1e6).toFixed(1)} ms\n`);
      // each body needs ~350 MB of heap to decode (probe), above the 256 MB limit at the default cap: all refused
      expect(codes).toEqual(Array(12).fill(413));
      expect(h.percentile(99) / 1e6).toBeLessThan(100);
      expect((await t4.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, payload: legit })).statusCode).toBe(200);
    } finally { await t4.close(); await d.drop(); }
  }, 180_000);

  it('a full queue answers 503 + Retry-After 5 (Status 14) and is counted on System', async () => {
    const d = await createTestDb();
    const pool = createDecodePool({ capBytes: 4 * MIB, size: 1, queueMax: 2 });
    const tq = await makeApp(d, { logins: false }, { ingestBucket: noLimit(), otlpDecode: pool });
    try {
      const k = (await seedKey(tq.pool, 'pq')).key;
      const body = deepProto(2 * MIB); // slow enough to hold the one worker while the queue fills
      const rs = await Promise.all(Array.from({ length: 6 }, () => tq.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/x-protobuf', authorization: `Bearer ${k}` }, payload: body })));
      const busy = rs.filter((r) => r.statusCode === 503);
      expect(busy.length).toBe(3); // 1 decoding + 2 queued; the rest refused
      for (const r of busy) expect(r.headers['retry-after']).toBe('5');
      expect(JSON.parse((await call(tq.app, 'GET', '/api/system')).body).otlp.decode).toMatchObject({ workers: 1, queueFull: 3 });
      expect(QUEUE_MAX).toBe(16);
    } finally { await tq.close(); await d.drop(); }
  }, 120_000);
});
