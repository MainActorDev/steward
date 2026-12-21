/** Errors (phase-3 plan §9.2 done-when 3, D7/M1, N3): each failure counted once at the span that failed; ABORTED is
 *  not an error; a run failing with a code no span carries is its own row; a failed span with no code is a
 *  `(no code)` group; ABANDONED counts runs that became abandoned inside the 24 h window. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { ErrorsResponse, type ErrorGroup } from '../src/read/schemas.ts';
import { seedKey, type Ev } from './helpers/ingest.ts';
import { instance, iso, post, readFixture, type ReadFixture } from './helpers/read-fixture.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const key = (g: ErrorGroup): string => `${g.kind} ${g.name} ${g.errorCode ?? '(no code)'} ×${g.count}${g.derived ? ' derived' : ''}`;

describeDb('read: errors', () => {
  let db: TestDb;
  let f: ReadFixture;
  beforeAll(async () => { db = await createTestDb(); f = await readFixture(db); });
  afterAll(async () => { await f.close(); await db.drop(); });

  const errors = async (project: string): Promise<ErrorsResponse> => {
    const r = await f.get(`/api/projects/${project}/errors`);
    expect(r.statusCode, r.body).toBe(200);
    return ErrorsResponse.parse(r.json());
  };

  it('errors.jsonl + denied.jsonl: exactly the r3 rows (each failure once, no run duplicate, no ABORTED), plus the derived ABANDONED group', async () => {
    const e = await errors(f.projectId);
    expect(e.groups.map(key).sort()).toEqual([
      'model mock-model BUDGET_EXCEEDED ×1', // denied.jsonl's budget-guard run (SDK 0.11, stage 5.1)
      'model mock-model HOOK_DENIED ×1',
      'model mock-model PROVIDER_BAD_REQUEST ×1',
      'run agent.run ABANDONED ×1 derived',
      'tool echo HOOK_DENIED ×1',
      'tool echo TOOL_ARGS_INVALID ×1',
      'tool nope TOOL_UNKNOWN ×1',
    ]);
    expect(e.from).toBe(iso(f.now.getTime() - 24 * 3_600_000));
    expect(e.to).toBe(f.now.toISOString());
    expect(e.truncated).toBe(false);
    const ab = e.groups.find((g) => g.derived)!;
    expect(ab.sampleSpanId).toBeNull();
    expect(ab.sampleRunId).toBe([...f.receivedAt].find(([, at]) => f.now.getTime() - at < 48 * 3_600_000)![0]);
    for (const g of e.groups.filter((g) => !g.derived)) expect(g.sampleSpanId).not.toBeNull();
  });

  it('a run failing with a code no span carries (BUDGET_EXCEEDED) gets its own run row; a failed tool span with no code is one (no code) group', async () => {
    const { key: k2 } = await seedKey(f.pool, 'e2');
    const now = f.now.getTime();
    const budget = instance('tree', { i: 50, projectId: 'e2', at: now - 60_000 }).map((e) => (e.type === 'run.end' ? { ...e, status: 'error', errorCode: 'BUDGET_EXCEEDED' } as Ev : e));
    const noCode = instance('tree', { i: 51, projectId: 'e2', at: now - 50_000 }).map((e) => (e.type === 'tool.end' ? { ...e, status: 'error' } as Ev : e));
    // a model failure the run repeats (counted once, at the model span)
    const provider = instance('errors', { i: 52, projectId: 'e2', at: now - 40_000 }).slice(0, 4);
    await post(f, k2, [...budget, ...noCode, ...provider]);
    const e = await errors('e2');
    expect(e.groups.map(key).sort()).toEqual([
      'model mock-model PROVIDER_BAD_REQUEST ×1',
      'run agent.run BUDGET_EXCEEDED ×1',
      'tool echo (no code) ×1',
    ]);
    const nc = e.groups.find((g) => g.errorCode === null)!;
    expect(nc.runs).toBe(1);
  });

  it('the window is by received_at: a failure received 25 h ago is out; ABANDONED from the whole history is not counted', async () => {
    const { key: k3 } = await seedKey(f.pool, 'e3');
    const now = f.now.getTime();
    const old = instance('errors', { i: 60, projectId: 'e3', at: now - 60_000 });
    await post(f, k3, old);
    await f.pool.query(`UPDATE spans SET received_at = $1 WHERE project_id = 'e3'`, [new Date(now - 25 * 3_600_000)]);
    // an open run received 3 days ago: abandoned long before the window
    const open = instance('tree', { i: 61, projectId: 'e3', at: now - 3 * 86_400_000, take: 2 });
    await post(f, k3, open);
    await f.pool.query(`UPDATE spans SET received_at = $1 WHERE project_id = 'e3' AND run_id = $2`, [new Date(now - 72 * 3_600_000), open[0]!.runId]);
    expect((await errors('e3')).groups).toEqual([]);
  });
});
