/** Stage 9.4 (phase-9 §21.11 gaps 4–7): what the reach screens read about OTLP runs, through the real `/otlp` route
 *  and the released read routes:
 *  - runs list and trace header: `source` ('otlp' for a root sent with OpenTelemetry, 'steward' otherwise) and
 *    `serviceName` (the root's resource `service.name`; null for Steward runs);
 *  - the project read's `serviceNames` (S1), most recent first;
 *  - a span's typed loss counts (`otlp`: dropped, truncated, nested too deep), only on OTLP spans that lost something;
 *  - the trace's `spanTotal`, read by the subtree statement through `spans_trace`. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_OTLP } from '../src/config.ts';
import { RunsResponse, TraceResponse } from '../src/read/schemas.ts';
import { SUBTREE_COUNTS_SQL } from '../src/read/trace.ts';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
type V = { stringValue: string } | { intValue: number } | { kvlistValue: { values: { key: string; value: V }[] } };
const deep = (n: number): V => (n <= 1 ? { stringValue: 'x' } : { kvlistValue: { values: [{ key: 'k', value: deep(n - 1) }] } });

describeDb('OTLP reads: source, service name, loss counts, span total', () => {
  let db: TestDb;
  let t: TestApp;
  let key: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false, otlp: DEFAULT_OTLP }, { ingestBucket: noLimit() });
    key = (await seedKey(t.pool, 'po')).key;
  }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  const send = async (service: string, trace: string, spans: { id: string; parent?: string; ago: number; attrs?: { key: string; value: V }[] }[]): Promise<void> => {
    const r = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      payload: JSON.stringify({ resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: service } }] }, scopeSpans: [{ scope: { name: 'app' }, spans: spans.map((s) => ({
        traceId: trace, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: 'POST /v1/answer', startTimeUnixNano: ns(s.ago), endTimeUnixNano: ns(s.ago - 500), attributes: s.attrs ?? [],
      })) }] }] }) });
    expect(r.statusCode).toBe(200);
  };

  it('runs, trace, project read', async () => {
    await send('old-svc', 'a1'.repeat(16), [{ id: '00000000000000a1', ago: 60_000 }]);
    await send('kb-answerer', 'b1'.repeat(16), [
      { id: '00000000000000b1', ago: 5_000 },
      { id: '00000000000000b2', parent: '00000000000000b1', ago: 4_000, attrs: [
        { key: 'http.request.method', value: { stringValue: 'POST' } },
        { key: 'my.private.attr', value: { stringValue: 'not on the allow-list' } },
        { key: 'deep.one', value: deep(40) },
      ] },
    ]);
    // a Steward run (no attrs.source)
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at, ended_at, attrs)
      VALUES ('po', '00000000000000c1', '${'c1'.repeat(16)}', '00000000000000c1', 'run', 'agent.run', 'ok', now() - interval '2 seconds', now(), '{"hops": 1, "service.name": "steward-attr"}')`);
    // ^ a Steward run whose attrs happen to hold a `service.name` key: serviceName stays null (OTLP runs only)

    const runs = RunsResponse.parse((await call(t.app, 'GET', '/api/projects/po/runs?limit=10')).json());
    // 9.4 (S3): the first unpriced model of a run, null when none
    expect(runs.runs.map((r) => r.unpricedModel)).toEqual([null, null, null]);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, budgeted)
      VALUES ('po', 'u1', '${'b1'.repeat(16)}', '00000000000000b1', 'qwen3-32b', 1, 0, 0, 1, NULL, false, now(), false),
             ('po', 'u2', '${'b1'.repeat(16)}', '00000000000000b1', 'llama-3.3-70b-instruct', 1, 0, 0, 1, NULL, false, now(), false),
             ('po', 'u3', '${'b1'.repeat(16)}', '00000000000000b1', 'gpt-4o', 1, 0, 0, 1, 0.01, true, now(), false)`);
    const runs2 = RunsResponse.parse((await call(t.app, 'GET', '/api/projects/po/runs?limit=10')).json());
    expect(runs2.runs.map((r) => [r.unpricedModel, r.unpricedCalls])).toEqual([[null, 0], ['llama-3.3-70b-instruct', 2], [null, 0]]);
    expect(runs.runs.map((r) => [r.runId, r.source, r.serviceName])).toEqual([
      ['00000000000000c1', 'steward', null], ['00000000000000b1', 'otlp', 'kb-answerer'], ['00000000000000a1', 'otlp', 'old-svc'],
    ]);

    const tr = TraceResponse.parse((await call(t.app, 'GET', '/api/projects/po/runs/00000000000000b1/trace')).json());
    expect([tr.run.source, tr.run.serviceName, tr.spanTotal, tr.truncated]).toEqual(['otlp', 'kb-answerer', 2, false]);
    const child = tr.spans.find((s) => s.spanId === '00000000000000b2')!;
    expect(child.otlp).toEqual({ droppedAttributes: 1, truncatedValues: 0, nestedTooDeep: 1 });
    expect(tr.spans.find((s) => s.spanId === '00000000000000b1')!.otlp).toBeUndefined(); // nothing lost
    expect(JSON.stringify(tr)).not.toContain('not on the allow-list');

    const sw = TraceResponse.parse((await call(t.app, 'GET', '/api/projects/po/runs/00000000000000c1/trace')).json());
    expect([sw.run.source, sw.run.serviceName, sw.spanTotal]).toEqual(['steward', null, 1]);

    expect((await call(t.app, 'GET', '/api/projects/po/otlp')).json().serviceNames).toEqual(['kb-answerer', 'old-svc']);
    // the batch counter still counts the too-deep attribute (System, S1 "attrsTooDeepToday")
    expect((await call(t.app, 'GET', '/api/projects/po/otlp')).json().attrsTooDeepToday).toBe(1);
  });

  it('the subtree count reads spans through spans_trace (no sequential scan of spans)', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('other', 'Other')`);
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at)
      SELECT CASE WHEN g % 10 = 0 THEN 'po' ELSE 'other' END, 'f' || g, 't' || (g % 2000), NULL, 'r' || (g % 2000), 'span', 'op', 'ok', now(), now() FROM generate_series(1, 60000) g`);
    await t.pool.query('ANALYZE spans');
    const r = await t.pool.query(`EXPLAIN (FORMAT JSON) ${SUBTREE_COUNTS_SQL}`, ['po', 't10', ['r10']]);
    const plan = JSON.stringify(r.rows[0]['QUERY PLAN']);
    expect(plan).toContain('spans_trace');
    expect(plan).not.toContain('Seq Scan');
  });
});
