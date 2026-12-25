/** Trace of one run (phase-3 plan §9.2 done-when 2, M2): the run's subtree, never the first N spans of its trace id. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { RunsResponse, TraceResponse } from '../src/read/schemas.ts';
import { expected, readFixture, type Expected, type ReadFixture } from './helpers/read-fixture.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('read: trace', () => {
  let db: TestDb;
  let f: ReadFixture;
  let x: Expected;
  beforeAll(async () => {
    db = await createTestDb();
    f = await readFixture(db);
    x = expected(f.events, f.now.getTime(), f.receivedAt);
  });
  afterAll(async () => { await f.close(); await db.drop(); });

  const trace = async (runId: string, project = f.projectId): Promise<TraceResponse> => {
    const r = await f.get(`/api/projects/${project}/runs/${runId}/trace`);
    expect(r.statusCode, r.body).toBe(200);
    return TraceResponse.parse(r.json());
  };
  const spanIdsOf = (runIds: string[]): string[] => [...x.spans.values()].filter((s) => runIds.includes(s.runId)).map((s) => s.spanId).sort();

  it('a parent run: its own spans and its sub-runs\'; header numbers equal the runs-list row', async () => {
    const parent = x.runs.find((r) => r.topLevel && x.runs.some((c) => c.parentRunId === r.spanId))!;
    const t = await trace(parent.spanId);
    expect(t.spans.map((s) => s.spanId).sort()).toEqual(spanIdsOf(x.subtreeIds(parent.spanId)));
    expect(t.truncated).toBe(false);
    expect(t.spanTotal).toBe(t.spans.length); // 9.4 (§21.11 gap 6)
    const list = RunsResponse.parse((await f.get(`/api/projects/${f.projectId}/runs?limit=100`)).json());
    expect(t.run).toEqual(list.runs.find((r) => r.runId === parent.spanId));
    // ordered by start time
    const starts = t.spans.map((s) => s.startedAt);
    expect([...starts].sort()).toEqual(starts);
  });

  it('a child run: only its subtree, its parentRunId set', async () => {
    const child = x.runs.find((r) => r.parentRunId !== null)!;
    const t = await trace(child.spanId);
    expect(t.spans.map((s) => s.spanId).sort()).toEqual(spanIdsOf([child.spanId]));
    expect(t.run.parentRunId).toBe(child.parentRunId);
  });

  it('a workflow stage: only that stage (the workflow span and the other stages stay out)', async () => {
    const stage = x.runs.find((r) => r.agentId === 'author')!;
    const t = await trace(stage.spanId);
    expect(t.spans.map((s) => s.spanId).sort()).toEqual(spanIdsOf([stage.spanId]));
    expect(t.spans.some((s) => s.kind === 'workflow')).toBe(false);
    expect(t.run.parentRunId).toBeNull();
  });

  it('unpriced model spans have usage.costUsd null and priced false; priced ones carry the cost', async () => {
    const unpricedRun = x.usage.find((u) => u.costUsd === null)!.runId;
    const t = await trace(unpricedRun);
    const models = t.spans.filter((s) => s.kind === 'model');
    expect(models.length).toBeGreaterThan(0);
    for (const m of models) expect(m.usage).toMatchObject({ costUsd: null, priced: false });
    expect(t.run.costUsd).toBeNull();
    const pricedRun = x.usage.find((u) => u.costUsd !== null)!.runId;
    const p = await trace(pricedRun);
    expect(p.spans.filter((s) => s.kind === 'model').every((m) => m.usage!.priced && m.usage!.costUsd !== null)).toBe(true);
  });

  it('a budget-denied model span serves the deny note as the SDK sent it, `budget` included (SDK 0.16.0; no server change)', async () => {
    const sent = f.events.find((e) => e.type === 'model.end' && e['errorCode'] === 'BUDGET_EXCEEDED')!;
    expect(sent, 'the read fixture holds denied.jsonl\'s budget-guard run').toBeDefined();
    const note = (sent['decisions'] as Array<Record<string, unknown>>)[0]!;
    expect(note['budget']).toEqual({ state: 'hard', spentUsd: 60.018204, softUsd: 40, hardUsd: 60, periodEnd: '2026-02-01T00:00:00.000Z' });
    const t = await trace(sent.runId as string);
    const span = t.spans.find((s) => s.spanId === sent.spanId)!;
    expect([span.kind, span.status, span.errorCode]).toEqual(['model', 'denied', 'BUDGET_EXCEEDED']);
    expect(span.attrs['decisions']).toEqual([note]);
  });

  it('open spans carry the run\'s derived status (running, abandoned)', async () => {
    for (const want of ['running', 'abandoned']) {
      const run = x.runs.find((r) => r.topLevel && r.derived === want)!;
      const t = await trace(run.spanId);
      expect(t.run.status).toBe(want);
      expect(t.spans.map((s) => s.status)).toEqual([want, want]);
      if (want === 'running') expect(t.run.current).toMatchObject({ kind: 'model', label: 'mock-model' });
    }
  });

  it('an unknown run id, or a span id that is not a run → 404', async () => {
    expect((await f.get(`/api/projects/${f.projectId}/runs/ffffffffffffffff/trace`)).statusCode).toBe(404);
    const model = [...x.spans.values()].find((s) => s.kind === 'model')!;
    expect((await f.get(`/api/projects/${f.projectId}/runs/${model.spanId}/trace`)).statusCode).toBe(404);
  });

  it('M2: one trace id with 6,000 spans; the requested run starts last and its trace holds all its own spans and no other run\'s', async () => {
    await f.pool.query(`INSERT INTO projects (id, name) VALUES ('big', 'big')`);
    // 600 other runs × 10 spans, then the requested run (1 run span + 9 model spans), all in trace T
    await f.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at)
      SELECT 'big', 'o' || r || '_' || k, 'T', CASE WHEN k = 0 THEN NULL ELSE 'o' || r || '_0' END, 'o' || r || '_0',
             CASE WHEN k = 0 THEN 'run' ELSE 'model' END, CASE WHEN k = 0 THEN 'agent.run' ELSE 'model.call' END, 'ok',
             now() - interval '1 hour' + (r * 10 + k) * interval '1 millisecond', now()
        FROM generate_series(0, 599) r, generate_series(0, 9) k`);
    await f.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at)
      SELECT 'big', 'me_' || k, 'T', CASE WHEN k = 0 THEN NULL ELSE 'me_0' END, 'me_0', CASE WHEN k = 0 THEN 'run' ELSE 'model' END,
             CASE WHEN k = 0 THEN 'agent.run' ELSE 'model.call' END, 'ok', now() + k * interval '1 millisecond', now() + interval '1 second'
        FROM generate_series(0, 9) k`);
    expect((await f.pool.query(`SELECT count(*)::int AS n FROM spans WHERE project_id = 'big' AND trace_id = 'T'`)).rows[0].n).toBe(6010);
    const t = await trace('me_0', 'big');
    expect(t.spans.map((s) => s.spanId).sort()).toEqual(Array.from({ length: 10 }, (_, k) => `me_${k}`).sort());
    expect(t.truncated).toBe(false);
    expect(t.run.modelCalls).toBe(9);
    const other = await trace('o5_0', 'big');
    expect(other.spans).toHaveLength(10);
    expect(other.spans.every((s) => s.runId === 'o5_0')).toBe(true);
  });

  it('a subtree over 5,000 spans: the first 5,000 by start and truncated; header numbers still cover all of it', async () => {
    await f.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, ended_at)
      SELECT 'big', 'w_' || k, 'W', CASE WHEN k = 0 THEN NULL ELSE 'w_0' END, 'w_0', CASE WHEN k = 0 THEN 'run' ELSE 'tool' END,
             CASE WHEN k = 0 THEN 'agent.run' ELSE 'tool.call' END, 'ok', now() + k * interval '1 millisecond', now() + interval '10 seconds'
        FROM generate_series(0, 5100) k`);
    const t = await trace('w_0', 'big');
    expect(t.spans).toHaveLength(5000);
    expect(t.truncated).toBe(true);
    expect(t.run.toolCalls).toBe(5100);
    expect(t.spanTotal).toBe(5101); // 9.4 (§21.11 gap 6): S4's "This trace has 5,101 spans; the first 5,000 are shown." 
  });
});
