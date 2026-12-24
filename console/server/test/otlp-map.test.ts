/** OTLP span mapping (phase-9 plan D6, D7, D8, D9, D10, D18, §5.1 D6/D7; r3-q1, r4-a; stage 9.2). Pure. */

import { describe, expect, it } from 'vitest';
import type { AttrValue, DecodedBatch, DecodedSpan } from '../src/otlp/decode-json.ts';
import { isKeptOtlpCost, isoMicros, KEPT_OTLP_COST_MAX, mapBatch, priceUsage, storedSession } from '../src/otlp/map.ts';
import { classify } from '../src/otlp/allowlist.ts';

const NOW = new Date('2027-01-10T00:00:00Z');
const T = 'AB'.repeat(16);
const START = '1799539200000000000'; // 2027-01-10T00:00:00Z
const END = '1799539200123456789';

function span(o: Partial<DecodedSpan> & { a?: Record<string, AttrValue> } = {}): DecodedSpan {
  return {
    traceId: T, spanId: '00000000000000c1', parentSpanId: '', name: 'chat gpt-x', kind: 3,
    startTimeUnixNano: START, endTimeUnixNano: END, statusCode: 0, exceptionType: null, attrsTooDeep: 0,
    attrs: new Map(Object.entries(o.a ?? {})), ...o,
  };
}

function batch(spans: DecodedSpan[], o: { scope?: string; resource?: Record<string, AttrValue> } = {}): DecodedBatch {
  return { resources: [{ attrs: new Map(Object.entries(o.resource ?? { 'service.name': 'svc' })), scopes: [{ name: o.scope ?? 'app', spans }] }], spanCount: spans.length, attrsTooDeep: 0 };
}

const one = (s: DecodedSpan, o?: Parameters<typeof batch>[1]) => mapBatch('pa', batch([s], o), NOW);

describe('ids, times, project (D6, D10, D18)', () => {
  it('lower-cases hex ids; a root is a run whose run id is its own span id; times keep microseconds', () => {
    const m = one(span({ spanId: '00000000000000C1' })).spans[0]!;
    expect([m.traceId, m.spanId, m.parentSpanId, m.kind, m.runId]).toEqual([T.toLowerCase(), '00000000000000c1', null, 'run', '00000000000000c1']);
    expect([m.startedAt, m.endedAt]).toEqual(['2027-01-10T00:00:00.000000Z', '2027-01-10T00:00:00.123456Z']);
    expect(isoMicros(1_799_539_200_000_001n)).toBe('2027-01-10T00:00:00.000001Z');
  });

  it('rejects invalid ids (wrong length, base64, all zero, bad parent) and invalid times, one by one, with the reason class', () => {
    const bad = [
      span({ traceId: 'q83vEjRWeJA=' }), span({ spanId: '0000000000000000' }), span({ traceId: T.slice(2) }), span({ parentSpanId: 'xyz' }),
      span({ endTimeUnixNano: '1' }), span({ startTimeUnixNano: '946684799000000000', endTimeUnixNano: '946684799000000001' }),
      span({ startTimeUnixNano: START, endTimeUnixNano: String(BigInt(NOW.getTime() + 25 * 3600_000) * 1_000_000n) }),
      span({ startTimeUnixNano: '1.5e18' }), span({ endTimeUnixNano: null }),
    ];
    const r = mapBatch('pa', batch([...bad, span()]), NOW);
    expect(r.spans).toHaveLength(1);
    expect(r.rejected.map((x) => `${x.code}:${x.reason}`)).toEqual([
      ...Array(4).fill('INVALID_EVENT:invalid ids'), ...Array(5).fill('INVALID_EVENT:invalid times'),
    ]);
    expect(new Set(r.rejected.map((x) => x.sha256.toString('hex'))).size).toBe(9);
  });

  it('an all-zero parent id is "no parent"; int64 as a number is accepted', () => {
    const m = one(span({ parentSpanId: '0000000000000000', startTimeUnixNano: 1799539200000000000 })).spans[0]!;
    expect(m.parentSpanId).toBeNull();
  });

  it('D10: steward.project.id naming another project rejects the resource PROJECT_MISMATCH; service.name is no claim', () => {
    expect(one(span(), { resource: { 'steward.project.id': 'pb', 'service.name': 'pa' } }).rejected.map((x) => x.code)).toEqual(['PROJECT_MISMATCH']);
    expect(one(span(), { resource: { 'steward.project.id': 'pa' } }).spans).toHaveLength(1);
    expect(one(span(), { resource: { 'service.name': 'pb' } }).spans[0]!.attrs['service.name']).toBe('pb');
  });

  it('D4: at most 10,000 spans per request; the rest rejected TOO_LARGE', () => {
    const spans = Array.from({ length: 10_002 }, (_, i) => span({ spanId: (i + 1).toString(16).padStart(16, '0') }));
    const r = mapBatch('pa', batch(spans), NOW);
    expect([r.spans.length, r.rejected.length, r.rejected[0]!.code]).toEqual([10_000, 2, 'TOO_LARGE']);
  });
});

describe('kinds, status, sessions (D6, §5.1 D6)', () => {
  const child = (a: Record<string, AttrValue>, o: Partial<DecodedSpan> = {}) => span({ parentSpanId: '00000000000000a1', a, ...o });

  it('non-Steward kinds: model ops, execute_tool, else span; children need a root lookup (runId null)', () => {
    for (const [op, kind] of [['chat', 'model'], ['embeddings', 'model'], ['generate_content', 'model'], ['text_completion', 'model'], ['execute_tool', 'tool'], ['invoke_agent', 'span'], [null, 'span']] as const) {
      const m = one(child(op ? { 'gen_ai.operation.name': op } : {})).spans[0]!;
      expect([m.kind, m.runId]).toEqual([kind, null]);
    }
  });

  it('Steward scope maps by its own attributes and never needs a lookup when steward.run.id is there', () => {
    const r = one(child({ 'gen_ai.operation.name': 'chat', 'steward.run.id': '00000000000000a1', 'steward.status': 'denied', 'steward.error.code': 'HOOK_DENIED' }, { statusCode: 2 }), { scope: 'steward' }).spans[0]!;
    expect([r.kind, r.runId, r.status, r.errorCode, r.steward]).toEqual(['model', '00000000000000a1', 'denied', 'HOOK_DENIED', true]);
    expect(one(span({ a: { 'gen_ai.operation.name': 'invoke_agent' } }), { scope: 'steward' }).spans[0]!.kind).toBe('run');
  });

  it('status code 2 → error with error.type (bounded pattern) or OTLP_ERROR; the status message is never read', () => {
    expect(one(span({ statusCode: 2, a: { 'error.type': 'TimeoutError' } })).spans[0]!.errorCode).toBe('TimeoutError');
    expect(one(span({ statusCode: 2, a: { 'error.type': 'has spaces and sk-live-xx' } })).spans[0]!.errorCode).toBe('OTLP_ERROR');
    expect(one(span({ statusCode: 1 })).spans[0]!).toMatchObject({ status: 'ok', errorCode: null });
  });

  it('§5.1 D6: eval: sessions get otlp: for non-Steward scopes only; long ids → 239 + ~ + 16 hex (code points), distinct', () => {
    expect(one(span({ a: { 'session.id': 'eval:abc' } })).spans[0]!.sessionId).toBe('otlp:eval:abc');
    expect(one(span({ a: { 'session.id': 'eval:abc' } }), { scope: 'steward' }).spans[0]!.sessionId).toBe('eval:abc');
    expect(one(span({ a: { 'gen_ai.conversation.id': 'c-1' } })).spans[0]!.sessionId).toBe('c-1');
    const long = `eval:${'x'.repeat(295)}`;
    const emoji = `eval:${'😀'.repeat(295)}`;
    for (const raw of [long, emoji]) {
      const s = storedSession(raw, false);
      expect([...s]).toHaveLength(256);
      expect(s).toMatch(/~[0-9a-f]{16}$/);
    }
    expect(storedSession(`${long}a`, false)).not.toBe(storedSession(`${long}b`, false));
    expect(storedSession('x'.repeat(256), false)).toBe('x'.repeat(256));
  });
});

describe('usage and cost (D6, D7, §5.1 D7)', () => {
  const model = (a: Record<string, AttrValue>, scope = 'app') => one(span({ parentSpanId: '00000000000000a1', a: { 'gen_ai.operation.name': 'chat', 'gen_ai.response.model': 'gpt-x', ...a } }), { scope }).spans[0]!;
  const PRICES = new Map([['gpt-x', { inputPerMTok: 2, outputPerMTok: 8 }], ['acme/m2', { inputPerMTok: 1, outputPerMTok: 1 }]]);

  it('input includes cached tokens: uncached = input − cache read − cache write (GenAI or Steward names)', () => {
    const u = model({ 'gen_ai.usage.input_tokens': 100, 'gen_ai.usage.output_tokens': '7', 'gen_ai.usage.cache_read.input_tokens': 30, 'gen_ai.usage.cache_write.input_tokens': 10 }).usage!;
    expect([u.input, u.cacheRead, u.cacheWrite, u.output, u.budgeted]).toEqual([60, 30, 10, 7, false]);
    expect(model({ 'gen_ai.usage.input_tokens': 5, 'steward.usage.cache_read_tokens': 9 }).usage!.input).toBe(0);
  });

  it('no usage row for a cached response or without a model (counted)', () => {
    expect(model({ 'gen_ai.usage.input_tokens': 1, 'gen_ai.response.cached': true }).usage).toBeNull();
    const r = one(span({ a: { 'gen_ai.usage.input_tokens': 1 } }));
    expect([r.spans[0]!.usage, r.counts.usageNoModel]).toEqual([null, 1]);
  });

  it('table: exact model, then <provider>/<model>; an unknown model is NULL, never 0', () => {
    const u = model({ 'gen_ai.usage.input_tokens': 1_000_000, 'gen_ai.usage.output_tokens': 0 }).usage!;
    expect(priceUsage(u, PRICES)).toEqual({ usd: 2, priced: true });
    const p = model({ 'gen_ai.response.model': 'm2', 'gen_ai.provider.name': 'acme', 'gen_ai.usage.input_tokens': 1_000_000 }).usage!;
    expect(priceUsage(p, PRICES)).toEqual({ usd: 1, priced: true });
    const n = model({ 'gen_ai.response.model': 'nope', 'gen_ai.usage.input_tokens': 10 }).usage!;
    expect(priceUsage(n, PRICES)).toEqual({ usd: null, priced: false });
  });

  it('Steward scope keeps a valid steward.cost.usd (budgeted); a bad or huge one falls back to the table and is counted', () => {
    const keep = model({ 'gen_ai.usage.input_tokens': 1_000_000, 'steward.cost.usd': 0.0012, 'steward.cost.priced': true }, 'steward').usage!;
    expect([priceUsage(keep, PRICES).usd, keep.costFallback, keep.budgeted]).toEqual([0.0012, false, true]);
    for (const bad of [-0.0001, 'NaN', '0.5', KEPT_OTLP_COST_MAX + 0.01, 1e300] as AttrValue[]) {
      const u = model({ 'gen_ai.usage.input_tokens': 1_000_000, 'steward.cost.usd': bad, 'steward.cost.priced': true }, 'steward').usage!;
      expect([priceUsage(u, PRICES).usd, u.costFallback]).toEqual([2, true]);
    }
    expect(model({ 'gen_ai.usage.input_tokens': 1, 'steward.cost.usd': KEPT_OTLP_COST_MAX, 'steward.cost.priced': true }, 'steward').usage!.keptCost).toBe(KEPT_OTLP_COST_MAX);
    // another scope's steward.cost.usd is ignored (the scope name is the only Steward marker; any app can claim it)
    const other = model({ 'gen_ai.usage.input_tokens': 1_000_000, 'steward.cost.usd': 0.0012, 'steward.cost.priced': true }).usage!;
    expect([priceUsage(other, PRICES).usd, other.costFallback]).toEqual([2, false]);
    // priced=false from Steward: stored unpriced like the native copy (never the table), not a fallback
    const unp = model({ 'gen_ai.usage.input_tokens': 1_000_000, 'steward.cost.priced': false }, 'steward').usage!;
    expect([priceUsage(unp, PRICES), unp.costFallback]).toEqual([{ usd: null, priced: false }, false]);
    // another scope saying priced=false is priced by the table
    expect(priceUsage(model({ 'gen_ai.usage.input_tokens': 1_000_000, 'steward.cost.priced': false }).usage!, PRICES).usd).toBe(2);
    expect([isKeptOtlpCost(Number.POSITIVE_INFINITY), isKeptOtlpCost(Number.NaN), isKeptOtlpCost(-0)]).toEqual([false, false, true]);
  });
});

describe('attributes and content (D8, D9)', () => {
  it('keeps only the allow-list; drops url.full, db.query.text, headers, exception.message, unknown keys and _ref twins', () => {
    const m = one(span({ statusCode: 2, exceptionType: 'TimeoutError', a: {
      'http.request.method': 'GET', 'url.full': 'https://x/?token=abc', 'db.query.text': 'select 1', 'http.request.header.authorization': 'Bearer x',
      'exception.message': 'boom', 'my.custom': 1, 'gen_ai.input.messages_ref': 'https://x', 'gen_ai.response.finish_reasons': ['stop'],
    } })).spans[0]!;
    expect(m.attrs).toEqual({ 'http.request.method': 'GET', 'gen_ai.response.finish_reasons': ['stop'], 'exception.type': 'TimeoutError', 'service.name': 'svc', source: 'otlp', otlp: { droppedAttributes: 6, truncatedValues: 0 } });
    expect(['gen_ai.input.messages', 'gen_ai.prompt.0.content', 'gen_ai.completion'].map(classify)).toEqual(['content', 'content', 'content']);
    expect(['steward.project.id', 'url.query', 'gen_ai.output.messages_ref'].map(classify)).toEqual(['drop', 'drop', 'drop']);
  });

  it('a kept string with a built-in secret is replaced; longer than 4 KiB is cut with … and counted', () => {
    const m = one(span({ a: { 'server.address': 'sk-ant-api03-' + 'A'.repeat(90), 'http.route': 'r'.repeat(5_000) } })).spans[0]!;
    expect(m.attrs['server.address']).toMatch(/^\[redacted:/);
    expect(Buffer.byteLength(m.attrs['http.route'] as string)).toBeLessThanOrEqual(4_096);
    expect((m.attrs['http.route'] as string).endsWith('…')).toBe(true);
    expect(m.attrs['otlp']).toEqual({ droppedAttributes: 0, truncatedValues: 1 });
  });

  it('content attributes never reach attrs; structured values are flattened to JSON text', () => {
    const m = one(span({ a: { 'gen_ai.input.messages': [{ role: 'user', parts: [{ type: 'text', content: 'hi' }] }] as unknown as AttrValue, 'gen_ai.output.messages': 'answer' } })).spans[0]!;
    expect(m.content).toEqual([
      { kind: 'gen_ai.input.messages', seq: 0, text: '[{"role":"user","parts":[{"type":"text","content":"hi"}]}]' },
      { kind: 'gen_ai.output.messages', seq: 1, text: 'answer' },
    ]);
    expect(JSON.stringify(m.attrs)).not.toContain('hi');
  });
});
