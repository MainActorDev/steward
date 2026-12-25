/** `POST /otlp/v1/traces` through the real app (phase-9 plan §6.3, D1, D4, D5, D12, D15; §3 item 3; stage 9.2):
 *  every row of the §6.3 table in both encodings, gzip (plain and bomb), the decompressed cap, `STEWARD_CONSOLE_OTLP=off`,
 *  metrics/logs 404, and an OTLP run never in "running now" (even with `steward.status = open`). */

import { gzipSync } from 'node:zlib';
import { BinaryReader } from '@bufbuild/protobuf/wire';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import { DEFAULT_OTLP } from '../src/config.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { ExportTraceServiceRequestSchema, ExportTraceServiceResponseSchema } from '../src/otlp/proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';
import { call, makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const MIB = 1024 * 1024;
const T = 'ab'.repeat(16);
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);

function jsonBody(spans: { id: string; parent?: string; attrs?: Record<string, string | number | boolean> }[], scope = 'app'): Buffer {
  return Buffer.from(JSON.stringify({ resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'svc' } }] }, scopeSpans: [{ scope: { name: scope }, spans: spans.map((s) => ({
    traceId: T, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: 'op', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
    attributes: Object.entries(s.attrs ?? {}).map(([key, v]) => ({ key, value: typeof v === 'number' ? { intValue: v } : typeof v === 'boolean' ? { boolValue: v } : { stringValue: v } })),
  })) }] }] }));
}

function protoBody(ids: string[]): Buffer {
  return Buffer.from(toBinary(ExportTraceServiceRequestSchema, create(ExportTraceServiceRequestSchema, { resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: ids.map((id) => ({
    traceId: Buffer.from(T, 'hex'), spanId: Buffer.from(id, 'hex'), name: 'op', startTimeUnixNano: BigInt(ns(2_000)), endTimeUnixNano: BigInt(ns(1_000)),
  })) }] }] })));
}

function readStatus(r: LightMyRequestResponse): { code: number; message: string } {
  if (r.headers['content-type']?.toString().startsWith('application/json')) return JSON.parse(r.body) as { code: number; message: string };
  const rd = new BinaryReader(r.rawPayload);
  const out = { code: 0, message: '' };
  while (rd.pos < rd.len) { const [f] = rd.tag(); if (f === 1) out.code = rd.int32(); else out.message = rd.string(); }
  return out;
}

const post = (t: TestApp, body: Buffer, o: { key?: string | null; type?: string; encoding?: string; url?: string } = {}) => t.app.inject({
  method: 'POST', url: o.url ?? '/otlp/v1/traces', payload: body,
  headers: { 'content-type': o.type ?? 'application/json', ...(o.key ? { authorization: `Bearer ${o.key}` } : {}), ...(o.encoding ? { 'content-encoding': o.encoding } : {}) },
});

describeDb('POST /otlp/v1/traces', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  let evalsKey: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false, otlp: { ...DEFAULT_OTLP, maxBytes: MIB } }, { ingestBucket: noLimit() });
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => {
    await truncateAll(t.pool);
    key = (await seedKey(t.pool, 'pa')).key;
    evalsKey = (await seedKey(t.pool, 'pa', { scope: 'evals' })).key;
  });
  const count = async (sql: string): Promise<number> => Number((await t.pool.query(sql)).rows[0].n);

  it('200: JSON → {} in JSON; protobuf → empty bytes in protobuf; gzip of each stored the same way', async () => {
    const j = await post(t, jsonBody([{ id: '00000000000000a1' }]), { key });
    expect([j.statusCode, j.headers['content-type'], j.body]).toEqual([200, 'application/json', '{}']);
    const p = await post(t, protoBody(['00000000000000a2']), { key, type: 'application/x-protobuf' });
    expect([p.statusCode, p.headers['content-type'], p.rawPayload.length]).toEqual([200, 'application/x-protobuf', 0]);
    expect((await post(t, gzipSync(jsonBody([{ id: '00000000000000a3' }])), { key, encoding: 'gzip' })).statusCode).toBe(200);
    expect((await post(t, gzipSync(protoBody(['00000000000000a4'])), { key, type: 'application/x-protobuf; charset=binary', encoding: 'gzip' })).statusCode).toBe(200);
    expect(await count(`SELECT count(*) AS n FROM spans WHERE project_id = 'pa' AND attrs->>'source' = 'otlp'`)).toBe(4);
  });

  it('200 + partialSuccess for rejected spans, in both encodings; the message holds classes and counts only', async () => {
    const j = await post(t, jsonBody([{ id: 'zz' }, { id: '00000000000000a1' }]), { key });
    expect(JSON.parse(j.body)).toEqual({ partialSuccess: { rejectedSpans: '1', errorMessage: '1 spans rejected: invalid ids (1)' } });
    const bad = Buffer.from(JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: T, spanId: '01', name: 'x' }] }] }] }));
    const p = await post(t, Buffer.from(toBinary(ExportTraceServiceRequestSchema, create(ExportTraceServiceRequestSchema, { resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: Buffer.from(T, 'hex'), spanId: Buffer.from('01', 'hex') }] }] }] }))), { key, type: 'application/x-protobuf' });
    const back = fromBinary(ExportTraceServiceResponseSchema, p.rawPayload);
    expect([p.statusCode, back.partialSuccess?.rejectedSpans, back.partialSuccess?.errorMessage]).toEqual([200, 1n, '1 spans rejected: invalid ids (1)']);
    expect((await post(t, bad, { key })).statusCode).toBe(200);
  });

  it('401 no/bad key (Status 16 + WWW-Authenticate), 403 evals key (Status 7), in the request encoding', async () => {
    const a = await post(t, jsonBody([]), {});
    expect([a.statusCode, readStatus(a).code, a.headers['www-authenticate']]).toEqual([401, 16, 'Bearer']);
    const b = await post(t, protoBody([]), { key: 'stw_nope', type: 'application/x-protobuf' });
    expect([b.statusCode, b.headers['content-type'], readStatus(b).code]).toEqual([401, 'application/x-protobuf', 16]);
    const c = await post(t, jsonBody([]), { key: evalsKey });
    expect([c.statusCode, readStatus(c).code]).toEqual([403, 7]);
  });

  it('415 for another media type or encoding (JSON Status 3); nothing stored', async () => {
    for (const [type, encoding] of [['text/plain', undefined], ['application/json', 'br'], ['application/x-protobuf', 'deflate']] as const) {
      const r = await post(t, jsonBody([{ id: '00000000000000a1' }]), { key, type, ...(encoding ? { encoding } : {}) });
      expect([r.statusCode, r.headers['content-type'], readStatus(r).code]).toEqual([415, 'application/json', 3]);
    }
    expect(await count(`SELECT count(*) AS n FROM spans`)).toBe(0);
  });

  it('413 over the cap before decompression and after it (a gzip bomb, inflating at most the cap); exactly the cap passes the size check', async () => {
    const big = Buffer.alloc(MIB + 1, 0x20);
    const r = await post(t, big, { key });
    expect([r.statusCode, readStatus(r).code]).toEqual([413, 3]);
    const bomb = gzipSync(Buffer.alloc(200 * MIB, 0x20));
    expect(bomb.length).toBeLessThan(MIB);
    const t0 = performance.now();
    const b = await post(t, bomb, { key, type: 'application/x-protobuf', encoding: 'gzip' });
    expect([b.statusCode, b.headers['content-type'], readStatus(b).code]).toEqual([413, 'application/x-protobuf', 3]);
    expect(performance.now() - t0).toBeLessThan(2_000);
    const exact = Buffer.concat([jsonBody([{ id: '00000000000000a1' }])]);
    const padded = Buffer.concat([exact.subarray(0, exact.length - 1), Buffer.alloc(MIB - exact.length, 0x20), exact.subarray(exact.length - 1)]);
    expect(padded.length).toBe(MIB);
    expect((await post(t, gzipSync(padded), { key, encoding: 'gzip' })).statusCode).toBe(200);
  });

  it('400 for undecodable bodies (Status 3), never 500', async () => {
    for (const [body, type, encoding] of [
      [Buffer.from('{'), 'application/json', undefined], [Buffer.from('[1]'), 'application/json', undefined],
      [Buffer.from([0x0a, 0xff, 0xff, 0xff, 0x0f]), 'application/x-protobuf', undefined], [Buffer.from('not gzip'), 'application/json', 'gzip'],
    ] as const) {
      const r = await post(t, body, { key, type, ...(encoding ? { encoding } : {}) });
      expect([r.statusCode, readStatus(r).code]).toEqual([400, 3]);
    }
  });

  it('429 + Retry-After (Status 8) from the per-key bucket shared with /v1', async () => {
    const tight = await makeApp(db, { logins: false }, { ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1 }) });
    try {
      expect((await post(tight, jsonBody([]), { key })).statusCode).toBe(200);
      const r = await post(tight, jsonBody([]), { key });
      expect([r.statusCode, readStatus(r).code, typeof r.headers['retry-after']]).toEqual([429, 8, 'string']);
    } finally { await tight.close(); }
  });

  it('U+0000 / lone surrogates (the released D17 poison rule): in a matched value the span alone is refused; in free text it is stored as U+FFFD', async () => {
    const r = await post(t, jsonBody([
      { id: '00000000000000a1', attrs: { 'server.address': 'db\u0000one', 'http.request.method': 'GET\ud800' } },
      { id: '00000000000000a2', parent: '00000000000000a1', attrs: { 'session.id': 's\u0000x' } },
      { id: '00000000000000a3', parent: '00000000000000a1', attrs: { 'gen_ai.operation.name': 'chat', 'gen_ai.response.model': 'm\u0000', 'gen_ai.usage.input_tokens': 1 } },
    ]), { key });
    expect([r.statusCode, JSON.parse(r.body).partialSuccess?.rejectedSpans]).toEqual([200, '2']);
    expect(JSON.parse(r.body).partialSuccess.errorMessage).toBe('2 spans rejected: invalid text (2)');
    expect((await t.pool.query(`SELECT attrs->>'server.address' AS a, attrs->>'http.request.method' AS m FROM spans`)).rows).toEqual([{ a: 'db\uFFFDone', m: 'GET\uFFFD' }]);
    // counted per project and day (System's OTLP row, the project read)
    expect(await count(`SELECT sanitized AS n FROM otlp_daily`)).toBe(2);
  });

  it('503 + Retry-After: 5 (Status 14) when the write cannot reach the database, in both encodings; nothing stored', async () => {
    // the write transaction's checkout fails (promise style, as `tx` uses it); pool.query (callback style inside pg)
    // keeps working, so the key check passes and the write path is what fails
    const real = t.pool.connect.bind(t.pool) as (cb?: unknown) => unknown;
    (t.pool as unknown as { connect: (cb?: unknown) => unknown }).connect = (cb?: unknown) => (typeof cb === 'function'
      ? real(cb)
      : Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })));
    try {
      const j = await post(t, jsonBody([{ id: '00000000000000a1' }]), { key });
      expect([j.statusCode, j.headers['retry-after'], readStatus(j).code, j.headers['content-type']]).toEqual([503, '5', 14, 'application/json']);
      const p = await post(t, protoBody(['00000000000000a2']), { key, type: 'application/x-protobuf' });
      expect([p.statusCode, p.headers['retry-after'], readStatus(p).code, p.headers['content-type']]).toEqual([503, '5', 14, 'application/x-protobuf']);
      expect(readStatus(j).message).not.toMatch(/ECONNREFUSED/);
    } finally { (t.pool as unknown as { connect: typeof real }).connect = real; }
    expect(await count(`SELECT count(*) AS n FROM spans`)).toBe(0);
  });

  it('D15: /otlp/v1/metrics and /otlp/v1/logs → 404 Status (with or without a key); STEWARD_CONSOLE_OTLP=off → 404 for traces', async () => {
    for (const url of ['/otlp/v1/metrics', '/otlp/v1/logs', '/otlp/x']) {
      const r = await post(t, jsonBody([]), { key, url });
      expect([r.statusCode, readStatus(r).code]).toEqual([404, 5]);
    }
    const off = await makeApp(db, { logins: false, otlp: { ...DEFAULT_OTLP, enabled: false } }, { ingestBucket: noLimit() });
    try {
      const r = await post(off, jsonBody([{ id: '00000000000000a1' }]), { key });
      expect([r.statusCode, readStatus(r).code]).toEqual([404, 5]);
    } finally { await off.close(); }
  });

  it('an OTLP run is never "running now", even with steward.status = open; it is listed with its status', async () => {
    await post(t, jsonBody([{ id: '00000000000000a1', attrs: { 'gen_ai.operation.name': 'invoke_agent', 'steward.status': 'open' } }], 'steward'), { key });
    await post(t, jsonBody([{ id: '00000000000000b1' }]), { key });
    const r = await call(t.app, 'GET', '/api/projects/pa/runs');
    expect(r.statusCode).toBe(200);
    const page = JSON.parse(r.body) as { runs: { id?: string; runId?: string; status: string }[]; running: unknown[] | null; runningTotal: number | null };
    expect(page.running ?? []).toEqual([]);
    expect(page.runningTotal ?? 0).toBe(0);
    expect(page.runs.map((x) => x.status).sort()).toEqual(['ok', 'ok']);
  });
});
