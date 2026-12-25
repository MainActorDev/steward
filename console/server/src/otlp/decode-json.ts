/** OTLP request bodies → one plain shape both encodings share (phase-9 plan §6.3, §5.1 D4, D6; stage 9.2).
 *
 *  JSON (OTLP/JSON, spec "JSON Protobuf Encoding" with its deviations): `traceId`/`spanId` are hex strings in either
 *  case (never base64), enums are integers, 64-bit integers arrive as decimal strings or numbers, unknown fields are
 *  ignored (we only read the fields we know). Protobuf (`decode-proto.ts`) is converted into the same JSON shape:
 *  ids become lower-case hex, int64 become decimal strings.
 *
 *  Depth (§5.1 D4): an attribute whose `AnyValue` nests deeper than 32 levels is dropped and counted; depth is
 *  measured by an ITERATIVE walk (explicit stack, stops at 33) before any recursive step, so a 149,001-level body
 *  (r3-q6) never reaches recursion. Converting a checked value is recursive but bounded by 32 levels.
 *
 *  A body whose top level is not `{ resourceSpans: [...] }` is `OtlpBodyError` (→ 400); a bad span is not an error
 *  here: the mapper rejects it one by one (D5). */

import { decodeTraceRequest } from './decode-proto.ts';
import type { AnyValue as PAnyValue, KeyValue as PKeyValue } from './proto/opentelemetry/proto/common/v1/common_pb.ts';
import type { ExportTraceServiceRequest } from './proto/opentelemetry/proto/collector/trace/v1/trace_service_pb.ts';

export const MAX_ANY_DEPTH = 32;

export class OtlpBodyError extends Error {
  constructor(message: string) { super(message); this.name = 'OtlpBodyError'; }
}

/** one attribute value after the depth check: scalars, arrays, string-keyed records (null-prototype) */
export type AttrValue = string | number | boolean | null | AttrValue[] | { [k: string]: AttrValue };

export interface DecodedSpan {
  /** as received (hex, any case, or garbage): the mapper validates */
  traceId: unknown; spanId: unknown; parentSpanId: unknown;
  name: unknown; kind: unknown;
  startTimeUnixNano: unknown; endTimeUnixNano: unknown;
  attrs: Map<string, AttrValue>;
  statusCode: number;
  /** the `exception.type` of the first `exception` event, if a string */
  exceptionType: string | null;
  /** 9.4 (§21.11 gap 7): this span's own attributes dropped for nesting deeper than the cap (S4 span detail) */
  attrsTooDeep: number;
}

export interface DecodedScope { name: string; spans: DecodedSpan[] }
export interface DecodedResource { attrs: Map<string, AttrValue>; scopes: DecodedScope[] }
export interface DecodedBatch { resources: DecodedResource[]; spanCount: number; attrsTooDeep: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** depth of a JSON-shaped AnyValue, walking with an explicit stack; returns `limit + 1` as soon as it goes deeper */
export function anyDepth(root: unknown, limit = MAX_ANY_DEPTH): number {
  let max = 0;
  const stack: [unknown, number][] = [[root, 1]];
  while (stack.length > 0) {
    const [v, d] = stack.pop()!;
    if (d > limit) return limit + 1;
    if (d > max) max = d;
    if (!isObj(v)) continue;
    const a = v['arrayValue'];
    if (isObj(a)) for (const x of arr(a['values'])) stack.push([x, d + 1]);
    const kv = v['kvlistValue'];
    if (isObj(kv)) for (const x of arr(kv['values'])) if (isObj(x)) stack.push([x['value'], d + 1]);
  }
  return max;
}

/** a depth-checked JSON-shaped AnyValue → a plain value (recursion bounded by the check) */
function plain(v: unknown): AttrValue {
  if (!isObj(v)) return null;
  if (typeof v['stringValue'] === 'string') return v['stringValue'];
  if (typeof v['boolValue'] === 'boolean') return v['boolValue'];
  if ('intValue' in v) {
    const i = v['intValue'];
    if (typeof i === 'number' && Number.isInteger(i)) return i;
    if (typeof i === 'string' && /^-?\d{1,20}$/.test(i)) { const n = Number(i); return Number.isSafeInteger(n) ? n : i; }
    return null;
  }
  if ('doubleValue' in v) {
    const d = v['doubleValue'];
    if (typeof d === 'number') return Number.isFinite(d) ? d : null;
    if (typeof d === 'string' && d.trim() !== '' && Number.isFinite(Number(d))) return Number(d);
    return null;
  }
  if (typeof v['bytesValue'] === 'string') return v['bytesValue'];
  if (isObj(v['arrayValue'])) return arr(v['arrayValue']['values']).map(plain);
  if (isObj(v['kvlistValue'])) {
    const o: { [k: string]: AttrValue } = Object.create(null) as { [k: string]: AttrValue };
    for (const x of arr(v['kvlistValue']['values'])) if (isObj(x) && typeof x['key'] === 'string' && !(x['key'] in o)) o[x['key']] = plain(x['value']);
    return o;
  }
  return null;
}

/** a `KeyValue[]` → a map (first key wins), dropping values nested deeper than the cap */
function attrsOf(list: unknown, count: { tooDeep: number }): Map<string, AttrValue> {
  const m = new Map<string, AttrValue>();
  for (const kv of arr(list)) {
    if (!isObj(kv) || typeof kv['key'] !== 'string' || m.has(kv['key'])) continue;
    if (anyDepth(kv['value']) > MAX_ANY_DEPTH) { count.tooDeep += 1; continue; }
    m.set(kv['key'], plain(kv['value']));
  }
  return m;
}

/** the shared walk over a JSON-shaped request (from JSON.parse, or converted from protobuf) */
export function fromJsonShape(body: unknown): DecodedBatch {
  if (!isObj(body)) throw new OtlpBodyError('the body is not an OTLP ExportTraceServiceRequest');
  const rs = body['resourceSpans'];
  if (rs !== undefined && !Array.isArray(rs)) throw new OtlpBodyError('resourceSpans must be an array');
  const count = { tooDeep: 0 };
  let spanCount = 0;
  const resources: DecodedResource[] = [];
  for (const r of arr(rs)) {
    if (!isObj(r)) continue;
    const resource = isObj(r['resource']) ? r['resource'] : {};
    const scopes: DecodedScope[] = [];
    for (const ss of arr(r['scopeSpans'])) {
      if (!isObj(ss)) continue;
      const scope = isObj(ss['scope']) ? ss['scope'] : {};
      const spans: DecodedSpan[] = [];
      for (const s of arr(ss['spans'])) {
        spanCount += 1;
        if (!isObj(s)) { spans.push(badSpan()); continue; }
        const status = isObj(s['status']) ? s['status'] : {};
        let exceptionType: string | null = null;
        for (const ev of arr(s['events'])) {
          if (!isObj(ev) || ev['name'] !== 'exception') continue;
          for (const kv of arr(ev['attributes'])) {
            if (isObj(kv) && kv['key'] === 'exception.type' && isObj(kv['value']) && typeof kv['value']['stringValue'] === 'string') { exceptionType = kv['value']['stringValue']; break; }
          }
          break;
        }
        const own = { tooDeep: 0 };
        const spanAttrs = attrsOf(s['attributes'], own);
        count.tooDeep += own.tooDeep;
        spans.push({
          traceId: s['traceId'], spanId: s['spanId'], parentSpanId: s['parentSpanId'], name: s['name'], kind: s['kind'],
          startTimeUnixNano: s['startTimeUnixNano'], endTimeUnixNano: s['endTimeUnixNano'],
          attrs: spanAttrs,
          statusCode: typeof status['code'] === 'number' ? status['code'] : Number(status['code'] ?? 0) || 0,
          exceptionType,
          attrsTooDeep: own.tooDeep,
        });
      }
      scopes.push({ name: typeof scope['name'] === 'string' ? scope['name'] : '', spans });
    }
    resources.push({ attrs: attrsOf(resource['attributes'], count), scopes });
  }
  return { resources, spanCount, attrsTooDeep: count.tooDeep };
}

/** a span that was not an object: every field missing, so the mapper rejects it as invalid */
function badSpan(): DecodedSpan {
  return { traceId: null, spanId: null, parentSpanId: null, name: null, kind: null, startTimeUnixNano: null, endTimeUnixNano: null, attrs: new Map(), statusCode: 0, exceptionType: null, attrsTooDeep: 0 };
}

/** OTLP/JSON body bytes → the shared shape; invalid JSON or a wrong top level → `OtlpBodyError` */
export function decodeJson(buf: Buffer): DecodedBatch {
  let body: unknown;
  try { body = JSON.parse(buf.toString('utf8')); } catch { throw new OtlpBodyError('the body is not valid JSON'); }
  return fromJsonShape(body);
}

// ------------------------------------------------------------------------------------------------ protobuf → shape

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

/** a decoded protobuf AnyValue → the JSON shape (recursion bounded by the decoder's limit of 100 messages) */
function protoAny(v: PAnyValue | undefined): unknown {
  const x = v?.value;
  if (!x) return {};
  switch (x.case) {
    case 'stringValue': return { stringValue: x.value };
    case 'boolValue': return { boolValue: x.value };
    case 'intValue': return { intValue: x.value.toString() };
    case 'doubleValue': return { doubleValue: x.value };
    case 'bytesValue': return { bytesValue: Buffer.from(x.value).toString('base64') };
    case 'arrayValue': return { arrayValue: { values: x.value.values.map(protoAny) } };
    case 'kvlistValue': return { kvlistValue: { values: x.value.values.map(protoKv) } };
    default: return {};
  }
}

const protoKv = (kv: PKeyValue): unknown => ({ key: kv.key, value: protoAny(kv.value) });

/** the decoded request in the JSON shape: ids as lower-case hex (empty bytes → ''), times as decimal strings */
export function protoToJsonShape(req: ExportTraceServiceRequest): unknown {
  return {
    resourceSpans: req.resourceSpans.map((r) => ({
      resource: { attributes: (r.resource?.attributes ?? []).map(protoKv) },
      scopeSpans: r.scopeSpans.map((ss) => ({
        scope: { name: ss.scope?.name ?? '' },
        spans: ss.spans.map((s) => ({
          traceId: hex(s.traceId), spanId: hex(s.spanId), parentSpanId: hex(s.parentSpanId), name: s.name, kind: s.kind,
          startTimeUnixNano: s.startTimeUnixNano.toString(), endTimeUnixNano: s.endTimeUnixNano.toString(),
          attributes: s.attributes.map(protoKv),
          events: s.events.map((e) => ({ name: e.name, attributes: e.attributes.map(protoKv) })),
          status: { code: s.status?.code ?? 0 },
        })),
      })),
    })),
  };
}

/** protobuf body bytes → the shared shape; undecodable or too deep → `OtlpBodyError` */
export function decodeProto(buf: Buffer): DecodedBatch {
  let req: ExportTraceServiceRequest;
  try { req = decodeTraceRequest(buf); } catch { throw new OtlpBodyError('the body is not a valid protobuf ExportTraceServiceRequest'); }
  return fromJsonShape(protoToJsonShape(req));
}
