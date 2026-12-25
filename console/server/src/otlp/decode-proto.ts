/** Protobuf side of `POST /otlp/v1/traces` (phase-9 plan §5.1 D4, §16). The messages are generated once from
 *  opentelemetry-proto (see `proto/README.md`). Decoding drops unknown fields (`readUnknownFields: false`: they are
 *  ignored anyway, and the library default would keep their bytes in memory) and keeps `@bufbuild/protobuf`'s
 *  recursion limit of 100 nested messages, so a deeply nested body fails decode as a whole (→ `400`) instead of
 *  exhausting the stack (r3-q4 a: 99 levels decode, 101 are refused). */

import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import {
  ExportTraceServiceRequestSchema,
  ExportTraceServiceResponseSchema,
  type ExportTraceServiceRequest,
} from './proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';

/** the decoder's nesting limit (the library default, stated so a test and a break can see it) */
export const PROTO_RECURSION_LIMIT = 100;

export const PROTO_READ_OPTIONS = { readUnknownFields: false, recursionLimit: PROTO_RECURSION_LIMIT } as const;

/** decode a request body; throws on undecodable bytes or too-deep nesting (the route answers `400`) */
export function decodeTraceRequest(bytes: Uint8Array): ExportTraceServiceRequest {
  return fromBinary(ExportTraceServiceRequestSchema, bytes, PROTO_READ_OPTIONS);
}

/** `ExportTraceServiceResponse` bytes: empty on full success, `partial_success` when spans were rejected */
export function encodeTraceResponse(partial?: { rejectedSpans: number; errorMessage: string }): Uint8Array {
  const msg = create(ExportTraceServiceResponseSchema, partial === undefined
    ? {}
    : { partialSuccess: { rejectedSpans: BigInt(partial.rejectedSpans), errorMessage: partial.errorMessage } });
  return toBinary(ExportTraceServiceResponseSchema, msg);
}
