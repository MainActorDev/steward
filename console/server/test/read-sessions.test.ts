/** Sessions (phase-3 plan §9.2 done-when 3): totals equal fixture folds, runs without a session, keyset pages, the
 *  session detail (every run of the session oldest first, own numbers, parentRunId). */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { SessionResponse, SessionsResponse } from '../src/read/schemas.ts';
import { expected, iso, readFixture, type Expected, type ReadFixture } from './helpers/read-fixture.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describeDb('read: sessions', () => {
  let db: TestDb;
  let f: ReadFixture;
  let x: Expected;
  beforeAll(async () => {
    db = await createTestDb();
    f = await readFixture(db);
    x = expected(f.events, f.now.getTime(), f.receivedAt);
  });
  afterAll(async () => { await f.close(); await db.drop(); });

  /** the independent fold: per session id over run spans (any run) and usage rows */
  const want = (): { sessionId: string; runs: number; errors: number; tokens: number; costUsd: number | null; unpricedCalls: number; last: number; first: number; agents: string[] }[] => {
    const ids = [...new Set(x.runs.filter((r) => r.sessionId !== null).map((r) => r.sessionId!))];
    return ids.map((id) => {
      const rs = x.runs.filter((r) => r.sessionId === id);
      const us = x.usage.filter((u) => u.sessionId === id);
      const priced = us.filter((u) => u.costUsd !== null);
      return { sessionId: id, runs: rs.length, errors: rs.filter((r) => r.status === 'error').length, tokens: us.reduce((a, u) => a + u.tokens, 0),
        costUsd: priced.length ? Math.round(priced.reduce((a, u) => a + u.costUsd!, 0) * 1e6) / 1e6 : null, unpricedCalls: us.length - priced.length,
        last: Math.max(...rs.map((r) => r.startedAt)), first: Math.min(...rs.map((r) => r.startedAt)), agents: [...new Set(rs.map((r) => r.agentId).filter((a): a is string => a !== null))].sort() };
    }).sort((a, b) => b.last - a.last || (a.sessionId < b.sessionId ? -1 : 1));
  };

  it('page 1: every session newest activity first with totals equal to the fold; runsWithoutSession equals the fixture count', async () => {
    const r = SessionsResponse.parse((await f.get(`/api/projects/${f.projectId}/sessions?limit=100`)).json());
    const w = want();
    expect(r.sessions.map((s) => s.sessionId)).toEqual(w.map((s) => s.sessionId));
    for (const [k, s] of r.sessions.entries()) {
      const e = w[k]!;
      expect(s, s.sessionId).toEqual({ sessionId: e.sessionId, runs: e.runs, firstStartedAt: iso(e.first), lastStartedAt: iso(e.last), agents: e.agents, errors: e.errors, tokens: e.tokens, costUsd: e.costUsd, unpricedCalls: e.unpricedCalls });
    }
    expect(r.runsWithoutSession).toBe(x.runs.filter((r) => r.sessionId === null).length);
    expect(r.runsWithoutSession).toBeGreaterThanOrEqual(5);
    expect(r.sessions.find((s) => s.sessionId === 'sess_A')!.runs).toBe(4);
    expect(r.sessions.find((s) => s.sessionId === 'sess_P')!.unpricedCalls).toBe(1);
  });

  it('pages of 3 walk every session once, and back', async () => {
    const pages: SessionsResponse[] = [SessionsResponse.parse((await f.get(`/api/projects/${f.projectId}/sessions?limit=3`)).json())];
    while (pages.at(-1)!.next) pages.push(SessionsResponse.parse((await f.get(`/api/projects/${f.projectId}/sessions?limit=3&cursor=${pages.at(-1)!.next}`)).json()));
    expect(pages.flatMap((p) => p.sessions.map((s) => s.sessionId))).toEqual(want().map((s) => s.sessionId));
    expect(pages.slice(1).every((p) => p.runsWithoutSession === null)).toBe(true);
    const back = SessionsResponse.parse((await f.get(`/api/projects/${f.projectId}/sessions?limit=3&cursor=${pages[1]!.prev}`)).json());
    expect(back.sessions).toEqual(pages[0]!.sessions);
    const runsCursor = (await f.get(`/api/projects/${f.projectId}/runs?limit=2`)).json().next;
    expect((await f.get(`/api/projects/${f.projectId}/sessions?cursor=${runsCursor}`)).json().code).toBe('INVALID_CURSOR');
  });

  it('a session holding a parent and its child lists both, oldest first, own numbers, the child indented by parentRunId', async () => {
    const r = SessionResponse.parse((await f.get(`/api/projects/${f.projectId}/sessions/sess_E`)).json());
    expect(r.runs.map((x) => x.runId)).toEqual(x.runs.filter((r) => r.sessionId === 'sess_E').sort((a, b) => a.startedAt - b.startedAt || (a.spanId < b.spanId ? -1 : 1)).map((r) => r.spanId));
    for (const run of r.runs) expect(run.modelCalls).toBe(x.own(run.runId).modelCalls);
    expect(r.truncated).toBe(false);
    // spawn children carry their own sessions (sess_S_sess_2, _3): each is its own session with the child's parentRunId
    const child = SessionResponse.parse((await f.get(`/api/projects/${f.projectId}/sessions/sess_S_sess_2`)).json());
    expect(child.runs).toHaveLength(1);
    expect(child.runs[0]!.parentRunId).not.toBeNull();
    expect(child.runs[0]!.modelCalls).toBe(x.own(child.runs[0]!.runId).modelCalls);
  });

  it('a session id holding / and % works URL-encoded; an unknown session → 404', async () => {
    await f.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, session_id, kind, name, status, started_at, ended_at)
      VALUES ($1, 'odd1', 'odd', 'odd1', 'a/b%c d', 'run', 'agent.run', 'ok', now(), now())`, [f.projectId]);
    const r = await f.get(`/api/projects/${f.projectId}/sessions/${encodeURIComponent('a/b%c d')}`);
    expect(r.statusCode, r.body).toBe(200);
    expect(SessionResponse.parse(r.json()).session.sessionId).toBe('a/b%c d');
    expect((await f.get(`/api/projects/${f.projectId}/sessions/nope`)).statusCode).toBe(404);
    await f.pool.query(`DELETE FROM spans WHERE project_id = $1 AND span_id = 'odd1'`, [f.projectId]);
  });
});
