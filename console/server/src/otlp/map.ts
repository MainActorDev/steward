/** One OTLP span → the rows the Console stores (phase-9 plan D6, D7, D8, D9, D10, D18, §5.1 D4/D6/D7; stage 9.2).
 *  Pure: no DB. The writer resolves run ids that need a root lookup and prices usage with the batch's price rows.
 *
 *  - ids: hex, lower-cased, 32/16 digits, not all zero; else the span is rejected `INVALID_EVENT` ("invalid ids").
 *  - times: unix-nano (decimal string or number) → µs; end ≥ start; start ≥ 2000-01-01; end ≤ now + 24 h; else
 *    `INVALID_EVENT` ("invalid times").
 *  - a resource whose `steward.project.id` names another project → every span of it `PROJECT_MISMATCH` (D10);
 *    `service.name` is only a label.
 *  - scope `steward` (Steward's own exporter) maps by Steward's attributes and keeps its session as sent; other scopes
 *    get `otlp:` before an `eval:` session (§5.1 D6). Every stored session id is ≤ 256 code points (239 + `~` + 16 hex
 *    of SHA-256 of the value as sent).
 *  - cost (§5.1 D7): a scope-`steward` span with `steward.cost.priced = true` keeps `steward.cost.usd` only if it passes
 *    the SDK's `isCostUsd` AND is ≤ 1,000,000 USD (`isKeptOtlpCost`); otherwise the table price (counted as a
 *    fallback when a cost was sent); no price → NULL, never 0.
 *  - attributes (D9): only the allow-list, string values ≤ 4 KiB (cut with `…`), the SDK's built-in secret scan
 *    replaces a hit with `[redacted:<class>]`, at most 128 kept; the status message is never read. */

import { isPoisoned, sanitizeText } from '../ingest/poison.ts';
import { createHash } from 'node:crypto';
import { isCostUsd } from '@mainactordev/steward/telemetry/events';
import { costOf, type Pricing } from '@mainactordev/steward/telemetry/pricing';
import { findBuiltins } from '@mainactordev/steward/console/redact';
import { classify, contentKindOf } from './allowlist.ts';
import type { AttrValue, DecodedBatch, DecodedSpan } from './decode-json.ts';

export const MAX_SPANS_PER_BATCH = 10_000;
export const MAX_ATTRS_KEPT = 128;
export const MAX_ATTR_BYTES = 4_096;
export const MAX_NAME_CHARS = 256;
export const SESSION_MAX = 256;
/** the upper bound on a kept OTLP cost per call (§5.1 D7, r4 R6); the native path keeps any finite value ≥ 0 */
export const KEPT_OTLP_COST_MAX = 1_000_000;
const MIN_START_US = 946_684_800_000_000n; // 2000-01-01T00:00:00Z
const FUTURE_US = 24n * 3600n * 1_000_000n;
const MODEL_OPS: ReadonlySet<string> = new Set(['chat', 'text_completion', 'generate_content', 'embeddings']);
const ERROR_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

export const isKeptOtlpCost = (v: unknown): v is number => isCostUsd(v) && v <= KEPT_OTLP_COST_MAX;

export type RejectReason = 'invalid ids' | 'invalid times' | 'invalid text' | 'project mismatch' | 'over 10,000 spans in one request';

export interface Rejection { code: 'INVALID_EVENT' | 'PROJECT_MISMATCH' | 'TOO_LARGE'; reason: RejectReason; sha256: Buffer }

export interface MappedUsage {
  provider: string | null; model: string;
  input: number; cacheRead: number; cacheWrite: number; output: number;
  /** a kept Steward cost (passed the rule), or null: priced from the table by the writer */
  keptCost: number | null;
  /** a Steward cost was sent but failed the rule (counted in `otlp_daily.cost_fallbacks`) */
  costFallback: boolean;
  /** a Steward-scope span that said `steward.cost.priced = false`: stored unpriced (NULL), never priced by the table,
   *  so its cost is the same whichever of the two exporters' copies arrives first (§3 item 5, p10) */
  stewardUnpriced: boolean;
  /** OQ6 (c): spend the Console can stop (Steward scope) */
  budgeted: boolean;
}

export interface MappedContent { kind: string; seq: number; text: string }

export interface MappedSpan {
  spanId: string; traceId: string; parentSpanId: string | null;
  /** the run id when known without a lookup (a root, or a Steward span's `steward.run.id`); null = resolve by root */
  runId: string | null;
  steward: boolean;
  sessionId: string | null; agentId: string | null;
  kind: string; name: string; status: string; errorCode: string | null;
  startedAt: string; endedAt: string; endUs: bigint;
  attrs: Record<string, unknown>;
  usage: MappedUsage | null;
  content: MappedContent[];
  /** free-text strings of this span stored with U+FFFD (D17 poison rule; counted once the span is admitted) */
  sanitized: number;
}

export interface MapResult {
  spans: MappedSpan[];
  rejected: Rejection[];
  counts: { attrsTooDeep: number; attrsDropped: number; stewardScope: number; usageNoModel: number; sanitized: number };
}

const HEX32 = /^[0-9a-f]{32}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const ZERO = /^0+$/;

function hexId(v: unknown, re: RegExp): string | null {
  if (typeof v !== 'string') return null;
  const s = v.toLowerCase();
  return re.test(s) && !ZERO.test(s) ? s : null;
}

/** unix nano → µs (BigInt), or null */
function nanosToUs(v: unknown): bigint | null {
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return BigInt(v) / 1000n;
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return BigInt(v) / 1000n;
  return null;
}

/** µs → ISO 8601 with microseconds, the precision of `timestamptz` */
export function isoMicros(us: bigint): string {
  const ms = us / 1000n;
  const iso = new Date(Number(ms)).toISOString();
  return `${iso.slice(0, -1)}${String(us % 1000n).padStart(3, '0')}Z`;
}

const codePoints = (s: string): string[] => [...s];
const cut = (s: string, n: number): string => { const c = codePoints(s); return c.length <= n ? s : c.slice(0, n).join(''); };

/** §5.1 D6: the stored session id */
export function storedSession(raw: string, steward: boolean): string {
  const s = !steward && raw.startsWith('eval:') ? `otlp:${raw}` : raw;
  const c = codePoints(s);
  if (c.length <= SESSION_MAX) return s;
  return `${c.slice(0, SESSION_MAX - 17).join('')}~${createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
}

const str = (v: AttrValue | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** a non-negative whole token count (number or decimal string), else null */
function tokens(v: AttrValue | undefined): number | null {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === 'string' && /^\d{1,15}$/.test(v)) return Number(v);
  return null;
}

/** a kept string value: cut to 4 KiB with `…`, a built-in secret hit replaces the whole value */
function keptString(s: string, cuts: { n: number }): string {
  let out = s;
  if (Buffer.byteLength(out, 'utf8') > MAX_ATTR_BYTES) {
    let c = codePoints(out);
    while (Buffer.byteLength(c.join(''), 'utf8') > MAX_ATTR_BYTES - 3) c = c.slice(0, Math.floor(c.length * 0.9));
    out = `${c.join('')}…`;
    cuts.n += 1;
  }
  const hit = findBuiltins(out)[0];
  return hit ? `[redacted:${hit.cls}]` : out;
}

/** an allow-listed value: scalars and arrays of scalars; anything else (a record) is dropped */
function keptValue(v: AttrValue, cuts: { n: number }): unknown {
  if (typeof v === 'string') return keptString(v, cuts);
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object')) return v.map((x) => (typeof x === 'string' ? keptString(x, cuts) : x));
  return undefined;
}

function canonicalHash(s: DecodedSpan): Buffer {
  const j = JSON.stringify([s.traceId ?? null, s.spanId ?? null, s.parentSpanId ?? null, s.name ?? null, s.startTimeUnixNano ?? null, s.endTimeUnixNano ?? null]);
  return createHash('sha256').update(`otlp\u0000${j}`).digest();
}

/** the table price for a model: exact name, then `<provider>/<model>` */
export function tablePricing(prices: ReadonlyMap<string, Pricing>, model: string, provider: string | null): Pricing | undefined {
  return prices.get(model) ?? (provider !== null ? prices.get(`${provider}/${model}`) : undefined);
}

/** the stored cost of one usage row: the kept Steward cost, else the table, else NULL (never 0) */
export function priceUsage(u: MappedUsage, prices: ReadonlyMap<string, Pricing>): { usd: number | null; priced: boolean } {
  if (u.keptCost !== null) return { usd: u.keptCost, priced: true };
  if (u.stewardUnpriced) return { usd: null, priced: false };
  return costOf({ input: u.input, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, output: u.output }, tablePricing(prices, u.model, u.provider));
}

/** free text: each U+0000 and unpaired surrogate → U+FFFD at any depth (copy on write); `n` counts the strings */
function cleanDeep(v: unknown, n: { n: number }): unknown {
  if (typeof v === 'string') { if (!isPoisoned(v)) return v; n.n += 1; return sanitizeText(v); }
  if (Array.isArray(v)) { let out: unknown[] | null = null; v.forEach((x, i) => { const y = cleanDeep(x, n); if (y !== x) { out ??= v.slice(); out[i] = y; } }); return out ?? v; }
  if (v !== null && typeof v === 'object') {
    let out: Record<string, unknown> | null = null;
    for (const [k, x] of Object.entries(v)) { const y = cleanDeep(x, n); if (y !== x) { out ??= { ...(v as Record<string, unknown>) }; out[k] = y; } }
    return out ?? v;
  }
  return v;
}

export function mapBatch(projectId: string, batch: DecodedBatch, now: Date): MapResult {
  const out: MapResult = { spans: [], rejected: [], counts: { attrsTooDeep: batch.attrsTooDeep, attrsDropped: 0, stewardScope: 0, usageNoModel: 0, sanitized: 0 } };
  const nowUs = BigInt(now.getTime()) * 1000n;
  let seen = 0;
  for (const r of batch.resources) {
    const claimed = r.attrs.get('steward.project.id');
    const mismatch = typeof claimed === 'string' && claimed !== projectId;
    const service = str(r.attrs.get('service.name'));
    for (const sc of r.scopes) {
      const steward = sc.name === 'steward';
      for (const s of sc.spans) {
        seen += 1;
        if (seen > MAX_SPANS_PER_BATCH) { out.rejected.push({ code: 'TOO_LARGE', reason: 'over 10,000 spans in one request', sha256: canonicalHash(s) }); continue; }
        if (mismatch) { out.rejected.push({ code: 'PROJECT_MISMATCH', reason: 'project mismatch', sha256: canonicalHash(s) }); continue; }
        const traceId = hexId(s.traceId, HEX32);
        const spanId = hexId(s.spanId, HEX16);
        const parentRaw = s.parentSpanId;
        const parentSpanId = parentRaw === undefined || parentRaw === null || parentRaw === '' || (typeof parentRaw === 'string' && ZERO.test(parentRaw)) ? null : hexId(parentRaw, HEX16);
        if (traceId === null || spanId === null || (parentSpanId === null && parentRaw !== undefined && parentRaw !== null && parentRaw !== '' && !(typeof parentRaw === 'string' && ZERO.test(parentRaw)))) {
          out.rejected.push({ code: 'INVALID_EVENT', reason: 'invalid ids', sha256: canonicalHash(s) });
          continue;
        }
        const startUs = nanosToUs(s.startTimeUnixNano);
        const endUs = nanosToUs(s.endTimeUnixNano);
        if (startUs === null || endUs === null || endUs < startUs || startUs < MIN_START_US || endUs > nowUs + FUTURE_US) {
          out.rejected.push({ code: 'INVALID_EVENT', reason: 'invalid times', sha256: canonicalHash(s) });
          continue;
        }
        const m = mapSpan(s, { traceId, spanId, parentSpanId, startUs, endUs, steward, service }, out.counts);
        // the released poison rule (phase-4 D17, `ingest/poison.ts`): PostgreSQL refuses U+0000 in `text` and U+0000 or
        // an unpaired surrogate in `jsonb`, which failed the whole batch (fuzz: 503 on every retry). A matched (identity)
        // value holding one refuses that span alone; free text gets U+FFFD and is counted
        if ([m.name, m.sessionId, m.agentId, m.status, m.usage?.model, m.usage?.provider].some((v) => typeof v === 'string' && isPoisoned(v))) {
          out.rejected.push({ code: 'INVALID_EVENT', reason: 'invalid text', sha256: canonicalHash(s) });
          continue;
        }
        const n = { n: 0 };
        m.attrs = cleanDeep(m.attrs, n) as Record<string, unknown>;
        for (const c of m.content) { if (isPoisoned(c.text)) { c.text = sanitizeText(c.text); n.n += 1; } }
        m.sanitized = n.n;
        out.counts.sanitized += n.n;
        if (steward) out.counts.stewardScope += 1;
        out.spans.push(m);
      }
    }
  }
  return out;
}

function mapSpan(
  s: DecodedSpan,
  k: { traceId: string; spanId: string; parentSpanId: string | null; startUs: bigint; endUs: bigint; steward: boolean; service: string | null },
  counts: MapResult['counts'],
): MappedSpan {
  const a = s.attrs;
  const op = str(a.get('gen_ai.operation.name'));
  const root = k.parentSpanId === null;
  let kind: string;
  if (k.steward) kind = op === 'invoke_agent' ? 'run' : op === 'chat' ? 'model' : op === 'execute_tool' ? 'tool' : a.has('steward.workflow.id') ? 'workflow' : (root ? 'run' : 'span');
  else kind = root ? 'run' : op !== null && MODEL_OPS.has(op) ? 'model' : op === 'execute_tool' ? 'tool' : 'span';

  let runId: string | null = null;
  if (k.steward) {
    const sr = hexId(a.get('steward.run.id'), HEX16);
    runId = kind === 'run' ? k.spanId : sr;
  } else if (root) runId = k.spanId;

  const failed = s.statusCode === 2;
  let status = failed ? 'error' : 'ok';
  let errorCode: string | null = null;
  if (k.steward) {
    const st = str(a.get('steward.status'));
    // `open` is the read side's "running now" marker; OTLP carries end events only, so it is never stored (S3/S4)
    if (st !== null && st !== 'open' && codePoints(st).length <= 32) status = st;
    const ec = str(a.get('steward.error.code'));
    errorCode = ec !== null && ERROR_CODE.test(ec) ? ec : failed ? 'OTLP_ERROR' : null;
  } else if (failed) {
    const et = str(a.get('error.type'));
    errorCode = et !== null && ERROR_CODE.test(et) ? et : 'OTLP_ERROR';
  }

  const rawSession = str(a.get('session.id')) ?? str(a.get('gen_ai.conversation.id'));
  const agent = str(a.get('gen_ai.agent.id')) ?? str(a.get('gen_ai.agent.name'));
  const name = typeof s.name === 'string' && s.name !== '' ? cut(s.name, MAX_NAME_CHARS) : 'span';

  // attributes (D9) and content (D8)
  const attrs: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const cuts = { n: 0 };
  let kept = 0;
  let dropped = 0;
  const content: MappedContent[] = [];
  for (const [key, v] of a) {
    const c = classify(key);
    if (c === 'content') { content.push({ kind: contentKindOf(key), seq: content.length, text: typeof v === 'string' ? v : JSON.stringify(v) }); continue; }
    if (c === 'drop' || kept >= MAX_ATTRS_KEPT) { dropped += 1; continue; }
    const kv = keptValue(v, cuts);
    if (kv === undefined) { dropped += 1; continue; }
    attrs[key] = kv;
    kept += 1;
  }
  if (s.exceptionType !== null && !('exception.type' in attrs)) attrs['exception.type'] = keptString(cut(s.exceptionType, 128), cuts);
  if (k.service !== null && !('service.name' in attrs)) attrs['service.name'] = keptString(k.service, cuts);
  attrs['source'] = 'otlp';
  // 9.4 (§21.11 gap 7): + the span's own attributes nested too deep (only when any, so earlier rows keep their shape)
  if (dropped > 0 || cuts.n > 0 || s.attrsTooDeep > 0) attrs['otlp'] = { droppedAttributes: dropped, truncatedValues: cuts.n, ...(s.attrsTooDeep > 0 ? { nestedTooDeep: s.attrsTooDeep } : {}) };
  counts.attrsDropped += dropped;

  // usage (D6)
  let usage: MappedUsage | null = null;
  const inTok = tokens(a.get('gen_ai.usage.input_tokens'));
  const outTok = tokens(a.get('gen_ai.usage.output_tokens'));
  if ((inTok !== null || outTok !== null) && a.get('gen_ai.response.cached') !== true) {
    const model = str(a.get('gen_ai.response.model')) ?? str(a.get('gen_ai.request.model'));
    if (model === null) counts.usageNoModel += 1;
    else {
      const cacheRead = tokens(a.get('steward.usage.cache_read_tokens')) ?? tokens(a.get('gen_ai.usage.cache_read.input_tokens')) ?? 0;
      const cacheWrite = tokens(a.get('steward.usage.cache_write_tokens')) ?? tokens(a.get('gen_ai.usage.cache_write.input_tokens')) ?? 0;
      let keptCost: number | null = null;
      let costFallback = false;
      const stewardUnpriced = k.steward && a.get('steward.cost.priced') === false;
      if (k.steward && a.has('steward.cost.usd')) {
        const usd = a.get('steward.cost.usd');
        if (a.get('steward.cost.priced') === true && isKeptOtlpCost(usd)) keptCost = usd;
        else costFallback = a.get('steward.cost.priced') === true;
      }
      usage = {
        provider: str(a.get('gen_ai.provider.name')) ?? str(a.get('gen_ai.system')),
        model: cut(model, 256),
        input: Math.max(0, (inTok ?? 0) - cacheRead - cacheWrite), cacheRead, cacheWrite, output: outTok ?? 0,
        keptCost, costFallback, stewardUnpriced, budgeted: k.steward,
      };
    }
  }

  return {
    spanId: k.spanId, traceId: k.traceId, parentSpanId: k.parentSpanId, runId, steward: k.steward,
    sessionId: rawSession !== null ? storedSession(rawSession, k.steward) : null,
    agentId: agent !== null ? cut(agent, 128) : null,
    kind, name, status, errorCode,
    startedAt: isoMicros(k.startUs), endedAt: isoMicros(k.endUs), endUs: k.endUs,
    attrs, usage, content, sanitized: 0,
  };
}
