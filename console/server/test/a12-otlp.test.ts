/** A12 (phase-9 plan §3 item 1; design §Acceptance A12): payloads recorded from the official OpenTelemetry JS SDK
 *  exporters (`contracts/otlp/v1/`, see its README) — JSON and protobuf, each plain and gzip — go through the real
 *  `/otlp/v1/traces` route. Every encoding stores the same rows, equal to the expected rows (count and per-row hash);
 *  usage and cost are as expected (a priced model → its cost; an unknown model → NULL, never 0; Steward's own span →
 *  Steward's cost); the prompt (content switch off), an attribute outside the allow-list and the status message are
 *  not stored; a gzip body over the cap after decompression → 413 with a `google.rpc.Status` body, nothing stored. */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { setPrice } from '../src/prices/store.ts';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const DIR = new URL('../../../contracts/otlp/v1/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', DIR), 'utf8')) as { requests: { file: string; contentType: string; contentEncoding: string | null }[] };
const recorded = JSON.parse(readFileSync(new URL('traces.json', DIR), 'utf8')) as { resourceSpans: { scopeSpans: { scope: { name: string }; spans: { name: string; spanId: string; traceId: string; parentSpanId?: string }[] }[] }[] };
const spansOf = recorded.resourceSpans.flatMap((r) => r.scopeSpans.flatMap((s) => s.spans.map((x) => ({ ...x, scope: s.scope.name }))));
const id = (scope: string, name: string) => spansOf.find((x) => x.scope === scope && x.name === name)!;

const ROOT = id('checkout-api', 'POST /chat');
const CHAT = id('checkout-api', 'chat gpt-4o-mini');
const TOOL = id('checkout-api', 'execute_tool track_parcel');
const UNKNOWN = id('checkout-api', 'chat acme-unknown-1');
const FAIL = id('checkout-api', 'GET payments');
const ORPHAN = id('checkout-api', 'consume parcel.events');
const RUN = id('steward', 'invoke_agent support-bot');
const SCHAT = id('steward', 'chat gpt-4o-mini');

type Row = { span_id: string; trace_id: string; parent_span_id: string | null; run_id: string; kind: string; name: string; status: string; error_code: string | null; session_id: string | null; agent_id: string | null };
const row = (s: { spanId: string; traceId: string; parentSpanId?: string; name: string }, o: Partial<Row>): Row => ({
  span_id: s.spanId, trace_id: s.traceId, parent_span_id: s.parentSpanId ?? null, run_id: ROOT.spanId, kind: 'span', name: s.name, status: 'ok', error_code: null, session_id: null, agent_id: null, ...o,
});
const EXPECTED: Row[] = [
  row(ROOT, { kind: 'run', session_id: 'sess-42' }),
  row(CHAT, { kind: 'model', agent_id: 'support-bot' }),
  row(TOOL, { kind: 'tool' }),
  row(UNKNOWN, { kind: 'model' }),
  row(FAIL, { status: 'error', error_code: 'TimeoutError' }),
  row(ORPHAN, { run_id: `otlp:${ORPHAN.traceId}` }),
  row(RUN, { kind: 'run', run_id: RUN.spanId, agent_id: 'support-bot' }),
  row(SCHAT, { kind: 'model', run_id: RUN.spanId }),
].sort((a, b) => a.span_id.localeCompare(b.span_id));
const hash = (r: Row): string => createHash('sha256').update(JSON.stringify(r)).digest('hex');

describeDb('A12: official OpenTelemetry JS exporter payloads', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => {
    await truncateAll(t.pool);
    key = (await seedKey(t.pool, 'pa')).key;
    await setPrice(t.pool, 'gpt-4o-mini', { inputPerMTok: 0.15, outputPerMTok: 0.6, cacheReadPerMTok: 0.075 }, { userId: null, label: 'Ana' });
  });

  const stored = async () => ({
    spans: (await t.pool.query<Row>(`SELECT span_id, trace_id, parent_span_id, run_id, kind, name, status, error_code, session_id, agent_id FROM spans ORDER BY span_id`)).rows,
    usage: (await t.pool.query(`SELECT span_id, run_id, model, input_tokens::int AS input, cache_read_tokens::int AS cache_read, output_tokens::int AS output, cost_usd::text AS cost, priced, budgeted FROM usage ORDER BY span_id`)).rows,
    attrs: (await t.pool.query(`SELECT string_agg(attrs::text, ' ') AS a FROM spans`)).rows[0].a as string,
    content: Number((await t.pool.query(`SELECT count(*) AS n FROM content`)).rows[0].n),
  });

  it.each(manifest.requests.map((r) => [r.file, r] as const))('%s: rows, usage and cost as expected', async (_file, r) => {
    const body = readFileSync(new URL(r.file, DIR));
    const res = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', payload: body, headers: {
      'content-type': r.contentType, ...(r.contentEncoding ? { 'content-encoding': r.contentEncoding } : {}), authorization: `Bearer ${key}`,
    } });
    expect(res.statusCode).toBe(200);
    const s = await stored();
    expect(s.spans.length).toBe(8);
    expect(s.spans.map(hash)).toEqual(EXPECTED.map(hash));
    expect(s.spans).toEqual(EXPECTED);
    const usage = Object.fromEntries(s.usage.map((u) => [u.span_id, u]));
    // 1,200 input tokens include 200 cache reads: 1,000 × 0.15 + 200 × 0.075 + 300 × 0.6 per million = 0.000345
    expect(usage[CHAT.spanId]).toMatchObject({ run_id: ROOT.spanId, model: 'gpt-4o-mini', input: 1000, cache_read: 200, output: 300, priced: true, budgeted: false });
    expect(Number(usage[CHAT.spanId].cost)).toBeCloseTo(0.000345, 12);
    expect(usage[UNKNOWN.spanId]).toMatchObject({ model: 'acme-unknown-1', cost: null, priced: false, budgeted: false });
    expect(usage[SCHAT.spanId]).toMatchObject({ run_id: RUN.spanId, cost: '0.0012', priced: true, budgeted: true });
    expect(s.usage.length).toBe(3);
    expect(s.content).toBe(0);
    for (const secret of ['parcel 4242', 'someone@example.com', 'declined after 30 s']) expect(s.attrs).not.toContain(secret);
  });

  it('the decompressed-size cap: a gzip body under the cap that inflates over it → 413 Status, nothing stored', async () => {
    const big = JSON.parse(readFileSync(new URL('traces.json', DIR), 'utf8'));
    big.resourceSpans[0].scopeSpans[0].spans[0].attributes.push({ key: 'app.padding', value: { stringValue: 'x'.repeat(5 * 1024 * 1024) } });
    const gz = gzipSync(Buffer.from(JSON.stringify(big)));
    expect(gz.length).toBeLessThan(64 * 1024);
    const res = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', payload: gz, headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', authorization: `Bearer ${key}` } });
    expect(res.statusCode).toBe(413);
    expect(JSON.parse(res.body)).toMatchObject({ code: expect.any(Number), message: expect.any(String) });
    expect(Number((await t.pool.query(`SELECT count(*) AS n FROM spans`)).rows[0].n)).toBe(0);
  });
});
