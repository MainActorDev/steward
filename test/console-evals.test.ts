import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evalAuthoring, evalBudget, evalRetrieval, type AuthoringEvalInput, type EvalResult } from '../src/eval.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';
import type { LoopTool } from '../src/loop.ts';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EVAL_BODY_MAX_BYTES, EvalConfigError, EvalLocalError, buildEvalRuns, checkRunBody, cutText, evalBaseUrl, evalReporter,
  fitBody, gitRefFromEnv, gitShaFromEnv, parseResultsFile, withCiEnv, writeResults,
  type EvalRunBody,
} from '../src/console/evals.ts';

/** Console phase 8, stage 8.1 (SDK 0.14.0): harness trace links (Done-when 1, 12, 15) and the results body / fit step
 *  (2, 4, 13). The reporter and the CLI are covered further down as they land. */

const noop: LoopTool = { name: 'noop', description: 'n', parameters: { type: 'object', properties: {} }, execute: async () => 'ok' };
const loopForever: ScriptedTurn[] = Array.from({ length: 10 }, (_, i) => ({ kind: 'assistant' as const, content: null, toolCalls: [{ id: `t${i}`, type: 'function' as const, function: { name: 'noop', arguments: '{}' } }] }));
const answer = (text: string): ScriptedTurn[] => [{ kind: 'assistant', content: text }];

function collect() {
  const events: StewardEvent[] = [];
  const telemetry = createTelemetry({ projectId: 'evals-test', observers: [(e) => { events.push(e); }] });
  return { events, telemetry };
}

describe('harness trace links (8.1 items 1, 12, 15)', () => {
  it('runs each loop case with a fresh traceId/runId, the eval session and name, and the agent on every event', async () => {
    const { events, telemetry } = collect();
    const r = await evalAuthoring({
      suite: 'authoring-a',
      runKey: 'run-key-0001',
      telemetry,
      agent: { id: 'support-agent', version: '7' },
      cases: [
        { name: 'first', provider: new MockProvider(answer('ok')), tools: [], judge: () => ({ errors: [], scores: { exact: 1 } }) },
        { name: 'second', id: 'case-2', provider: new MockProvider(answer('bad')), tools: [], judge: () => ['missing steps'] },
      ],
    });
    expect(r.suite).toBe('authoring-a');
    expect(r.runKey).toBe('run-key-0001');
    const [a, b] = r.cases;
    expect(a!.id).toBeUndefined(); // no explicit id: the released case shape (the body uses `name`)
    expect('id' in a!).toBe(false);
    expect(b!.id).toBe('case-2');
    expect(a!.scores).toEqual({ exact: 1 });
    expect(a!.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(a!.runId).toMatch(/^[0-9a-f]{16}$/);
    expect(a!.traceId).not.toBe(b!.traceId);
    for (const c of [a!, b!]) {
      const mine = events.filter((e) => e.traceId === c.traceId);
      expect(mine.length).toBeGreaterThanOrEqual(4);
      for (const e of mine) {
        expect(e.runId).toBe(c.runId);
        expect(e.sessionId).toBe('eval:run-key-0001');
        expect(e.agent).toEqual({ id: 'support-agent', version: '7' });
      }
      const start = mine.find((e) => e.type === 'run.start');
      expect(start && start.type === 'run.start' ? start.name : '').toBe(`eval authoring-a/${c.id ?? c.name}`);
      expect(start!.spanId).toBe(c.runId);
    }
    // every event belongs to a case (no stray runs)
    expect(new Set(events.map((e) => e.traceId))).toEqual(new Set([a!.traceId, b!.traceId]));
  });

  it('budget cases are traced too; without telemetry no ids and no events (D24)', async () => {
    const { events, telemetry } = collect();
    const traced = await evalBudget({ telemetry, cases: [{ name: 'hops', given: loopForever, expect: { code: 'BUDGET_EXCEEDED' } }], tools: [noop] });
    expect(traced.cases[0]!.pass).toBe(true);
    expect(traced.cases[0]!.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(events.every((e) => e.traceId === traced.cases[0]!.traceId && e.sessionId === `eval:${traced.runKey}`)).toBe(true);
    expect(events.find((e) => e.type === 'run.start')).toBeDefined();

    const before = events.length;
    const plain = await evalBudget({ cases: [{ name: 'hops', given: loopForever, expect: { code: 'BUDGET_EXCEEDED' } }], tools: [noop] });
    expect(plain.cases[0]).toEqual({ name: 'hops', pass: true, metric: expect.any(String), detail: expect.any(String) });
    expect(plain.suite).toBe('budget');
    expect(events.length).toBe(before);
  });

  it('retrieval carries no trace; suite names default to the family and are checked', async () => {
    const r = await evalRetrieval({ retrieve: async () => [{ ref: 'kb-1', content: 'reset password' }], cases: [{ name: 'q', given: 'x', expect: 'reset' }] });
    expect(r.suite).toBe('retrieval');
    expect(r.runKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.cases[0]).toEqual({ name: 'q', pass: true, metric: expect.any(String), detail: '' });
    const withId = await evalRetrieval({ retrieve: async () => [], cases: [{ name: 'q', id: 'case-q', given: 'x', expect: 'reset' }] });
    expect(withId.cases[0]!.id).toBe('case-q');
    await expect(evalRetrieval({ suite: 'Bad Suite', retrieve: async () => [], cases: [] })).rejects.toThrow(TypeError);
    await expect(evalRetrieval({ runKey: 'short', retrieve: async () => [], cases: [] })).rejects.toThrow(TypeError);
  });

  it('a judge that returns a plain error list still works (released shape)', async () => {
    const r = await evalAuthoring({ cases: [{ name: 'x', provider: new MockProvider(answer('ok')), tools: [], judge: () => [] }] });
    expect(r.passed).toBe(true);
    expect(r.cases[0]!.scores).toBeUndefined();
    expect(r.cases[0]!.traceId).toBeUndefined();
  });
});

const result = (suite: string, cases: EvalResult['cases'], runKey = 'rk-00000001'): EvalResult => ({ suite, cases, passRate: 1, passed: true, runKey });

describe('results body and fit step (8.1 items 2, 4, 13, 15)', () => {
  it('builds one D1 body per suite with meta, merges same-suite results, drops passing text', () => {
    const runs = buildEvalRuns([
      result('a', [{ name: 'one', pass: true, metric: 'm', detail: 'd', traceId: 'a'.repeat(32), runId: 'b'.repeat(16), scores: { exact: 1 } }]),
      result('a', [{ name: 'two', pass: false, metric: 'm2', detail: 'd2' }]),
      result('b', [{ name: 'one', pass: false, metric: 'mb', detail: '' }], 'rk-00000002'),
    ], { git: { sha: 'abcdef1', ref: 'refs/heads/main' }, agent: { id: 'support-agent', version: '3', alias: 'prod' } });
    expect(runs).toHaveLength(2);
    expect(runs[0]).toEqual({
      runKey: 'rk-00000001', suite: 'a', git: { sha: 'abcdef1', ref: 'refs/heads/main' }, agent: { id: 'support-agent', version: '3', alias: 'prod' },
      cases: [
        { id: 'one', pass: true, scores: { exact: 1 }, traceId: 'a'.repeat(32), runId: 'b'.repeat(16) },
        { id: 'two', pass: false, metric: 'm2', detail: 'd2' },
      ],
    });
    expect(runs[1]!.runKey).toBe('rk-00000002');
    expect(runs[1]!.cases).toEqual([{ id: 'one', pass: false, metric: 'mb' }]);
  });

  it('refuses duplicate case ids in one suite (also across merged results)', () => {
    expect(() => buildEvalRuns([result('a', [{ name: 'x', pass: true, metric: '', detail: '' }]), result('a', [{ name: 'x', pass: false, metric: '', detail: '' }])]))
      .toThrow(expect.objectContaining({ code: 'EVAL_DUPLICATE_CASE', path: 'cases[1].id' }));
  });

  it('refuses a secret in an identifier by path and class, never echoing it; redacts free text', () => {
    const key = 'sk-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
    let err: unknown;
    try { buildEvalRuns([result('a', [{ name: `case ${key}`, pass: true, metric: '', detail: '' }])]); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(EvalLocalError);
    expect((err as EvalLocalError).code).toBe('EVAL_SECRET');
    expect((err as EvalLocalError).message).not.toContain(key);
    expect((err as EvalLocalError).message).toContain('cases[0].id');
    const [run] = buildEvalRuns([result('a', [{ name: 'c', pass: false, metric: `m ${key}`, detail: `model said "${key}"\u0000` }])]);
    expect(JSON.stringify(run)).not.toContain(key);
    expect(run!.cases[0]!.detail).toContain('[REDACTED:');
    expect(run!.cases[0]!.detail).toContain('\uFFFD');
  });

  it('refuses poison identifiers and out-of-range scores locally', () => {
    const base: EvalRunBody = { runKey: 'rk-00000001', suite: 'a', cases: [{ id: 'x', pass: true }] };
    expect(() => checkRunBody({ ...base, cases: [{ id: 'a\u0000', pass: true }] })).toThrow(/U\+0000/);
    expect(() => checkRunBody({ ...base, cases: [{ id: '\ud800', pass: true }] })).toThrow(/lone surrogate/);
    expect(() => checkRunBody({ ...base, cases: [{ id: 'x', pass: true, scores: { exact: 1.5 } }] })).toThrow(/\[0, 1\]/);
    expect(() => checkRunBody({ ...base, cases: [{ id: 'x', pass: true, scores: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}`, 0])) }] })).toThrow(/at most 8/);
    expect(() => checkRunBody({ ...base, cases: [] })).toThrow(expect.objectContaining({ code: 'EVAL_NO_CASES' }));
    expect(() => checkRunBody({ ...base, cases: Array.from({ length: 1001 }, (_, i) => ({ id: `c${i}`, pass: true })) })).toThrow(/at most 1000/);
  });

  it('cuts text by code points with an ellipsis', () => {
    expect(cutText('abcdef', 4)).toBe('abc…');
    expect(cutText('\u{1F600}'.repeat(5), 3)).toBe('\u{1F600}\u{1F600}…');
    expect(cutText('abc', 3)).toBe('abc');
  });

  // p5's worst cases: 1,000 cases with 128-emoji ids, 8 long score names and text at the limits
  const four = '\u{1F600}';
  const worstScores = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i).padStart(32, 'x'), 0.12345678901234568]));
  const worstRun = (text: (i: number) => string, pass = false): EvalRunBody => ({
    runKey: 'r'.repeat(64), suite: 's'.repeat(128), git: { sha: 'a'.repeat(40), ref: four.repeat(200) },
    agent: { id: 'a'.repeat(128), version: four.repeat(128), alias: 'a'.repeat(32) },
    cases: Array.from({ length: 1000 }, (_, i) => ({ id: `${String(i).padStart(4, '0')}${four.repeat(124)}`, pass, scores: worstScores, traceId: 'ab'.repeat(16), metric: text(i), detail: text(i) })),
  });

  it('fits p5 worst cases under 1 MiB by shortening failing text evenly (4-byte and control-char text)', () => {
    for (const t of [() => four.repeat(1000), () => '\u001f'.repeat(1000)]) {
      const f = fitBody(worstRun(t));
      expect(f.bytes).toBeLessThanOrEqual(EVAL_BODY_MAX_BYTES);
      expect(Buffer.byteLength(JSON.stringify(f.body))).toBe(f.bytes);
      expect(f.shortened).toBe(true);
      const lens = new Set(f.body.cases.map((c) => (c.detail ?? '').length));
      expect(lens.size).toBe(1); // evenly
      expect(f.body.cases[0]!.detail?.endsWith('…') ?? true).toBe(true);
    }
    // passing cases lose their text and fit without shortening
    const p = fitBody(worstRun(() => four.repeat(1000), true));
    expect(p.shortened).toBe(false);
    expect(p.body.cases.every((c) => c.metric === undefined && c.detail === undefined)).toBe(true);
  });

  it('refuses locally when even text-free the run is over the limit', () => {
    const f = () => fitBody(worstRun(() => 'x'), 500_000);
    expect(f).toThrow(expect.objectContaining({ code: 'EVAL_TOO_LARGE' }));
  });

  it('caps metric at 200 and detail at 1,000 code points even when the body is small', () => {
    const f = fitBody({ runKey: 'rk-00000001', suite: 'a', cases: [{ id: 'x', pass: false, metric: 'm'.repeat(300), detail: 'd'.repeat(2000) }] });
    expect([...f.body.cases[0]!.metric!].length).toBe(200);
    expect([...f.body.cases[0]!.detail!].length).toBe(1000);
  });

  it('writeResults writes the envelope; a second write keeps the runKey; parse re-checks and re-fits', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-evals-'));
    try {
      const results = [result('a', [{ name: 'x', pass: false, metric: 'm', detail: 'd' }], 'rk-stable-01')];
      const path = join(dir, 'sub', 'eval-results.json');
      await writeResults(path, results, { git: { sha: 'abcdef1' } });
      const first = readFileSync(path, 'utf8');
      await writeResults(path, results, { git: { sha: 'abcdef1' } });
      expect(readFileSync(path, 'utf8')).toBe(first);
      const parsed = parseResultsFile(first);
      expect(parsed.runs[0]!.runKey).toBe('rk-stable-01');
      expect(parsed.runs[0]!.git).toEqual({ sha: 'abcdef1' });
      expect(() => parseResultsFile('{')).toThrow(expect.objectContaining({ code: 'EVAL_INVALID' }));
      expect(() => parseResultsFile('{"stewardEvalResults":1,"runs":[]}')).toThrow(expect.objectContaining({ code: 'EVAL_NO_CASES' }));
      const twice = JSON.stringify({ stewardEvalResults: 1, runs: [JSON.parse(first).runs[0], JSON.parse(first).runs[0]] });
      expect(() => parseResultsFile(twice)).toThrow(/one run per suite/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── reporter (8.1 items 3, 8, D20) ─────────────────────────────────────────

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
interface Fake { url: string; bodies: Buffer[]; auth: string[]; paths: string[]; close(): Promise<void> }

async function fakeConsole(replies: Reply[]): Promise<Fake> {
  const bodies: Buffer[] = [];
  const auth: string[] = [];
  const paths: string[] = [];
  let i = 0;
  const server: Server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      bodies.push(Buffer.concat(chunks));
      auth.push(String(req.headers.authorization));
      paths.push(String(req.url));
      const r = replies[Math.min(i, replies.length - 1)]!;
      i += 1;
      res.writeHead(r.status, { 'content-type': 'application/json', ...(r.headers ?? {}) });
      res.end(r.body === undefined ? '' : JSON.stringify(r.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}/console`, bodies, auth, paths, close: () => new Promise<void>((r) => { server.close(() => r()); }) };
}

const KEY = 'stw_k1234567_' + 'S'.repeat(40);
const ANSWER = { id: 'r1', suite: 'a', verdict: 'pass', reasons: [], passRate: 1, cases: 1, passed: 1, scoreMeans: {}, baseline: null, url: null, replayed: false };
const RUN: EvalRunBody = { runKey: 'rk-00000001', suite: 'a', cases: [{ id: 'x', pass: false, metric: 'secret-ish case text', detail: 'model output' }] };

describe('evalReporter (8.1 items 3, 8)', () => {
  it('retries 5xx and 429 with the same bytes and runKey, honours Retry-After capped at 30 s', async () => {
    const f = await fakeConsole([{ status: 503 }, { status: 429, headers: { 'retry-after': '120' } }, { status: 502, headers: { 'retry-after': '2' } }, { status: 201, body: ANSWER }]);
    const sleeps: number[] = [];
    const lines: string[] = [];
    try {
      const rep = evalReporter({ url: f.url, key: KEY, sleep: async (ms) => { sleeps.push(ms); }, random: () => 0.5, log: (l) => lines.push(l) });
      const out = await rep.postRun(RUN);
      expect(out).toMatchObject({ ok: true, status: 201, attempts: 4, answer: { verdict: 'pass', id: 'r1' } });
      expect(f.bodies).toHaveLength(4);
      for (const b of f.bodies) expect(b.equals(f.bodies[0]!)).toBe(true);
      expect(JSON.parse(f.bodies[0]!.toString()).runKey).toBe('rk-00000001');
      expect(f.paths.every((p) => p === '/console/v1/evals')).toBe(true);
      expect(f.auth.every((a) => a === `Bearer ${KEY}`)).toBe(true);
      expect(sleeps).toEqual([500, 30_000, 2_000]);
      expect(lines).toHaveLength(3);
      for (const l of lines) { expect(l).not.toContain(KEY); expect(l).not.toContain('127.0.0.1'); expect(l).not.toContain('case text'); }
    } finally { await f.close(); }
  });

  it('gives up after 4 attempts as UNREACHABLE; a closed Console is UNREACHABLE too', async () => {
    const f = await fakeConsole([{ status: 500 }]);
    const rep = evalReporter({ url: f.url, key: KEY, sleep: async () => {} });
    expect(await rep.postRun(RUN)).toMatchObject({ ok: false, code: 'UNREACHABLE', status: 500, attempts: 4 });
    expect(f.bodies).toHaveLength(4);
    await f.close();
    const out = await rep.postRun(RUN);
    expect(out).toMatchObject({ ok: false, code: 'UNREACHABLE', attempts: 4 });
    expect(out.ok ? '' : out.message).not.toContain('127.0.0.1');
  });

  it.each([
    [{ status: 422, body: { code: 'EVAL_RUN_MISMATCH', detail: 'runKey reused' } }, 'EVAL_RUN_MISMATCH'],
    [{ status: 404, body: { code: 'NOT_FOUND', detail: 'no route POST /v1/evals' } }, 'EVALS_UNSUPPORTED'],
    [{ status: 403, body: { code: 'KEY_SCOPE', detail: 'this key may not post eval runs' } }, 'KEY_SCOPE'],
    [{ status: 401, body: { code: 'KEY_INVALID' } }, 'KEY_INVALID'],
    [{ status: 409, body: { code: 'EVAL_LIMIT', detail: 'at most 2000 runs per day' } }, 'EVAL_LIMIT'],
    [{ status: 400, body: { code: 'EVAL_SECRET', path: 'cases[0].id', detail: `value ${'x'}` } }, 'EVAL_SECRET'],
    [{ status: 400, body: { code: 'INVALID_REQUEST', detail: 'echo of the body: model output' } }, 'REFUSED'],
  ] as Array<[Reply, string]>)('does not retry %j → %s; messages carry no key, URL or case text', async (reply, code) => {
    const f = await fakeConsole([reply, { status: 201, body: ANSWER }]);
    try {
      const out = await evalReporter({ url: f.url, key: KEY, sleep: async () => {} }).postRun(RUN);
      expect(out).toMatchObject({ ok: false, code, status: reply.status, attempts: 1 });
      expect(f.bodies).toHaveLength(1);
      const msg = out.ok ? '' : out.message;
      expect(msg).not.toContain(KEY);
      expect(msg).not.toContain('127.0.0.1');
      expect(msg).not.toContain('model output');
    } finally { await f.close(); }
  });

  it('report() posts one run per suite and never throws (local refusal as an outcome)', async () => {
    const f = await fakeConsole([{ status: 201, body: ANSWER }]);
    try {
      const rep = evalReporter({ url: f.url, key: KEY, sleep: async () => {} });
      const outs = await rep.report([result('a', [{ name: 'x', pass: true, metric: '', detail: '' }]), result('b', [{ name: 'y', pass: true, metric: '', detail: '' }], 'rk-00000002')]);
      expect(outs.map((o) => o.ok)).toEqual([true, true]);
      expect(f.bodies.map((b) => JSON.parse(b.toString()).suite)).toEqual(['a', 'b']);
      const dup = await rep.report([result('a', [{ name: 'x', pass: true, metric: '', detail: '' }, { name: 'x', pass: true, metric: '', detail: '' }])]);
      expect(dup).toMatchObject([{ ok: false, code: 'EVAL_DUPLICATE_CASE' }]);
      expect(f.bodies).toHaveLength(2);
    } finally { await f.close(); }
  });

  it('an unreadable 2xx answer is INVALID_ANSWER, not a pass', async () => {
    const f = await fakeConsole([{ status: 201, body: { hello: 1 } }]);
    try {
      expect(await evalReporter({ url: f.url, key: KEY }).postRun(RUN)).toMatchObject({ ok: false, code: 'INVALID_ANSWER' });
    } finally { await f.close(); }
  });

  it('URL and key errors never echo the value', () => {
    const bad = 'ht!tp://user:pw@secret-host.example/x';
    for (const u of [bad, 'ftp://secret-host.example', 'https://u:p@secret-host.example', 'https://secret-host.example/v1/events', 'https://secret-host.example/?k=1']) {
      let err: unknown;
      try { evalBaseUrl(u, 'STEWARD_CONSOLE_URL'); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(EvalConfigError);
      expect((err as Error).message).toMatch(/^invalid STEWARD_CONSOLE_URL/);
      expect((err as Error).message).not.toContain('secret-host');
    }
    expect(() => evalReporter({ url: 'https://c.example', key: `${KEY} x` })).toThrow(EvalConfigError);
    try { evalReporter({ url: 'https://c.example', key: `${KEY} x` }); } catch (e) { expect((e as Error).message).not.toContain(KEY); }
    expect(evalBaseUrl('https://c.example/prefix')).toBe('https://c.example/prefix/');
  });
});

// ── CI environment (8.1 items 11, 16; p10r4's table) ───────────────────────

describe('git ref and trace project from the CI environment', () => {
  const files: Record<string, string> = {
    '/ev/pr12.json': JSON.stringify({ pull_request: { number: 12 } }),
    '/ev/pr9.json': JSON.stringify({ pull_request: { number: 9 } }),
  };
  const read = (p: string): string => { const v = files[p]; if (v === undefined) throw new Error('ENOENT'); return v; };
  const GH = (name: string, ref: string, ev?: string) => ({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: name, GITHUB_REF: ref, GITHUB_HEAD_REF: 'feature-branch', ...(ev ? { GITHUB_EVENT_PATH: ev } : {}) });
  it.each([
    ['GitHub push to main', GH('push', 'refs/heads/main'), 'refs/heads/main'],
    ['GitHub schedule', GH('schedule', 'refs/heads/main'), 'refs/heads/main'],
    ['GitHub workflow_dispatch', GH('workflow_dispatch', 'refs/heads/main'), 'refs/heads/main'],
    ['GitHub pull_request #12', GH('pull_request', 'refs/pull/12/merge', '/ev/pr12.json'), 'refs/pull/12/merge'],
    ['GitHub pull_request_target #9 (GITHUB_REF is the base)', GH('pull_request_target', 'refs/heads/main', '/ev/pr9.json'), 'refs/pull/9/merge'],
    ['GitHub pull_request_target, event file missing', GH('pull_request_target', 'refs/heads/main', '/ev/missing.json'), undefined],
    ['GitHub pull_request, no event path', GH('pull_request', 'refs/pull/3/merge'), undefined],
    ['GitHub workflow_run', GH('workflow_run', 'refs/heads/main'), undefined],
    ['GitHub issue_comment', GH('issue_comment', 'refs/heads/main'), undefined],
    ['GitHub merge_group', GH('merge_group', 'refs/heads/gh-readonly-queue/main/pr-5-abc'), undefined],
    ['GitHub unknown event', GH('repository_dispatch', 'refs/heads/main'), undefined],
    ['GitHub issue_comment + override', { ...GH('issue_comment', 'refs/heads/main'), STEWARD_EVAL_GIT_REF: 'refs/pull/4/merge' }, 'refs/pull/4/merge'],
    ['GitLab push', { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'push', CI_COMMIT_BRANCH: 'main' }, 'refs/heads/main'],
    ['GitLab schedule', { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'schedule', CI_COMMIT_BRANCH: 'main' }, 'refs/heads/main'],
    ['GitLab web', { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'web', CI_COMMIT_BRANCH: 'dev' }, 'refs/heads/dev'],
    ['GitLab merge request !7', { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'merge_request_event', CI_MERGE_REQUEST_IID: '7' }, 'refs/merge-requests/7/head'],
    ['GitLab tag push', { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'push', CI_COMMIT_TAG: 'v1.2.0' }, 'refs/tags/v1.2.0'],
    ['GitLab trigger (unknown source)', { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'trigger', CI_COMMIT_BRANCH: 'main' }, undefined],
    ['no CI env', {}, undefined],
  ] as Array<[string, Record<string, string>, string | undefined]>)('%s', (_name, env, want) => {
    expect(gitRefFromEnv(env, read)).toBe(want);
  });

  it('withCiEnv fills sha+ref and traceProject only where the file leaves them open', () => {
    const env = { ...GH('push', 'refs/heads/main'), GITHUB_SHA: 'a'.repeat(40), STEWARD_EVAL_TRACE_PROJECT: 'evals-traces' };
    expect(gitShaFromEnv(env)).toBe('a'.repeat(40));
    expect(withCiEnv(RUN, env, read)).toMatchObject({ git: { sha: 'a'.repeat(40), ref: 'refs/heads/main' }, traceProject: 'evals-traces' });
    expect(withCiEnv({ ...RUN, git: { sha: 'abcdef1' } }, env, read).git).toEqual({ sha: 'abcdef1', ref: 'refs/heads/main' });
    expect(withCiEnv({ ...RUN, git: { sha: 'abcdef1', ref: 'refs/heads/x' }, traceProject: 'mine' }, env, read)).toMatchObject({ git: { ref: 'refs/heads/x' }, traceProject: 'mine' });
    expect(withCiEnv(RUN, {}, read)).toEqual(RUN);
  });

  it('a malformed, null or non-numeric event file gives no ref (never GITHUB_REF)', () => {
    const odd: Record<string, string> = { '/ev/bad.json': '{not json', '/ev/null.json': 'null', '/ev/str.json': JSON.stringify({ pull_request: { number: '12' } }), '/ev/neg.json': JSON.stringify({ pull_request: { number: -1 } }) };
    const r2 = (p: string): string => { const v = odd[p]; if (v === undefined) throw new Error('ENOENT'); return v; };
    for (const f of Object.keys(odd)) {
      for (const ev of ['pull_request', 'pull_request_target']) expect(gitRefFromEnv(GH(ev, 'refs/heads/main', f), r2)).toBeUndefined();
    }
    expect(gitRefFromEnv({ ...GH('pull_request_target', 'refs/heads/main'), GITHUB_EVENT_PATH: '' }, r2)).toBeUndefined();
  });
});

// ── code review (8.1) findings ─────────────────────────────────────────────

describe('code review (8.1)', () => {
  it('R1 released API: a v0.13 caller compiles and gets the released case keys', async () => {
    const judge: (r: { answer: string; messages: unknown[] }) => string[] = () => [];
    const input: AuthoringEvalInput = { cases: [{ name: 'x', provider: new MockProvider(answer('ok')), tools: [], judge }], threshold: 1 };
    const r: EvalResult = await evalAuthoring(input);
    const c: { name: string; pass: boolean; metric: string; detail: string } = r.cases[0]!;
    expect(Object.keys(c).sort()).toEqual(['detail', 'metric', 'name', 'pass']);
    const b = await evalBudget({ cases: [{ name: 'hops', given: loopForever, expect: { code: 'BUDGET_EXCEEDED' } }], tools: [noop] });
    expect(Object.keys(b.cases[0]!).sort()).toEqual(['detail', 'metric', 'name', 'pass']);
  });

  it('R2 a score name that looks like a secret is refused by path and class (D9)', () => {
    const name = 'sk-' + 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o';
    let err: unknown;
    try { checkRunBody({ runKey: 'rk-00000001', suite: 'a', cases: [{ id: 'x', pass: true, scores: { [name]: 1 } }] }); } catch (e) { err = e; }
    expect(err).toMatchObject({ code: 'EVAL_SECRET' });
    expect((err as Error).message).not.toContain(name);
  });

  it('R3 null or non-object parts of a run are EVAL_INVALID, never a TypeError (exit 4, not 3)', () => {
    const base = { runKey: 'rk-00000001', suite: 'a', cases: [{ id: 'x', pass: true }] };
    for (const bad of [{ ...base, git: null }, { ...base, agent: null }, { ...base, git: 'abc' }, { ...base, cases: [null] }, { ...base, cases: ['x'] }, { ...base, cases: [{ id: 'x', pass: true, scores: null }] }]) {
      expect(() => checkRunBody(bad as unknown as EvalRunBody)).toThrow(EvalLocalError);
    }
  });

  it('R4 a refused suite is never echoed in the outcome (a secret-looking suite name)', async () => {
    const secret = 'sk-' + 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
    const out = await evalReporter({ url: 'http://127.0.0.1:9', key: KEY }).postRun({ ...RUN, suite: secret });
    expect(out).toMatchObject({ ok: false, code: 'EVAL_SECRET', attempts: 0 });
    expect(JSON.stringify(out)).not.toContain(secret);
  });

  it('R5 a connection lost while reading the answer is retried (same bytes), not INVALID_ANSWER', async () => {
    const bodies: Buffer[] = [];
    let n = 0;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        bodies.push(Buffer.concat(chunks));
        n += 1;
        if (n === 1) {
          res.writeHead(201, { 'content-type': 'application/json', 'content-length': '500' });
          res.write('{"id":"r1",');
          setTimeout(() => res.socket?.destroy(), 20);
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...ANSWER, replayed: true }));
      });
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const out = await evalReporter({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key: KEY, sleep: async () => {} }).postRun(RUN);
      expect(out).toMatchObject({ ok: true, status: 200, attempts: 2, answer: { replayed: true } });
      expect(bodies).toHaveLength(2);
      expect(bodies[0]!.equals(bodies[1]!)).toBe(true);
    } finally {
      await new Promise<void>((ok) => { server.close(() => ok()); });
    }
  });

  it('R6 a redirect is not followed: REFUSED with a hint, one request only', async () => {
    const f = await fakeConsole([{ status: 307, headers: { location: 'http://127.0.0.1:9/elsewhere' } }, { status: 201, body: ANSWER }]);
    try {
      const out = await evalReporter({ url: f.url, key: KEY, sleep: async () => {} }).postRun(RUN);
      expect(out).toMatchObject({ ok: false, code: 'REFUSED', status: 307, attempts: 1 });
      expect(out.ok ? '' : out.message).toContain('redirect');
      expect(out.ok ? '' : out.message).not.toContain('127.0.0.1');
      expect(f.bodies).toHaveLength(1);
    } finally { await f.close(); }
  });

  it('R7 a 200 replay is a success with the stored verdict', async () => {
    const f = await fakeConsole([{ status: 200, body: { ...ANSWER, verdict: 'fail', replayed: true } }]);
    try {
      expect(await evalReporter({ url: f.url, key: KEY }).postRun(RUN)).toMatchObject({ ok: true, status: 200, answer: { verdict: 'fail', replayed: true } });
    } finally { await f.close(); }
  });
});
