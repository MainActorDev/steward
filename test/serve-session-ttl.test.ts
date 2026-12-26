/** steward serve, review round 2: an optional idle TTL for sessions (`STEWARD_SERVE_SESSION_TTL_DAYS`; default off = kept,
 *  like OpenAI's Conversations). When set, the purge deletes sessions idle past it through serve's sessions index and the
 *  session Storage (`deleteSession`) — never one with an active or interrupted run (LangGraph Platform's thread TTL is
 *  the precedent). Idle = no run started or ended in it since the cutoff (a session never used: since its creation). */

import { describe, expect, it, afterEach } from 'vitest';
import { closeServeApps, serveApp, until } from './helpers/serve-app.ts';
import { gate } from './helpers/serve-provider.ts';

afterEach(closeServeApps);

const HOUR = 3_600_000;
const tick = async (): Promise<void> => { const t = Date.now(); await until(() => Date.now() > t + 2); };

describe('session idle TTL (review round 2)', () => {
  it('deletes idle sessions (transcript + index), ended ones too; keeps the recently active and any with an active or interrupted run', async () => {
    const g = gate();
    const app = await serveApp((n) => (n === 1 ? { kind: 'text', deltas: ['busy'], gate: g.promise } : { kind: 'text', deltas: ['ok'] }));
    const session = async (): Promise<string> => (await app.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    // A: one finished run, then idle
    const a = await session();
    const ra = await app.call('POST', `/v1/sessions/${a}/runs`, 'a', { input: 'hello A', mode: 'wait' });
    expect(ra.json['run'].status).toBe('succeeded');
    // E: created, then deleted by its caller (ended), idle
    const e = await session();
    expect((await app.call('DELETE', `/v1/sessions/${e}`)).status).toBe(204);
    // never used, idle since creation
    const u = await session();
    // B: an interrupted run (stored, open)
    const b = await session();
    const rb = await app.store.createRun({ id: 'run_interrupted_b', sessionId: b, agent: 'support', caller: 'a', mode: 'background', stored: true, inputBytes: 1, createdAt: Date.now() - 10 * HOUR });
    await app.store.setStatus(rb.id, 'running', Date.now() - 10 * HOUR);
    await app.store.interruptRun(rb.id, 'SERVE_RESTARTED');
    // C: a run still going
    const c = await session();
    const rc = await app.call('POST', `/v1/sessions/${c}/runs`, 'a', { input: 'hello C', mode: 'background' });
    expect(rc.status).toBe(202);
    await tick();
    const cutoffAt = Date.now();
    await tick();
    // D: active after the cutoff
    const d = await session();
    await app.call('POST', `/v1/sessions/${d}/runs`, 'a', { input: 'hello D', mode: 'wait' });

    const deleted = await app.m.expireIdleSessions(cutoffAt + HOUR, HOUR); // cutoff = cutoffAt
    expect(deleted).toBe(3);
    for (const id of [a, e, u]) {
      expect(await app.sessions.getSession(id), id).toBeNull();
      expect(await app.sessions.sessionMessages(id), id).toEqual([]);
      expect((await app.call('GET', `/v1/sessions/${id}`)).status, id).toBe(404);
      expect((await app.call('POST', `/v1/sessions/${id}/runs`, 'a', { input: 'again', mode: 'wait' })).status, id).toBe(404);
    }
    const listed = ((await app.call('GET', '/v1/sessions')).json['sessions'] as Array<{ id: string }>).map((x) => x.id).sort();
    expect(listed).toEqual([b, c, d].sort());
    for (const id of [b, c, d]) expect(await app.sessions.getSession(id), id).not.toBeNull();
    expect((await app.sessions.sessionMessages(c)).map((x) => x.content)).toEqual(['hello C']);
    // the run rows keep their own retention: A's run is still readable
    expect((await app.call('GET', `/v1/runs/${ra.json['run'].id}`)).json['run'].answer).toBe('ok');
    // nothing left to expire at that cutoff; C, once ended, ages from its end
    expect(await app.m.expireIdleSessions(cutoffAt + HOUR, HOUR)).toBe(0);
    g.open();
    await until(() => !app.m.isLive(rc.json['run'].id));
    expect(await app.m.expireIdleSessions(cutoffAt + HOUR, HOUR)).toBe(0);
    expect(await app.m.expireIdleSessions(Date.now() + HOUR + 1, HOUR)).toBe(2); // C and D now idle too (B: interrupted)
    expect(await app.sessions.getSession(b)).not.toBeNull();
  });

  it('a run racing the expiry of its session gets 404 and writes nothing (the session is re-checked once it is held)', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['never'] }]);
    const sid = (await app.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    const get = app.sessions.getSession.bind(app.sessions);
    let reads = 0;
    app.sessions.getSession = async (id: string) => {
      const row = await get(id);
      // the route's ownership read (1) and the manager's existence read (2) both see the session; the expiry lands
      // right after the second, before the manager holds the session
      if (id === sid && ++reads === 2) expect(await app.m.expireIdleSessions(Date.now() + 2 * HOUR, HOUR)).toBe(1);
      return row; // the row read before the expiry deleted it
    };
    const r = await app.call('POST', `/v1/sessions/${sid}/runs`, 'a', { input: 'late', mode: 'wait' });
    expect([r.status, r.json['code']]).toEqual([404, 'NOT_FOUND']);
    expect(app.provider.callCount).toBe(0);
    expect(await app.sessions.sessionMessages(sid)).toEqual([]);
  });

  it('a session held by a run being admitted (no run row yet) is never expired', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['kept'] }]);
    const sid = (await app.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    const create = app.store.createRun.bind(app.store);
    let expired = -1;
    app.store.createRun = async (r) => {
      if (r.sessionId === sid) expired = await app.m.expireIdleSessions(Date.now() + 2 * HOUR, HOUR);
      return create(r);
    };
    const r = await app.call('POST', `/v1/sessions/${sid}/runs`, 'a', { input: 'mine', mode: 'wait' });
    expect(expired).toBe(0);
    expect([r.status, r.json['run'].answer]).toEqual([200, 'kept']);
    expect((await app.sessions.sessionMessages(sid)).map((x) => x.content)).toEqual(['mine', 'kept']);
  });

  it('review diff check: a create racing a gated session delete answers 404 once the delete lands, never a run in a deleted session', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['never'] }]);
    const sid = (await app.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    const g = gate();
    let deleting = false;
    const del = app.sessions.deleteSession.bind(app.sessions);
    app.sessions.deleteSession = async (id: string) => { deleting = true; await g.promise; return del(id); };
    const expiry = app.m.expireIdleSessions(Date.now() + 2 * HOUR, HOUR);
    await until(() => deleting); // claimed in the index, the transcript delete held open
    let reads = 0;
    const get = app.sessions.getSession.bind(app.sessions);
    app.sessions.getSession = async (id: string) => { if (id === sid) reads += 1; return get(id); };
    let answered = false;
    const racing = app.call('POST', `/v1/sessions/${sid}/runs`, 'a', { input: 'late', mode: 'wait' }).then((x) => { answered = true; return x; });
    await until(() => reads >= 2); // the route's ownership read and the manager's existence read: the create is in
    await until(() => app.limits.counts().waiters === 1);
    expect(answered).toBe(false); // it waits for the delete to land instead of answering 409 for a session going away
    g.open();
    expect(await expiry).toBe(1);
    const r = await racing;
    expect([r.status, r.json['code']]).toEqual([404, 'NOT_FOUND']);
    expect(app.provider.callCount).toBe(0);
    expect(await app.sessions.sessionMessages(sid)).toEqual([]);
    expect((await app.store.listRuns('key:aaaaaaaaaaaaaaaa', { limit: 5 })).runs.filter((x) => x.sessionId === sid)).toEqual([]);
  });

  it('review diff check: a create that holds its session first wins; the expiry keeps the session', async () => {
    const g = gate();
    const app = await serveApp([{ kind: 'text', deltas: ['kept'], gate: g.promise }]);
    const sid = (await app.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    const run = app.call('POST', `/v1/sessions/${sid}/runs`, 'a', { input: 'mine', mode: 'wait' });
    await until(() => app.m.isSessionBusy(sid));
    expect(await app.m.expireIdleSessions(Date.now() + 2 * HOUR, HOUR)).toBe(0);
    g.open();
    expect((await run).json['run'].answer).toBe('kept');
    expect(await app.sessions.getSession(sid)).not.toBeNull();
  });
});
