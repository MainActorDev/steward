/** OTLP wire bodies (phase-9 plan §6.3, D5; stage 9.2): `google.rpc.Status` in JSON and protobuf (decoded back
 *  with a hand reader to prove the field numbers), the §6.3 HTTP → gRPC code table, the request encoding from
 *  `Content-Type` (parameters ignored, anything else JSON), and the success / partial-success bodies. */

import { BinaryReader } from '@bufbuild/protobuf/wire';
import { fromBinary } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { ExportTraceServiceResponseSchema } from '../src/otlp/proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';
import { contentTypeOf, encodingOf, GRPC, grpcCodeFor, statusBody, successBody } from '../src/otlp/status.ts';

function readStatus(b: Buffer): { code: number; message: string } {
  const r = new BinaryReader(b);
  const out = { code: 0, message: '' };
  while (r.pos < r.len) {
    const [field, wire] = r.tag();
    if (field === 1 && wire === 0) out.code = r.int32();
    else if (field === 2 && wire === 2) out.message = r.string();
    else throw new Error(`unexpected field ${field}`);
  }
  return out;
}

describe('OTLP status bodies', () => {
  it('§6.3: the HTTP → gRPC code table', () => {
    expect([400, 401, 403, 404, 413, 415, 429, 500, 503].map(grpcCodeFor)).toEqual([3, 16, 7, 5, 3, 3, 8, 13, 14]);
    expect(GRPC).toMatchObject({ INVALID_ARGUMENT: 3, UNAUTHENTICATED: 16, PERMISSION_DENIED: 7, RESOURCE_EXHAUSTED: 8, UNAVAILABLE: 14 });
  });

  it('the encoding follows Content-Type, parameters ignored; anything else answers in JSON', () => {
    expect(encodingOf('application/x-protobuf')).toBe('protobuf');
    expect(encodingOf('Application/X-Protobuf; charset=binary')).toBe('protobuf');
    expect(encodingOf('application/json; charset=utf-8')).toBe('json');
    expect(encodingOf('text/plain')).toBe('json');
    expect(encodingOf(undefined)).toBe('json');
    expect(contentTypeOf('protobuf')).toBe('application/x-protobuf');
    expect(contentTypeOf('json')).toBe('application/json');
  });

  it('Status in JSON and protobuf carry the same code and message', () => {
    expect(JSON.parse(statusBody(16, 'the project key is missing', 'json').toString())).toEqual({ code: 16, message: 'the project key is missing' });
    expect(readStatus(statusBody(16, 'the project key is missing', 'protobuf'))).toEqual({ code: 16, message: 'the project key is missing' });
    expect(readStatus(statusBody(3, 'body too large: über 4 MiB', 'protobuf')).message).toBe('body too large: über 4 MiB');
  });

  it('success is {} / empty bytes; partial success carries rejectedSpans and errorMessage in both encodings', () => {
    expect(successBody('json').toString()).toBe('{}');
    expect(successBody('protobuf').length).toBe(0);
    const p = { rejectedSpans: 3, errorMessage: '3 spans rejected: invalid ids (3)' };
    expect(JSON.parse(successBody('json', p).toString())).toEqual({ partialSuccess: { ...p, rejectedSpans: '3' } }); // int64 → decimal string (proto3 JSON)
    const back = fromBinary(ExportTraceServiceResponseSchema, successBody('protobuf', p));
    expect(back.partialSuccess?.rejectedSpans).toBe(3n);
    expect(back.partialSuccess?.errorMessage).toBe(p.errorMessage);
  });
});
