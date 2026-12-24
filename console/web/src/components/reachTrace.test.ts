/** Stage 9.4, S3 and S4 (screen contract §21.4, §21.5; sketch reach.js:99-146): the OTLP run row (service.name + the
 *  OTLP tag, cost unknown "—" with the model in its title, the "+N" title), the trace's labels and kind words for OTLP
 *  spans, and the OTLP span detail (exception and unpriced callouts, the admin's price link, the drawn fields, the
 *  attributes and the dropped line). */
import { describe, expect, it } from 'vitest';
import { mount, RouterLinkStub } from '@vue/test-utils';
import type { RunRow, SpanRow } from '@/api/types';
import { droppedLine, kindWord, otlpAttrs, spanLabel, unpricedTitle } from '@/trace';
import RunRowCells from './RunRowCells.vue';
import SpanDetail from './SpanDetail.vue';
import { mountApp } from './testMount';

const now = new Date().toISOString();
const run = (o: Partial<RunRow> = {}): RunRow => ({
  runId: '4bf92f3577b34da6', traceId: 'ab'.repeat(16), parentSpanId: null, name: 'POST /v1/answer', parentRunId: null, status: 'ok', errorCode: null, agentId: null, agentVersion: null, sessionId: null,
  startedAt: now, endedAt: now, receivedAt: now, durationMs: 6_180, hops: null, source: 'otlp', serviceName: 'kb-answerer', modelCalls: 2, toolCalls: 1, tokens: 5_648, costUsd: 0.0016, unpricedCalls: 1,
  unpricedModel: 'llama-3.3-70b-instruct', current: null, ...o,
} as RunRow);
const span = (o: Partial<SpanRow> = {}): SpanRow => ({
  spanId: 'b6c7d8e9f0a1c23d', parentSpanId: '4bf92f3577b34da6', runId: '4bf92f3577b34da6', kind: 'model', name: 'chat llama-3.3-70b-instruct', status: 'ok', errorCode: null,
  startedAt: '2026-12-24T10:00:00.000Z', endedAt: '2026-12-24T10:00:02.140Z', receivedAt: now, agentId: null, agentVersion: null, sessionId: null,
  attrs: { source: 'otlp', 'service.name': 'kb-answerer', 'gen_ai.operation.name': 'chat', otlp: { droppedAttributes: 4, truncatedValues: 0 } },
  usage: { provider: 'groq', modelId: null, model: 'llama-3.3-70b-instruct', inputTokens: 1_840, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 212, costUsd: null, priced: false },
  otlp: { droppedAttributes: 4, truncatedValues: 0, nestedTooDeep: 0 }, ...o,
} as SpanRow);

describe('S3 OTLP run row', () => {
  const cells = (r: RunRow) => mount({ components: { RunRowCells }, props: ['r'], template: '<table><tbody><tr><RunRowCells :run="r" /></tr></tbody></table>' }, { props: { r }, global: { stubs: { RouterLink: RouterLinkStub } } });
  it('Agent cell: service.name (title "service.name: …") and the OTLP tag; a Steward run is unchanged', () => {
    const w = cells(run());
    const a = w.find('.c-agent');
    expect(a.find('.trunc').text()).toBe('kb-answerer');
    expect(a.find('.trunc').attributes('title')).toBe('service.name: kb-answerer');
    expect(a.find('[data-otlp-tag]').text()).toBe('OTLP');
    expect(a.find('[data-otlp-tag]').attributes('title')).toBe('Sent with OpenTelemetry (OTLP)');
    expect(cells(run({ source: 'steward', serviceName: null, agentId: 'support-agent' })).find('.c-agent').text()).toBe('support-agent');
  });
  it('cost: no call priced → "—" titled with the model; some unpriced → the "+N" titled with the model', () => {
    const none = cells(run({ costUsd: null, unpricedCalls: 2 })).find('[data-cost-unknown]');
    expect([none.text(), none.attributes('title')]).toEqual(['—', 'cost unknown: no price for llama-3.3-70b-instruct']);
    const some = cells(run()).find('.c-cost .unpriced-plus');
    expect(some.attributes('title')).toBe('cost unknown: no price for llama-3.3-70b-instruct (1 call not included)');
  });
});

describe('S4 pure parts', () => {
  it('labels, kind words, attributes, dropped line, unpriced title', () => {
    expect(spanLabel(span())).toBe('llama-3.3-70b-instruct');
    expect(spanLabel(span({ kind: 'tool', usage: null, attrs: { source: 'otlp', 'gen_ai.tool.name': 'kb_search' } }))).toBe('kb_search');
    expect(spanLabel(span({ kind: 'span', usage: null, name: 'SELECT articles' }))).toBe('SELECT articles');
    expect(kindWord(span({ kind: 'span' }), false)).toBe('span (OpenTelemetry)');
    expect(kindWord(span({ kind: 'run' }), false)).toBe('run (root span)');
    expect(kindWord(span({ kind: 'run', attrs: {} }), false)).toBe('run');
    expect(otlpAttrs(span())).toEqual([['service.name', 'kb-answerer'], ['gen_ai.operation.name', 'chat']]);
    expect(droppedLine(span())).toBe('4 attributes dropped (not on the allow-list)');
    expect(droppedLine(span({ otlp: { droppedAttributes: 0, truncatedValues: 0, nestedTooDeep: 1 } }))).toBe('1 attribute dropped: nested too deep (over 32 levels)');
    expect(droppedLine(span({ otlp: { droppedAttributes: 1, truncatedValues: 0, nestedTooDeep: 1 } }))).toBe('1 attribute dropped (not on the allow-list) · 1 attribute dropped: nested too deep (over 32 levels)');
    expect(droppedLine(span({ otlp: undefined }))).toBeNull();
    expect(unpricedTitle('gpt-x')).toBe('cost unknown: no price for gpt-x');
  });
});

describe('S4 OTLP span detail', () => {
  const m = async (s: SpanRow, isAdmin = true) => (await mountApp(SpanDetail, { props: { span: s, spans: [s], traceId: 'ab'.repeat(16), projectId: 'support-bot', isAdmin } })).w;
  it('unpriced model span: the warning, the admin link to the prices page, the drawn fields, attributes, the dropped line', async () => {
    const w = await m(span());
    const c = w.find('[data-callout=unpriced]');
    expect(c.find('strong').text()).toBe('Cost unknown: no price for llama-3.3-70b-instruct');
    expect(c.text()).toContain('Calls are priced when they arrive. A price added now applies to new spans only.');
    const link = c.find('[data-action=add-price]');
    expect(link.text()).toBe('Add a price for llama-3.3-70b-instruct');
    expect(link.attributes('href')).toBe('/admin/prices?add=llama-3.3-70b-instruct');
    expect(w.findAll('[data-otlp-detail] > dl.kvs:not([data-otlp-attrs]) > .kv dt').map((d) => d.text())).toEqual(['Kind', 'Name', 'Span id', 'Duration', 'Model', 'Input tokens', 'Output tokens', 'Cost']);
    expect(w.findAll('[data-otlp-detail] > dl.kvs:not([data-otlp-attrs]) > .kv dd').map((d) => d.text())).toEqual(['model call', 'chat llama-3.3-70b-instruct', 'b6c7d8e9f0a1c23d', '2.14 s', 'llama-3.3-70b-instruct (groq)', '1,840 uncached · 0 cache read', '212', '—']);
    expect(w.find('h3').text()).toBe('Attributes');
    expect(w.findAll('[data-otlp-attrs] dt').map((d) => d.text())).toEqual(['service.name', 'gen_ai.operation.name']);
    expect(w.find('[data-otlp-dropped]').text()).toBe('4 attributes dropped (not on the allow-list)');
    const mem = await m(span(), false);
    expect(mem.find('[data-action=add-price]').exists()).toBe(false);
  });
  it('exception span: the danger callout with exception.type only', async () => {
    const s = span({ spanId: 'c1d2e3f4a5b60718', kind: 'span', name: 'GET kb', status: 'error', errorCode: 'TimeoutError', usage: null, otlp: undefined, attrs: { source: 'otlp', 'exception.type': 'TimeoutError' } });
    const w = await m(s);
    const c = w.find('[data-callout=error]');
    expect(c.find('strong').text()).toBe('TimeoutError');
    expect(c.find('p').text()).toBe('exception.type only: the exception message and stack trace are not stored (they can hold secrets).');
    expect(w.findAll('[data-otlp-detail] .kv dd')[0]!.text()).toBe('span (OpenTelemetry)');
    expect(w.find('[data-otlp-dropped]').exists()).toBe(false);
  });
});
