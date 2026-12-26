/** steward serve S2 chunk D (plan OQ2, §7 "Unstored runs and restart", §12b): restart requeue, `POST …/resume`, and
 *  automatic resume only for agents whose every tool is declared safe to repeat. A restart is simulated by planting the
 *  rows a crashed process leaves (admission wrote the run row and the session's user message) and running the store's
 *  restart recovery, then `RunManager.recover`. */

import { describe, expect, it, afterEach } from 'vitest';
import { closeServeApps, serveApp, until } from './helpers/serve-app.ts';
import { ToolRegistry, type ToolDef } from '../src/tools.ts';
import { resumeOnRestartProblem } from '../src/serve/runs.ts';
import type { ServeDefinition } from '../src/serve/define.ts';
import type { RunStore } from '../src/serve/store.ts';
import type { Storage } from '../src/memory/contract.ts';
import type { ProviderMessage } from '../src/provider/types.ts';

afterEach(closeServeApps);

const CALLER = 'key:aaaaaaaaaaaaaaaa';
let n = 0;
const rid = (p: 'run' | 'sess'): string => `${p}_${(++n).toString(36).padStart(26, '0')}`;

/** what a crashed process left: a session with the user's message (and optionally an answer) and the run row */
async function plant(store: RunStore, sessions: Storage, o: { agent?: string; status: 'queued' | 'running'; answer?: string; stored?: boolean }) {
  const stored = o.stored ?? true;
  let sessionId: string | null = null;
  if (stored) {
    sessionId = (await sessions.createSession({ id: rid('sess'), user_id: CALLER, title: o.agent ?? 'support' })).id;
    await sessions.appendMessage({ session_id: sessionId, role: 'user', content: 'earlier', tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
    await sessions.appendMessage({ session_id: sessionId, role: 'assistant', content: 'earlier answer', tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
    await sessions.appendMessage({ session_id: sessionId, role: 'user', content: 'resume me', tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
    if (o.answer !== undefined) await sessions.appendMessage({ session_id: sessionId, role: 'assistant', content: o.answer, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
  }
  const run = await store.createRun({ id: rid('run'), sessionId, agent: o.agent ?? 'support', caller: CALLER, mode: 'background', stored, inputBytes: 9, createdAt: Date.now() });
  if (o.status === 'running') await store.setStatus(run.id, 'running', Date.now());
  return run;
}

const tool = (name: string, extra: Partial<ToolDef>): ToolDef => ({ name, description: name, parameters: { type: 'object' }, permission: 'act', execute: async () => 'ok', ...extra });

/** the restarted process' provider: answers `echo <the last user message>` */
const echo = (_n: number, msgs: ProviderMessage[]) => {
  const last = [...msgs].reverse().find((m) => m.role === 'user')?.content ?? '';
  return { kind: 'text' as const, deltas: [`echo ${last}`] };
};
/** the first process' provider: a message starting `hang` never answers (the drain cuts it) */
const echoHang = (n: number, msgs: ProviderMessage[]) => {
  const last = [...msgs].reverse().find((m) => m.role === 'user')?.content ?? '';
  return last.startsWith('hang') ? { kind: 'hang' as const } : echo(n, msgs);
};

describe('review H1: a resumed run answers its own input; an interrupted run keeps its session', () => {
  it('p7: after a restart a new run in the session of an interrupted run is 409 RUN_ACTIVE; resume answers the first question', async () => {
    const a = await serveApp(echoHang);
    const sess = (await a.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    const r1 = (await a.call('POST', `/v1/sessions/${sess}/runs`, 'a', { input: 'hang FIRST-QUESTION', mode: 'background' })).json['run'].id as string;
    await until(() => a.provider.callCount === 1);
    await a.http.close(); // the drain: the run is interrupted (SERVE_RESTARTED)
    const b = await serveApp(echo, { reuse: { store: a.store, sessions: a.sessions } });
    await b.m.recover(await b.store.recoverAfterRestart(Date.now()));
    expect((await b.call('GET', `/v1/runs/${r1}`)).json['run'].status).toBe('interrupted');
    const r2 = await b.call('POST', `/v1/sessions/${sess}/runs`, 'a', { input: 'SECOND-QUESTION', mode: 'wait' });
    expect([r2.status, r2.json['code']]).toEqual([409, 'RUN_ACTIVE']);
    expect((await b.call('DELETE', `/v1/sessions/${sess}`)).status).toBe(409);
    expect((await b.call('POST', `/v1/runs/${r1}/resume`)).status).toBe(202);
    const done = await b.m.waitFor(r1, 5_000);
    expect([done.status, done.answer]).toEqual(['succeeded', 'echo hang FIRST-QUESTION']);
    // once resumed and ended, the session takes new runs again
    const r3 = await b.call('POST', `/v1/sessions/${sess}/runs`, 'a', { input: 'SECOND-QUESTION', mode: 'wait' });
    expect([r3.status, r3.json['run']?.answer]).toEqual([200, 'echo SECOND-QUESTION']);
    const msgs = (await b.call('GET', `/v1/sessions/${sess}/messages`)).json['messages'] as Array<{ role: string; content: string }>;
    expect(msgs.map((m) => `${m.role}:${m.content}`)).toEqual(['user:hang FIRST-QUESTION', 'assistant:echo hang FIRST-QUESTION', 'user:SECOND-QUESTION', 'assistant:echo SECOND-QUESTION']);
  });

  it('resume reads the run\'s own input message even when newer turns were written after it (never a later pair)', async () => {
    const a = await serveApp(echoHang);
    const sess = (await a.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    const r1 = (await a.call('POST', `/v1/sessions/${sess}/runs`, 'a', { input: 'hang FIRST-QUESTION', mode: 'background' })).json['run'].id as string;
    await until(() => a.provider.callCount === 1);
    await a.http.close();
    // a newer pair in the session (what an older process could leave)
    for (const [role, content] of [['user', 'SECOND-QUESTION'], ['assistant', 'echo SECOND-QUESTION']] as const) {
      await a.sessions.appendMessage({ session_id: sess, role, content, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
    }
    const b = await serveApp(echo, { reuse: { store: a.store, sessions: a.sessions } });
    await b.m.recover(await b.store.recoverAfterRestart(Date.now()));
    expect(await b.m.resumeRow((await b.store.getRun(r1))!)).toBe('started');
    const done = await b.m.waitFor(r1, 5_000);
    expect(done.answer).toBe('echo hang FIRST-QUESTION');
    const seen = b.provider.seen[0]!.filter((m) => m.role !== 'system');
    expect(seen.at(-1)).toMatchObject({ role: 'user', content: 'hang FIRST-QUESTION' });
    expect(seen.map((m) => m.content)).not.toContain('SECOND-QUESTION');
  });
});

describe('review M1: an interrupted run can be cancelled', () => {
  it('cancel on an interrupted run → 202 cancelled; a later resume is 409 RUN_FINISHED; its session takes new runs again', async () => {
    const a = await serveApp(echoHang);
    const sess = (await a.call('POST', '/v1/sessions', 'a', { agent: 'support' })).json['session'].id as string;
    const r1 = (await a.call('POST', `/v1/sessions/${sess}/runs`, 'a', { input: 'hang FIRST-QUESTION', mode: 'background' })).json['run'].id as string;
    await until(() => a.provider.callCount === 1);
    await a.http.close();
    const b = await serveApp(echo, { reuse: { store: a.store, sessions: a.sessions } });
    await b.m.recover(await b.store.recoverAfterRestart(Date.now()));
    const c = await b.call('POST', `/v1/runs/${r1}/cancel`);
    expect([c.status, c.json['run']?.status, c.json['run']?.stopReason]).toEqual([202, 'cancelled', 'cancelled']);
    expect((await b.call('POST', `/v1/runs/${r1}/cancel`)).status).toBe(202); // idempotent
    const res = await b.call('POST', `/v1/runs/${r1}/resume`);
    expect([res.status, res.json['code']]).toEqual([409, 'RUN_FINISHED']);
    expect(b.provider.callCount).toBe(0);
    const r2 = await b.call('POST', `/v1/sessions/${sess}/runs`, 'a', { input: 'SECOND-QUESTION', mode: 'wait' });
    expect([r2.status, r2.json['run']?.answer]).toEqual([200, 'echo SECOND-QUESTION']);
  });
});

describe('restart requeue and resume (OQ2)', () => {
  it('a queued stored run starts again after a restart, from its session (the model sees the input once, history before it)', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['requeued'] }]);
    const run = await plant(app.store, app.sessions, { status: 'queued' });
    const rec = await app.store.recoverAfterRestart(Date.now());
    expect(rec.requeued.map((r) => r.id)).toEqual([run.id]);
    const out = await app.m.recover(rec);
    expect(out).toEqual({ started: [run.id], left: [], finished: [] });
    const done = await app.m.waitFor(run.id, 5_000);
    expect([done.status, done.answer]).toEqual(['succeeded', 'requeued']);
    expect(app.provider.seen[0]!.filter((x) => x.role !== 'system').map((x) => [x.role, x.content])).toEqual([['user', 'earlier'], ['assistant', 'earlier answer'], ['user', 'resume me']]);
    const msgs = await app.sessions.sessionMessages(run.sessionId!);
    expect(msgs.map((x) => x.content)).toEqual(['earlier', 'earlier answer', 'resume me', 'requeued']);
  });

  it('an interrupted run resumes on its own only when its agent sets resumeOnRestart; otherwise it stays interrupted', async () => {
    const tools = new ToolRegistry().register(tool('lookup', { permission: 'read' })).register(tool('refund', { idempotent: true }));
    const app = await serveApp([{ kind: 'text', deltas: ['resumed'] }], {
      tools, agent: { resumeOnRestart: true, tools: ['lookup', 'refund'] },
      agents: { plain: { systemPrompt: 'p', model: 'scripted-model' } },
    });
    const auto = await plant(app.store, app.sessions, { status: 'running' });
    const manual = await plant(app.store, app.sessions, { status: 'running', agent: 'plain' });
    const rec = await app.store.recoverAfterRestart(Date.now());
    expect(rec.interrupted.map((r) => r.id).sort()).toEqual([auto.id, manual.id].sort());
    const out = await app.m.recover(rec);
    expect(out).toEqual({ started: [auto.id], left: [manual.id], finished: [] });
    expect((await app.m.waitFor(auto.id, 5_000)).status).toBe('succeeded');
    expect((await app.store.getRun(manual.id))?.status).toBe('interrupted');
  });

  it('a run a graceful drain interrupted earlier also resumes on its own at the next start (resumeOnRestart)', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['after drain'] }], { agent: { resumeOnRestart: true } });
    const run = await plant(app.store, app.sessions, { status: 'running' });
    await app.store.interruptRun(run.id, 'SERVE_RESTARTED'); // what the drain left
    const rec = await app.store.recoverAfterRestart(Date.now());
    expect([rec.interrupted.length, rec.interruptedBefore.map((r) => r.id)]).toEqual([0, [run.id]]);
    expect(await app.m.recover(rec)).toEqual({ started: [run.id], left: [], finished: [] });
    expect((await app.m.waitFor(run.id, 5_000)).answer).toBe('after drain');
  });

  it('a run whose answer was stored before the crash ends succeeded with it; the model is not called again', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['must not run'] }], { agent: { resumeOnRestart: true } });
    const run = await plant(app.store, app.sessions, { status: 'running', answer: 'already answered' });
    const out = await app.m.recover(await app.store.recoverAfterRestart(Date.now()));
    expect(out).toEqual({ started: [], left: [], finished: [run.id] });
    expect(await app.store.getRun(run.id)).toMatchObject({ status: 'succeeded', answer: 'already answered' });
    expect(app.provider.callCount).toBe(0);
  });

  it('POST /v1/runs/{id}/resume: 202 and the run continues; 404 for another caller; 409 RUN_FINISHED for an unstored or ended run; 409 RUN_ACTIVE while it runs', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['by hand'] }]);
    const run = await plant(app.store, app.sessions, { status: 'running' });
    const unstored = await plant(app.store, app.sessions, { status: 'running', stored: false });
    await app.m.recover(await app.store.recoverAfterRestart(Date.now()));
    expect((await app.store.getRun(unstored.id))).toMatchObject({ status: 'failed', errorCode: 'SERVE_RESTARTED' });
    expect((await app.call('POST', `/v1/runs/${run.id}/resume`, 'b')).status).toBe(404);
    const r = await app.call('POST', `/v1/runs/${run.id}/resume`);
    expect([r.status, r.json['run'].id, r.headers.get('location')]).toEqual([202, run.id, `/v1/runs/${run.id}`]);
    expect((await app.call('GET', `/v1/runs/${run.id}/wait`)).json['run']).toMatchObject({ status: 'succeeded', answer: 'by hand' });
    const again = await app.call('POST', `/v1/runs/${run.id}/resume`);
    expect([again.status, again.json['code']]).toEqual([409, 'RUN_FINISHED']);
    const u = await app.call('POST', `/v1/runs/${unstored.id}/resume`);
    expect([u.status, u.json['code']]).toEqual([409, 'RUN_FINISHED']);
  });

  it('a resumed run numbers its events after the stored ones (no collision; the old rows stay)', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['a', 'b'] }]);
    const run = await plant(app.store, app.sessions, { status: 'running' });
    await app.store.appendEvents(run.id, [{ seq: 1, type: 'run.start', data: {}, at: 1 }, { seq: 2, type: 'text.delta', data: { delta: 'cut' }, at: 2 }]);
    await app.m.recover(await app.store.recoverAfterRestart(Date.now()));
    expect(await app.m.resumeRow((await app.store.getRun(run.id))!)).toBe('started');
    await app.m.waitFor(run.id, 5_000);
    await until(async () => (await app.store.readEvents(run.id, 0, 100)).some((e) => e.type === 'run.end'));
    const seqs = (await app.store.readEvents(run.id, 0, 100)).map((e) => e.seq);
    expect(seqs.slice(0, 2)).toEqual([1, 2]);
    expect(seqs.length).toBeGreaterThan(3);
    expect(seqs.every((s, i) => i === 0 || s > seqs[i - 1]!)).toBe(true);
    expect(app.logs.join('\n')).not.toMatch(/storing events/);
  });

  it('resumeRow refuses unstored and ended runs', async () => {
    const app = await serveApp([{ kind: 'text', deltas: ['x'] }]);
    const u = await plant(app.store, app.sessions, { status: 'running', stored: false });
    expect(await app.m.resumeRow({ ...u, status: 'interrupted' })).toBe('not_resumable');
    const s = await plant(app.store, app.sessions, { status: 'running' });
    const ended = await app.store.finishRun(s.id, { status: 'succeeded', answer: 'done', endedAt: Date.now() });
    expect(await app.m.resumeRow(ended!)).toBe('not_resumable');
    expect(app.provider.callCount).toBe(0);
  });

  it('resume of a run that is running → 409 RUN_ACTIVE', async () => {
    const app = await serveApp([{ kind: 'hang' }]);
    const bg = await app.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'x', mode: 'background' });
    const r = await app.call('POST', `/v1/runs/${bg.json['run'].id}/resume`);
    expect([r.status, r.json['code']]).toEqual([409, 'RUN_ACTIVE']);
  });
});

describe('resumeOnRestart needs every tool declared safe to repeat (OQ2)', () => {
  const def = (tools: ToolDef[], names: string[]): ServeDefinition => {
    const reg = new ToolRegistry();
    for (const t of tools) reg.register(t);
    return { provider: { model: 'm', complete: async () => { throw new Error('unused'); } } as never, tools: reg, agents: { support: { systemPrompt: 'p', model: 'm', tools: names, resumeOnRestart: true } } };
  };
  it('read tools and tools with idempotent: true pass', () => {
    expect(resumeOnRestartProblem(def([tool('a', { permission: 'read' }), tool('b', { idempotent: true })], ['a', 'b']))).toBeNull();
  });
  it('a draft or act tool without idempotent: true refuses, naming the agent and the tool', () => {
    expect(resumeOnRestartProblem(def([tool('send', { permission: 'draft' })], ['send'])))
      .toBe('agents.support: resumeOnRestart needs every tool to be safe to repeat; "send" (draft) is not marked idempotent: true');
    expect(resumeOnRestartProblem(def([tool('pay', { idempotent: false })], ['pay']))).toMatch(/"pay" \(act\)/);
  });
  it('a listed tool the registry does not have (an MCP tool) refuses: its side effects are unknown', () => {
    expect(resumeOnRestartProblem(def([], ['crm__update']))).toBe('agents.support: resumeOnRestart needs every tool to be safe to repeat; "crm__update" is not a code tool marked idempotent: true (MCP tools never are)');
  });
});

describe('S4 (D16): resume is a new start, so a hard budget refuses it', () => {
  it('the project at its hard limit: resume → 429 BUDGET_EXCEEDED with Retry-After, the run stays interrupted; under the limit it resumes', async () => {
    const a = await serveApp(echoHang);
    const r1 = (await a.call('POST', '/v1/runs', 'a', { agent: 'support', input: 'hang Q', mode: 'background' })).json['run'].id as string;
    await until(() => a.provider.callCount === 1);
    await a.http.close();
    const b = await serveApp(echo, { reuse: { store: a.store, sessions: a.sessions } });
    await b.m.recover(await b.store.recoverAfterRestart(Date.now()));
    b.limits.projectBudget = () => ({ state: 'hard', periodEnd: new Date(Date.now() + 3_600_000).toISOString(), checkedAt: Date.now() });
    const r = await b.call('POST', `/v1/runs/${r1}/resume`);
    expect([r.status, r.json['code']]).toEqual([429, 'BUDGET_EXCEEDED']);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(3_500);
    expect((await b.call('GET', `/v1/runs/${r1}`)).json['run'].status).toBe('interrupted');
    b.limits.projectBudget = () => ({ state: 'ok', periodEnd: new Date(Date.now() + 3_600_000).toISOString(), checkedAt: Date.now() });
    expect((await b.call('POST', `/v1/runs/${r1}/resume`)).status).toBe(202);
  });
});
