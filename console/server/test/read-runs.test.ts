/** Runs list (phase-3 plan §9.2 done-when 1, D1, P1–P6, H1) on the shared fixture: top-level finished runs newest first
 *  with derived status and subtree numbers, keyset pages both ways, the running group, filters, cursor refusals. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunsResponse, type RunRow } from '../src/read/schemas.ts';
import { expected, instance, iso, post, readFixture, type Expected, type ReadFixture } from './helpers/read-fixture.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('read: runs list', () => {
  let db: TestDb;
  let f: ReadFixture;
  let x: Expected;
  beforeAll(async () => {
    db = await createTestDb();
    f = await readFixture(db);
    x = expected(f.events, f.now.getTime(), f.receivedAt);
  });
  afterAll(async () => { await f.close(); await db.drop(); });

  const runs = async (q = ''): Promise<RunsResponse> => {
    const r = await f.get(`/api/projects/${f.projectId}/runs${q}`);
    expect(r.statusCode, r.body).toBe(200);
    return RunsResponse.parse(r.json());
  };
  const finished = (): Expected['runs'] => x.runs.filter((r) => r.topLevel && r.derived !== 'running')
    .sort((a, b) => b.startedAt - a.startedAt || (a.spanId < b.spanId ? -1 : 1));

  it('the fixture has 31 top-level runs over 40 days (30 + the 5.1 budget-denied run): 29 finished, 2 abandoned among them, 2 running', () => {
    expect(x.runs.filter((r) => r.topLevel)).toHaveLength(31);
    expect(finished()).toHaveLength(29);
    expect(finished().filter((r) => r.derived === 'abandoned')).toHaveLength(2);
    expect(x.runs.filter((r) => r.topLevel && r.derived === 'running')).toHaveLength(2);
  });

  it('page 1: top-level finished runs newest first, derived status, subtree numbers equal the independent fold', async () => {
    const p = await runs('?limit=100');
    const want = finished();
    expect(p.runs.map((r) => r.runId)).toEqual(want.map((r) => r.spanId));
    expect(p.runs.some((r) => r.status === 'running')).toBe(false);
    for (const [k, r] of p.runs.entries()) {
      const w = want[k]!;
      expect(r.status, r.runId).toBe(w.derived);
      expect(r.startedAt).toBe(iso(w.startedAt));
      expect({ modelCalls: r.modelCalls, toolCalls: r.toolCalls, tokens: r.tokens, costUsd: r.costUsd, unpricedCalls: r.unpricedCalls }, r.runId).toEqual(x.subtree(w.spanId));
      expect(r.parentRunId).toBeNull();
      expect(r.current).toBeNull();
    }
    expect(p.next).toBeNull();
    expect(p.prev).toBeNull();
  });

  it('the spawn parent row carries its two children\'s numbers (subtree, not own)', async () => {
    const parent = x.runs.find((r) => r.topLevel && x.runs.some((c) => c.parentRunId === r.spanId))!;
    expect(x.subtree(parent.spanId).modelCalls).toBeGreaterThan(x.own(parent.spanId).modelCalls);
    const row = (await runs('?limit=100')).runs.find((r) => r.runId === parent.spanId)!;
    expect(row.modelCalls).toBe(x.subtree(parent.spanId).modelCalls);
    expect(row.tokens).toBe(x.subtree(parent.spanId).tokens);
  });

  it('walking Older with limit 7 visits every finished top-level run once; Newer walks back through the same pages', async () => {
    const pages: RunsResponse[] = [await runs('?limit=7')];
    while (pages.at(-1)!.next) pages.push(await runs(`?limit=7&cursor=${pages.at(-1)!.next}`));
    expect(pages.length).toBe(Math.ceil(finished().length / 7));
    const ids = pages.flatMap((p) => p.runs.map((r) => r.runId));
    expect(ids).toEqual(finished().map((r) => r.spanId));
    expect(pages.slice(1).every((p) => p.running === null && p.runningTotal === null)).toBe(true);
    // back: from the last page, Newer until there is none
    let cur = pages.at(-1)!;
    for (let k = pages.length - 2; k >= 0; k--) {
      expect(cur.prev, `page ${k + 1}`).not.toBeNull();
      cur = await runs(`?limit=7&cursor=${cur.prev}`);
      expect(cur.runs.map((r) => r.runId)).toEqual(pages[k]!.runs.map((r) => r.runId));
    }
    expect(cur.prev).toBeNull();
  });

  it('the running group: exactly the open runs received in the last 24 h (one from an app 30 h behind), not narrowed by filters, with the current step', async () => {
    const want = x.runs.filter((r) => r.topLevel && r.derived === 'running').map((r) => r.spanId).sort();
    const p = await runs();
    expect(p.running!.map((r) => r.runId).sort()).toEqual(want);
    expect(p.runningTotal).toBe(2);
    expect(p.running!.every((r) => r.status === 'running' && r.current?.kind === 'model' && r.current.label === 'mock-model' && r.endedAt === null && r.durationMs === null)).toBe(true);
    const filtered = await runs('?agent=nobody&status=ok');
    expect(filtered.runs).toEqual([]);
    expect(filtered.running!.map((r) => r.runId).sort()).toEqual(want);
  });

  it('status, agent and q filters each return only matching rows', async () => {
    for (const st of ['ok', 'error', 'aborted', 'abandoned']) {
      const p = await runs(`?status=${st}&limit=100`);
      expect(p.runs.map((r) => r.runId), st).toEqual(finished().filter((r) => r.derived === st).map((r) => r.spanId));
      expect(p.runs.length, st).toBeGreaterThan(0);
    }
    const two = await runs('?status=error,aborted&limit=100');
    expect(two.runs.map((r) => r.runId)).toEqual(finished().filter((r) => ['error', 'aborted'].includes(r.derived)).map((r) => r.spanId));
    const reader = await runs('?agent=reader&limit=100');
    expect(reader.runs.map((r) => r.runId)).toEqual(finished().filter((r) => r.agentId === 'reader').map((r) => r.spanId));
    const sess = await runs('?q=SESS_a&limit=100');
    expect(sess.runs.map((r) => r.runId)).toEqual(finished().filter((r) => r.sessionId === 'sess_A').map((r) => r.spanId));
    const one = finished()[3]!;
    expect((await runs(`?q=${one.spanId.slice(0, 10)}`)).runs.map((r) => r.runId)).toContain(one.spanId);
  });

  it('a cursor reused with other filters → 400 INVALID_CURSOR; a garbled cursor too; limit 101 and an unknown status → 400 INVALID_REQUEST', async () => {
    const p = await runs('?limit=5&status=ok');
    for (const q of [`?limit=5&cursor=${p.next}`, `?limit=5&status=ok,error&cursor=${p.next}`, '?cursor=bm90LWpzb24', '?cursor=***']) {
      const r = await f.get(`/api/projects/${f.projectId}/runs${q}`);
      expect(r.statusCode, q).toBe(400);
      expect(r.json().code, q).toBe('INVALID_CURSOR');
    }
    expect((await f.get(`/api/projects/${f.projectId}/runs?limit=5&status=error,ok&cursor=${p.next}`)).statusCode).toBe(400);
    expect((await f.get(`/api/projects/${f.projectId}/runs?status=ok&limit=5&cursor=${p.next}`)).statusCode).toBe(200);
    for (const q of ['?limit=101', '?limit=0', '?status=running', '?q=', `?q=${'x'.repeat(129)}`, '?other=1']) {
      const r = await f.get(`/api/projects/${f.projectId}/runs${q}`);
      expect(r.statusCode, q).toBe(400);
      expect(r.json().code, q).toBe('INVALID_REQUEST');
    }
  });

  it('agents: the distinct agent ids of the project\'s runs', async () => {
    const r = await f.get(`/api/projects/${f.projectId}/agents`);
    expect(r.json()).toEqual({ agents: ['author', 'planner', 'reader', 'writer'], versioned: [] }); // the workflow's stages carry planner/author (versioned: stage 7.2)
  });

  it('an unknown project → 404 on every project read', async () => {
    for (const p of ['runs', 'agents', 'runs/x/trace', 'sessions', 'sessions/x', 'errors', 'usage', 'delete-preview']) {
      expect((await f.get(`/api/projects/nope/${p}`)).statusCode, p).toBe(404);
    }
  });
});

describeDb('read: the top-level rule with missing parents (H1)', () => {
  let db: TestDb;
  let f: ReadFixture;
  beforeAll(async () => { db = await createTestDb(); f = await readFixture(db, 'h1', { events: [], receivedAt: new Map() }); });
  afterAll(async () => { await f.close(); await db.drop(); });

  it('an external parent span and a never-sent tool span keep a run top-level; the tool span arriving folds the children into the parent', async () => {
    const now = f.now.getTime();
    const spawn = instance('spawn', { i: 1, projectId: 'h1', at: now - 60_000 });
    const toolSpan = spawn.find((e) => e.type === 'tool.start')!.spanId;
    const withoutTool = spawn.filter((e) => e.spanId !== toolSpan);
    const external = instance('tree', { i: 2, projectId: 'h1', at: now - 120_000 }).map((e) => (e.parentSpanId === undefined && e.type.startsWith('run.') ? { ...e, parentSpanId: 'abcdefabcdefabcd' } : e));
    await post(f, f.key, [...withoutTool, ...external]);
    const list = async (): Promise<RunRow[]> => RunsResponse.parse((await f.get('/api/projects/h1/runs')).json()).runs;

    const before = await list();
    const x1 = expected([...withoutTool, ...external], now);
    expect(before.map((r) => r.runId).sort()).toEqual(x1.runs.map((r) => r.spanId).sort()); // parent, both children, the external-parent run
    expect(before).toHaveLength(4);
    const parentId = spawn[0]!.spanId;
    expect(before.find((r) => r.runId === parentId)!.modelCalls).toBe(2);

    await post(f, f.key, spawn.filter((e) => e.spanId === toolSpan));
    const after = await list();
    const x2 = expected([...spawn, ...external], now);
    expect(after.map((r) => r.runId).sort()).toEqual([parentId, external[0]!.spanId].sort());
    const parent = after.find((r) => r.runId === parentId)!;
    expect(parent.modelCalls).toBe(4);
    expect(parent.toolCalls).toBe(1);
    expect({ modelCalls: parent.modelCalls, toolCalls: parent.toolCalls, tokens: parent.tokens, costUsd: parent.costUsd, unpricedCalls: parent.unpricedCalls }).toEqual(x2.subtree(parentId));
  });

  it('a spawned child of a run span (no tool in between) is not a row', async () => {
    const now = f.now.getTime();
    const ev = instance('spawn', { i: 3, projectId: 'h1', at: now - 30_000 });
    const tool = ev.find((e) => e.type === 'tool.start')!.spanId;
    const parentRun = ev[0]!.spanId;
    const direct = ev.filter((e) => e.spanId !== tool).map((e) => (e.parentSpanId === tool ? { ...e, parentSpanId: parentRun } : e));
    await post(f, f.key, direct);
    const ids = RunsResponse.parse((await f.get('/api/projects/h1/runs')).json()).runs.map((r) => r.runId);
    expect(ids).toContain(parentRun);
    for (const child of direct.filter((e) => e.type === 'run.start' && e.parentSpanId === parentRun)) expect(ids).not.toContain(child.spanId);
  });
});

describe('read: runs list module shape', () => {
  it('RunsResponse rejects a row with an unknown field (strict schemas: the web types stay exact)', () => {
    expect(() => RunsResponse.parse({ runs: [], running: null, runningTotal: null, next: null, prev: null, extra: 1 })).toThrow();
  });
});
