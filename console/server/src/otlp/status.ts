/** Wire bodies of `POST /otlp/v1/traces` (phase-9 plan §6.3, D5; stage 9.2). Failures are `google.rpc.Status`
 *  (`{ code, message }`, gRPC code numbers) in the request's encoding (OTLP spec "Failures"); success is an
 *  `ExportTraceServiceResponse`, empty or with `partialSuccess`. A `415` answers in JSON (the request's encoding is
 *  the thing that was refused). `google.rpc.Status` is two scalar fields, written with the runtime's `BinaryWriter`
 *  instead of a fifth generated file (`details` is never sent).
 *
 *  `message` and `errorMessage` carry reason classes and counts only, never a value, a key id or an attribute name:
 *  the exporter prints them into the APP's log (rv-o1, r3-q4 b). */

import { BinaryWriter } from '@bufbuild/protobuf/wire';
import { encodeTraceResponse } from './decode-proto.ts';

export type OtlpEncoding = 'json' | 'protobuf';

/** gRPC status codes used by §6.3 */
export const GRPC = { INVALID_ARGUMENT: 3, NOT_FOUND: 5, PERMISSION_DENIED: 7, RESOURCE_EXHAUSTED: 8, INTERNAL: 13, UNAVAILABLE: 14, UNAUTHENTICATED: 16 } as const;

export const OTLP_JSON = 'application/json';
export const OTLP_PROTOBUF = 'application/x-protobuf';

/** the request's encoding from its `Content-Type` (parameters ignored); anything else answers in JSON */
export function encodingOf(contentType: string | undefined): OtlpEncoding {
  return (contentType ?? '').split(';')[0]!.trim().toLowerCase() === OTLP_PROTOBUF ? 'protobuf' : 'json';
}

export const contentTypeOf = (e: OtlpEncoding): string => (e === 'protobuf' ? OTLP_PROTOBUF : OTLP_JSON);

/** the HTTP status → gRPC code mapping of §6.3 */
export function grpcCodeFor(httpStatus: number): number {
  switch (httpStatus) {
    case 401: return GRPC.UNAUTHENTICATED;
    case 403: return GRPC.PERMISSION_DENIED;
    case 404: return GRPC.NOT_FOUND;
    case 429: return GRPC.RESOURCE_EXHAUSTED;
    case 503: return GRPC.UNAVAILABLE;
    default: return httpStatus >= 500 ? GRPC.INTERNAL : GRPC.INVALID_ARGUMENT;
  }
}

/** a `google.rpc.Status` body */
export function statusBody(code: number, message: string, e: OtlpEncoding): Buffer {
  if (e === 'json') return Buffer.from(JSON.stringify({ code, message }));
  const w = new BinaryWriter();
  if (code !== 0) w.tag(1, 0).int32(code);
  if (message !== '') w.tag(2, 2).string(message);
  return Buffer.from(w.finish());
}

/** an `ExportTraceServiceResponse` body: `{}` on full success, `partialSuccess` when spans were rejected */
export function successBody(e: OtlpEncoding, partial?: { rejectedSpans: number; errorMessage: string }): Buffer {
  if (e === 'protobuf') return Buffer.from(encodeTraceResponse(partial));
  // `rejectedSpans` is an int64: the proto3 JSON mapping writes it as a decimal string (every parser accepts both)
  return Buffer.from(JSON.stringify(partial === undefined ? {} : { partialSuccess: { rejectedSpans: String(partial.rejectedSpans), errorMessage: partial.errorMessage } }));
}
