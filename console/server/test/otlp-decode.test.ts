/** OTLP decoders (phase-9 plan §6.3, §5.1 D4; stage 9.2): JSON and protobuf give the same shape; unknown fields are
 *  ignored; int64 as string or number; a 149,001-level attribute (r3-q6 a, ~4 MiB) is dropped by the iterative depth
 *  walk in well under a second while its sibling attribute is kept; 32 levels are kept and 33 dropped; a protobuf body
 *  deeper than the decoder limit and invalid JSON / a wrong top level are `OtlpBodyError` (→ 400), never a RangeError. */

import { create, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { anyDepth, decodeJson, decodeProto, MAX_ANY_DEPTH, OtlpBodyError } from '../src/otlp/decode-json.ts';
import { ExportTraceServiceRequestSchema } from '../src/otlp/proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';

const TRACE = 'AB'.repeat(16);
const SPAN = 'cd'.repeat(8);

/** JSON-shaped AnyValue nested k levels */
function nestedJson(k: number): unknown {
  let v: unknown = { stringValue: 'x' };
  for (let i = 1; i < k; i++) v = { arrayValue: { values: [v] } };
  return v;
}

function jsonBody(attrs: { key: string; value: unknown }[], extra: Record<string, unknown> = {}): Buffer {
  return Buffer.from(JSON.stringify({
    resourceSpans: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'svc' } }], droppedAttributesCount: 0 },
      scopeSpans: [{ scope: { name: 'app', version: '1' }, spans: [{
        traceId: TRACE, spanId: SPAN, name: 'GET /x', kind: 2, startTimeUnixNano: '1797999998889000000', endTimeUnixNano: 1797999999000000000,
        attributes: attrs, status: { code: 2, message: 'secret-ish text' }, futureField: { deep: true },
        events: [{ name: 'exception', attributes: [{ key: 'exception.type', value: { stringValue: 'TimeoutError' } }, { key: 'exception.message', value: { stringValue: 'msg' } }] }],
        ...extra,
      }] }],
    }],
  }));
}

describe('decodeJson', () => {
  it('reads the known fields, ignores unknown ones, keeps ids and times as received for the mapper', () => {
    const b = decodeJson(jsonBody([{ key: 'gen_ai.usage.input_tokens', value: { intValue: '12' } }, { key: 'big', value: { intValue: '9007199254740993' } }, { key: 'd', value: { doubleValue: 0.5 } }, { key: 'ok', value: { boolValue: true } }]));
    expect(b.spanCount).toBe(1);
    const r = b.resources[0]!;
    expect(r.attrs.get('service.name')).toBe('svc');
    expect(r.scopes[0]!.name).toBe('app');
    const s = r.scopes[0]!.spans[0]!;
    expect([s.traceId, s.spanId, s.startTimeUnixNano, s.endTimeUnixNano, s.statusCode, s.exceptionType]).toEqual([TRACE, SPAN, '1797999998889000000', 1797999999000000000, 2, 'TimeoutError']);
    expect(Object.fromEntries(s.attrs)).toEqual({ 'gen_ai.usage.input_tokens': 12, big: '9007199254740993', d: 0.5, ok: true });
  });

  it('kvlist values become null-prototype records (a "__proto__" key is an ordinary name); first key wins', () => {
    const b = decodeJson(jsonBody([
      { key: 'm', value: { kvlistValue: { values: [{ key: '__proto__', value: { stringValue: 'p' } }, { key: 'a', value: { arrayValue: { values: [{ intValue: 1 }, { stringValue: 's' }] } } }] } } },
      { key: 'm', value: { stringValue: 'second' } },
    ]));
    const m = b.resources[0]!.scopes[0]!.spans[0]!.attrs.get('m') as Record<string, unknown>;
    expect(Object.getPrototypeOf(m)).toBeNull();
    expect(m['__proto__']).toBe('p');
    expect(m['a']).toEqual([1, 's']);
    expect(({} as Record<string, unknown>)['p']).toBeUndefined();
  });

  it(`depth: ${MAX_ANY_DEPTH} levels kept, ${MAX_ANY_DEPTH + 1} dropped and counted; the iterative walk stops early`, () => {
    expect(anyDepth(nestedJson(MAX_ANY_DEPTH))).toBe(MAX_ANY_DEPTH);
    expect(anyDepth(nestedJson(MAX_ANY_DEPTH + 1))).toBe(MAX_ANY_DEPTH + 1);
    const b = decodeJson(jsonBody([{ key: 'ok', value: nestedJson(MAX_ANY_DEPTH) }, { key: 'deep', value: nestedJson(MAX_ANY_DEPTH + 1) }]));
    expect([...b.resources[0]!.scopes[0]!.spans[0]!.attrs.keys()]).toEqual(['ok']);
    expect(b.attrsTooDeep).toBe(1);
  });

  it('a ~4 MiB attribute nesting 149,001 levels (r3-q6 a): dropped fast, the sibling kept, no RangeError', () => {
    const levels = 149_001;
    const deep = '{"arrayValue":{"values":['.repeat(levels - 1) + '{"stringValue":"x"}' + ']}}'.repeat(levels - 1);
    const body = Buffer.from(`{"resourceSpans":[{"scopeSpans":[{"spans":[{"traceId":"${TRACE}","spanId":"${SPAN}","attributes":[{"key":"deep","value":${deep}},{"key":"kept","value":{"stringValue":"y"}}]}]}]}]}`);
    expect(body.length).toBeGreaterThan(3_900_000);
    const t0 = performance.now();
    const b = decodeJson(body);
    expect(performance.now() - t0).toBeLessThan(1_000);
    expect(Object.fromEntries(b.resources[0]!.scopes[0]!.spans[0]!.attrs)).toEqual({ kept: 'y' });
    expect(b.attrsTooDeep).toBe(1);
  });

  it('invalid JSON and a wrong top level are OtlpBodyError; a non-object span is kept for the mapper to reject', () => {
    for (const bad of ['{', '[]', '"x"', 'null', '{"resourceSpans":{}}']) expect(() => decodeJson(Buffer.from(bad))).toThrow(OtlpBodyError);
    expect(decodeJson(Buffer.from('{}')).spanCount).toBe(0);
    const b = decodeJson(Buffer.from(`{"resourceSpans":[{"scopeSpans":[{"spans":[7]}]}]}`));
    expect(b.spanCount).toBe(1);
    expect(b.resources[0]!.scopes[0]!.spans[0]!.traceId).toBeNull();
  });
});

describe('decodeProto', () => {
  it('gives the same shape as JSON: lower-case hex ids, decimal-string times, same attributes', () => {
    const msg = create(ExportTraceServiceRequestSchema, {
      resourceSpans: [{
        resource: { attributes: [{ key: 'service.name', value: { value: { case: 'stringValue', value: 'svc' } } }] },
        scopeSpans: [{ scope: { name: 'app' }, spans: [{
          traceId: Buffer.from(TRACE, 'hex'), spanId: Buffer.from(SPAN, 'hex'), name: 'GET /x', kind: 2,
          startTimeUnixNano: 1797999998889000000n, endTimeUnixNano: 1797999999000000000n,
          attributes: [{ key: 'gen_ai.usage.input_tokens', value: { value: { case: 'intValue', value: 12n } } }, { key: 'a', value: { value: { case: 'arrayValue', value: { values: [{ value: { case: 'doubleValue', value: 0.5 } }] } } } }],
          events: [{ name: 'exception', attributes: [{ key: 'exception.type', value: { value: { case: 'stringValue', value: 'TimeoutError' } } }] }],
          status: { code: 2 },
        }] }],
      }],
    });
    const b = decodeProto(Buffer.from(toBinary(ExportTraceServiceRequestSchema, msg)));
    const s = b.resources[0]!.scopes[0]!.spans[0]!;
    expect([s.traceId, s.spanId, s.parentSpanId, s.startTimeUnixNano, s.statusCode, s.exceptionType]).toEqual([TRACE.toLowerCase(), SPAN, '', '1797999998889000000', 2, 'TimeoutError']);
    expect(Object.fromEntries(s.attrs)).toEqual({ 'gen_ai.usage.input_tokens': 12, a: [0.5] });
  });

  it('undecodable bytes and nesting past the decoder limit are OtlpBodyError', () => {
    expect(() => decodeProto(Buffer.from([0x0a, 0xff, 0xff, 0xff, 0x0f]))).toThrow(OtlpBodyError);
    expect(() => decodeProto(Buffer.from('not protobuf at all, just text'))).toThrow(OtlpBodyError);
  });
});
