/** Console stage 6.1 — the `steward.approvals` interceptor against a fake Console (plan
 *  20261222T101016Z-butler-console-v1-phase-6, §6.2, §8, §12 done-when 3–9, D6, D9, D11, D17, D19).
 *  The fake is a real `node:http` server on port 0 that keeps approval rows like the 6.2 routes (§6.3): the server's own
 *  expiry (`clamp(expiresInMs, 1 s, 30 min)` on its clock), a long-poll held until a decision or `min(wait, expiry)`,
 *  `DELETE` (cancel, or `?reason=too_late`). Scripted overrides answer chosen requests with a status, a delay or a hang. */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { consoleExporter, type ConsoleExporter, type ConsoleExporterOptions } from '../src/console/exporter.ts';
import { APPROVAL_MAX_EXPIRES_MS, checkApprovalsOptions, type ApprovalSettleInfo, type ApprovalWaitInfo, type ApprovalsOptions } from '../src/console/approvals.ts';
import { runLoop, LoopError, type LoopResult, type LoopTool } from '../src/loop.ts';
import { MockProvider, type ScriptedTurn } from '../src/provider/mock.ts';
import { createTelemetry, type Interceptor } from '../src/telemetry/hooks.ts';
import type { StewardEvent } from '../src/telemetry/events.ts';
import { memorySink } from '../src/telemetry/sinks/sqlite.ts';
import { normalise } from './contracts/record.ts';

const KEY = 'stw_k1_secretvalue';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------- fake Console
interface Row {
  id: string; spanId: string; runId: string; traceId: string; tool: string; args: string; argsRedactions: number; argsTruncated: boolean;
  state: 'pending' | 'approved' | 'denied' | 'edited' | 'expired' | 'cancelled'; expiresAt: number;
  decision?: { by: string; reason?: string; editedArgs?: Record<string, unknown> }; outcome?: 'too_late';
}
interface Req { method: string; path: string; query: string; at: number; body: Record<string, unknown> | null; auth: string | undefined }
type Override = { status: number; body?: unknown; headers?: Record<string, string>; delayMs?: number } | 'hang' | 'reset' | undefined;

interface Fake {
  url: string; reqs: Req[]; rows: Map<string, Row>;
  /** override the n-th (1-based) POST /v1/approvals */
  post: (n: number, body: Record<string, unknown>) => Override;
  /** override the n-th GET /v1/approvals/:id */
  get: (n: number) => Override;
  /** delay a non-pending poll answer (p6 case 2: a slow answer) */
  answerDelayMs: number;
  decide(id: string, state: 'approved' | 'denied' | 'edited', decision?: Row['decision']): void;
  /** the first row created, once it exists */
  row(n?: number): Promise<Row>;
  approvals(method?: string): Req[];
  close(): Promise<void>;
}

const fakes: Fake[] = [];
afterEach(async () => { while (fakes.length) await fakes.pop()!.close(); });

async function fakeConsole(): Promise<Fake> {
  const rows = new Map<string, Row>();
  const waiters = new Map<string, Set<() => void>>();
  const wake = (id: string) => { for (const w of [...(waiters.get(id) ?? [])]) w(); };
  let posts = 0; let gets = 0; let seq = 0;
  const sockets = new Set<import('node:net').Socket>();
  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const view = (r: Row) => {
    if (r.state === 'pending' && Date.now() >= r.expiresAt) r.state = 'expired'; // D10: expired by predicate, written when touched
    return { id: r.id, state: r.state, expiresAt: new Date(r.expiresAt).toISOString(), ...(r.decision ? { decision: r.decision } : {}) };
  };
  const applyOverride = async (o: Override, res: ServerResponse, req: IncomingMessage): Promise<boolean> => {
    if (o === undefined) return false;
    if (o === 'hang') { req.socket.on('close', () => undefined); return true; }
    if (o === 'reset') { req.socket.destroy(); return true; }
    if (o.delayMs) await sleep(o.delayMs);
    send(res, o.status, o.body ?? { error: 'scripted' }, o.headers);
    return true;
  };
  const f: Fake = {
    url: '', reqs: [], rows, answerDelayMs: 0,
    post: () => undefined, get: () => undefined,
    decide(id, state, decision) {
      const r = rows.get(id)!;
      if (r.state !== 'pending' || Date.now() >= r.expiresAt) throw new Error(`fake: decision refused on ${r.state} / expired`); // the server fence (D17)
      r.state = state; r.decision = decision ?? { by: 'admin' };
      wake(id);
    },
    async row(n = 1) {
      for (let i = 0; i < 400; i++) { const r = [...rows.values()][n - 1]; if (r) return r; await sleep(10); }
      throw new Error('fake: no row');
    },
    approvals: (method) => f.reqs.filter((q) => q.path.startsWith('/v1/approvals') && (method === undefined || q.method === method)),
    close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => void (async () => {
      const [path, query = ''] = (req.url ?? '').split('?');
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown> | null = null;
      try { body = raw ? JSON.parse(raw) as Record<string, unknown> : null; } catch { body = null; }
      f.reqs.push({ method: req.method ?? '', path: path!, query, at: Date.now(), body, auth: req.headers.authorization });
      if (path === '/v1/events') { send(res, 200, { accepted: (body?.['events'] as unknown[] | undefined)?.length ?? 0, rejected: [] }); return; }
      if (req.method === 'POST' && path === '/v1/approvals') {
        posts += 1;
        if (await applyOverride(f.post(posts, body ?? {}), res, req)) return;
        const b = body!;
        const existing = [...rows.values()].find((r) => r.spanId === b['spanId']);
        if (existing) { send(res, 200, view(existing)); return; }
        const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
        const ms = Math.min(Math.max(Number(b['expiresInMs']), 1_000), 1_800_000);
        const r: Row = { id, spanId: String(b['spanId']), runId: String(b['runId']), traceId: String(b['traceId']), tool: String(b['tool']), args: String(b['args']), argsRedactions: Number(b['argsRedactions']), argsTruncated: b['argsTruncated'] === true, state: 'pending', expiresAt: Date.now() + ms };
        rows.set(id, r);
        send(res, 201, view(r));
        return;
      }
      const m = /^\/v1\/approvals\/([^/]+)$/.exec(path!);
      const r = m ? rows.get(decodeURIComponent(m[1]!)) : undefined;
      if (req.method === 'GET' && m) {
        gets += 1;
        if (await applyOverride(f.get(gets), res, req)) return;
        if (!r) { send(res, 404, { code: 'NOT_FOUND' }); return; }
        const wait = Number(new URLSearchParams(query).get('wait') ?? 0) * 1000;
        if (view(r).state === 'pending') {
          await new Promise<void>((done) => {
            const set = waiters.get(r.id) ?? new Set(); waiters.set(r.id, set);
            const fin = () => { clearTimeout(t); set.delete(fin); done(); };
            const t = setTimeout(fin, Math.max(0, Math.min(wait, r.expiresAt - Date.now() + 20)));
            set.add(fin);
            res.on('close', fin);
          });
        }
        const v = view(r);
        if (v.state !== 'pending' && f.answerDelayMs) await sleep(f.answerDelayMs);
        send(res, 200, v);
        return;
      }
      if (req.method === 'DELETE' && m) {
        if (!r) { send(res, 404, { code: 'NOT_FOUND' }); return; }
        const reason = new URLSearchParams(query).get('reason');
        if (reason === 'too_late') { if (r.state === 'approved' || r.state === 'edited') r.outcome = 'too_late'; }
        else if (view(r).state === 'pending') { r.state = 'cancelled'; wake(r.id); }
        send(res, 200, { state: r.state });
        return;
      }
      send(res, 404, { code: 'NOT_FOUND' });
    })());
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  f.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fakes.push(f);
  return f;
}

// ---------------------------------------------------------------------------------------------- the app under test
const toolCall = (name: string, args: Record<string, unknown>): ScriptedTurn => ({ kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

interface Outcome {
  result: LoopResult | LoopError; ran: Array<Record<string, unknown>>; events: StewardEvent[]; logs: string[]; ms: number;
  toolEnd: Record<string, unknown>; exp: ConsoleExporter;
}

async function gatedRun(f: Fake, o: {
  approvals?: ApprovalsOptions | undefined; tool?: string; args?: Record<string, unknown>; wallMs?: number; reserveMs?: number;
  signal?: AbortSignal; wrap?: (ic: Interceptor) => Interceptor; exp?: ConsoleExporter; extra?: Partial<ConsoleExporterOptions>;
}): Promise<Outcome> {
  const logs: string[] = [];
  const exp = o.exp ?? consoleExporter({ url: `${f.url}/v1/events`, key: KEY, flushMs: 60_000, log: (l) => logs.push(l), ...(o.approvals !== undefined ? { approvals: o.approvals } : {}), ...o.extra });
  const events: StewardEvent[] = [];
  const ran: Array<Record<string, unknown>> = [];
  const tool = o.tool ?? 'send_email';
  const tools: LoopTool[] = ['send_email', 'read_file'].map((name) => ({ name, description: name, parameters: { type: 'object' }, async execute(a) { ran.push({ name, ...a }); return `${name} done`; } }));
  const ics = exp.interceptors.map((ic) => (o.wrap ? o.wrap(ic) : ic));
  const telemetry = createTelemetry({ projectId: 'p', observers: [(e) => events.push(e)], interceptors: ics });
  const t0 = Date.now();
  let result: LoopResult | LoopError;
  try {
    result = await runLoop('sys', 'go', {
      provider: new MockProvider([toolCall(tool, o.args ?? { to: 'ops@example.com' }), { kind: 'assistant', content: 'done' }, { kind: 'assistant', content: 'done' }]),
      tools, telemetry, budget: { wallMs: o.wallMs ?? 20_000 },
      ...(o.reserveMs !== undefined ? { finalAnswer: { reserveMs: o.reserveMs, prompt: 'answer now' } } : {}),
      ...(o.signal ? { signal: o.signal } : {}),
    });
  } catch (e) { result = e as LoopError; }
  const ms = Date.now() - t0;
  const toolEnd = events.find((e) => e.type === 'tool.end') as unknown as Record<string, unknown>;
  return { result, ran, events, logs, ms, toolEnd, exp };
}

const obsOf = (r: LoopResult | LoopError): string => {
  const msgs: Array<{ role: string; content: unknown }> = r instanceof LoopError ? r.partial : r.messages;
  return String(msgs.find((m) => m.role === 'tool')?.content ?? '');
};

const gate: ApprovalsOptions = { tools: ['send_email'], pollWaitS: 2 };

// ---------------------------------------------------------------------------------------------- tests
describe('approvals: approve, deny, edit (done-when 3)', () => {
  it('approve → the tool runs with the original args; the POST carries the span, run, redacted args and the key', async () => {
    const f = await fakeConsole();
    const run = gatedRun(f, { approvals: gate, args: { to: 'ops@example.com', auth: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789' } });
    const row = await f.row();
    await sleep(100);
    f.decide(row.id, 'approved');
    const out = await run;
    expect(out.ran).toEqual([{ name: 'send_email', to: 'ops@example.com', auth: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789' }]);
    expect((out.result as LoopResult).answer).toBe('done');
    const post = f.approvals('POST')[0]!;
    expect(post.auth).toBe(`Bearer ${KEY}`);
    expect(post.body).toMatchObject({ spanId: out.toolEnd['spanId'], runId: out.toolEnd['runId'], traceId: out.toolEnd['traceId'], tool: 'send_email', argsRedactions: 1, argsTruncated: false });
    expect(String(post.body!['args'])).toContain('[REDACTED:bearer]');
    expect(String(post.body!['args'])).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789'); // the raw secret never leaves the process
    expect(out.toolEnd).toMatchObject({ status: 'ok', decisions: [{ hook: 'steward.approvals', action: 'allow' }] });
    expect(f.approvals('GET')[0]!.query).toBe('wait=2');
    expect(out.exp.stats()).toMatchObject({ approvalsRequested: 1, approvalsApproved: 1, approvalErrors: 0 });
    expect(out.logs).toEqual([]);
  });

  it('deny → the tool does not run; the observation names the approver and the reason', async () => {
    const f = await fakeConsole();
    const run = gatedRun(f, { approvals: gate });
    f.decide((await f.row()).id, 'denied', { by: 'Ana', reason: 'not on a Friday' });
    const out = await run;
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: denied by Ana: not on a Friday');
    expect(out.toolEnd).toMatchObject({ status: 'denied', errorCode: 'HOOK_DENIED' });
    expect(out.exp.stats()).toMatchObject({ approvalsDenied: 1 });
  });

  it('edit → the tool runs with the edited args, not the original', async () => {
    const f = await fakeConsole();
    const run = gatedRun(f, { approvals: gate });
    f.decide((await f.row()).id, 'edited', { by: 'Ana', editedArgs: { to: 'team@example.com' } });
    const out = await run;
    expect(out.ran).toEqual([{ name: 'send_email', to: 'team@example.com' }]);
    expect(out.toolEnd).toMatchObject({ status: 'ok', decisions: [{ hook: 'steward.approvals', action: 'modify' }] });
    expect(out.exp.stats()).toMatchObject({ approvalsEdited: 1 });
  });

  it('a predicate gates by args; a non-gated tool is untouched: no request, the tool runs (done-when 9)', async () => {
    const f = await fakeConsole();
    const out = await gatedRun(f, { approvals: { tools: (t, a) => t === 'send_email' && a['to'] !== 'ops@example.com' }, tool: 'send_email' });
    expect(out.ran).toEqual([{ name: 'send_email', to: 'ops@example.com' }]);
    const other = await gatedRun(f, { approvals: gate, tool: 'read_file', args: { path: 'a.txt' } });
    expect(other.ran).toEqual([{ name: 'read_file', path: 'a.txt' }]);
    expect(f.approvals()).toEqual([]);
  });
});

describe('approvals: the tools predicate gets the call\'s trace (steward serve S2, option 1)', () => {
  it('a three-argument predicate receives { traceId } of the run making the call; a two-argument one still works', async () => {
    const f = await fakeConsole();
    const seen: Array<{ traceId: string }> = [];
    const out = await gatedRun(f, { approvals: { tools: (_t, _a, ctx) => { seen.push(ctx); return false; } }, tool: 'send_email' });
    expect(out.ran).toEqual([{ name: 'send_email', to: 'ops@example.com' }]);
    const runTrace = out.events.find((e) => e.type === 'run.start')!.traceId;
    expect(seen).toEqual([{ traceId: runTrace }]);
    const two = await gatedRun(f, { approvals: { tools: (t: string) => t === 'nothing' }, tool: 'send_email' });
    expect(two.ran).toEqual([{ name: 'send_email', to: 'ops@example.com' }]);
    expect(f.approvals()).toEqual([]);
  });
});

describe('approvals: expiry (done-when 4)', () => {
  it('no answer → denied at the local deadline, the tool never runs, the run ends at the wall', async () => {
    const f = await fakeConsole();
    f.get = () => 'hang'; // a Console that never answers the poll: only the SDK's own deadline ends the wait
    const out = await gatedRun(f, { approvals: gate, wallMs: 2_500 });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    expect((out.result as LoopError).code).toBe('BUDGET_EXCEEDED');
    expect(out.ms).toBeGreaterThanOrEqual(2_450);
    expect(out.ms).toBeLessThan(2_500 + 300);
    expect(out.exp.stats()).toMatchObject({ approvalsRequested: 1, approvalsExpired: 1 });
  });

  it('no decision → the server expires the row 1 s before the SDK\'s deadline: denied then', async () => {
    const f = await fakeConsole();
    const out = await gatedRun(f, { approvals: gate, wallMs: 2_500 });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    expect(out.ms).toBeGreaterThanOrEqual(1_400);
    expect(out.ms).toBeLessThan(2_000);
  });

  it('the server says expired → denied at once', async () => {
    const f = await fakeConsole();
    f.get = () => ({ status: 200, body: { id: 'x', state: 'expired', expiresAt: new Date().toISOString() } });
    const out = await gatedRun(f, { approvals: gate });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    expect(out.ms).toBeLessThan(1_000);
  });

  it('expiresInMs is capped at 30 min, and counts from the work deadline (wall minus the final-answer reserve)', async () => {
    const f = await fakeConsole();
    f.post = () => ({ status: 200, body: { id: 'a1', state: 'pending' } });
    f.get = () => ({ status: 200, body: { id: 'a1', state: 'approved' } });
    await gatedRun(f, { approvals: gate, wallMs: 3 * 3_600_000 });
    expect(f.approvals('POST')[0]!.body!['expiresInMs']).toBe(APPROVAL_MAX_EXPIRES_MS);
    const t = Date.now();
    await gatedRun(f, { approvals: gate, wallMs: 60_000, reserveMs: 20_000 });
    const sent = Number(f.approvals('POST')[1]!.body!['expiresInMs']);
    expect(sent).toBeLessThanOrEqual(60_000 - 20_000 - 1_000);
    expect(sent).toBeGreaterThanOrEqual(60_000 - 20_000 - 1_000 - (Date.now() - t)); // ≥: whole ms, the run can take 0 ms
  });

  it('expiresInMs is recomputed on every POST attempt (two POSTs delayed 1.5 s each, then 503)', async () => {
    const f = await fakeConsole();
    f.post = (n) => (n <= 2 ? { status: 503, delayMs: 1_500, headers: { 'retry-after': '0' } } : undefined);
    const run = gatedRun(f, { approvals: gate, wallMs: 10_000 });
    const row = await f.row();
    f.decide(row.id, 'approved');
    const out = await run;
    expect(out.ran.length).toBe(1);
    const sent = f.approvals('POST').map((q) => Number(q.body!['expiresInMs']));
    expect(sent.length).toBe(3);
    expect(sent[0]! - sent[1]!).toBeGreaterThanOrEqual(1_450);
    expect(sent[1]! - sent[2]!).toBeGreaterThanOrEqual(1_450);
  }, 15_000);

  it('expiresInMs ≤ 0 → denied without any request', async () => {
    const f = await fakeConsole();
    const out = await gatedRun(f, { approvals: gate, wallMs: 900 });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    expect(f.approvals()).toEqual([]);
  });

  it('retries stop when expiresInMs reaches 0 (Console down) and deny "approval timed out"', async () => {
    const f = await fakeConsole();
    f.post = () => ({ status: 503 });
    const out = await gatedRun(f, { approvals: gate, wallMs: 2_500 });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    const sent = f.approvals('POST').map((q) => Number(q.body!['expiresInMs']));
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.every((v) => v > 0)).toBe(true);
    expect(out.ms).toBeLessThan(2_500 + 300);
  });
});

describe('approvals: the SDK fence and the too-late report (done-when 4, D17, D19, p6 case 2)', () => {
  /** p6 case 2: the hook's wall timer is late (a busy process), so a legal approve's slow answer is READ after the
   *  SDK's deadline. The wrapper hands the interceptor the caller's signal only, as the p6 prototype had. */
  const lateTimer = (ic: Interceptor): Interceptor => ({
    ...ic,
    beforeToolCall: (ctx, v) => ic.beforeToolCall!.call(ic, { ...ctx, signal: new AbortController().signal }, v),
  });

  it('an approve that reaches the SDK after its deadline → denied APPROVAL_TOO_LATE, the tool never runs, the row is reported', async () => {
    const f = await fakeConsole();
    f.answerDelayMs = 1_500;
    const run = gatedRun(f, { approvals: { ...gate, pollWaitS: 5 }, wallMs: 3_000, wrap: lateTimer }); // the poll's own 6 s timeout stays out of the way
    const row = await f.row();
    await sleep(Math.max(0, row.expiresAt - Date.now() - 100)); // legal: 100 ms before the server's expiry
    f.decide(row.id, 'approved');
    const out = await run;
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    expect(out.toolEnd).toMatchObject({ status: 'denied', errorCode: 'APPROVAL_TOO_LATE', decisions: [{ hook: 'steward.approvals', action: 'deny', reason: 'approval timed out', code: 'APPROVAL_TOO_LATE' }] });
    expect(f.approvals('DELETE').map((q) => q.query)).toEqual(['reason=too_late']);
    expect(row.state).toBe('approved');
    expect(row.outcome).toBe('too_late');
    expect(out.exp.stats()).toMatchObject({ approvalsExpired: 1, approvalsApproved: 0 });
  }, 10_000);

  it('the wall timer cuts a poll in flight: "approval timed out", the too-late report is sent for the row, the tool never runs', async () => {
    const f = await fakeConsole();
    f.get = () => 'hang'; // the poll is in flight when the hook's wall timer fires
    const out = await gatedRun(f, { approvals: { ...gate, pollWaitS: 25 }, wallMs: 2_500 });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    expect(out.toolEnd).toMatchObject({ status: 'denied', decisions: [{ hook: 'steward.approvals', action: 'deny', reason: 'approval timed out' }] });
    expect(out.ms).toBeLessThan(2_500 + 300);
    const row = await f.row();
    for (let i = 0; i < 100 && f.approvals('DELETE').length === 0; i++) await sleep(10);
    expect(f.approvals('DELETE').map((q) => [q.path, q.query])).toEqual([[`/v1/approvals/${row.id}`, 'reason=too_late']]);
    expect(f.approvals('GET').length).toBe(1); // one long-poll, cut by the wall (not answered, not retried)
  });

  it('a slow DENY after the deadline is also APPROVAL_TOO_LATE, but sends no report', async () => {
    const f = await fakeConsole();
    f.answerDelayMs = 1_500;
    const run = gatedRun(f, { approvals: { ...gate, pollWaitS: 5 }, wallMs: 3_000, wrap: lateTimer }); // the poll's own 6 s timeout stays out of the way
    const row = await f.row();
    await sleep(Math.max(0, row.expiresAt - Date.now() - 100));
    f.decide(row.id, 'denied', { by: 'Ana', reason: 'no' });
    const out = await run;
    expect(out.toolEnd).toMatchObject({ status: 'denied', errorCode: 'APPROVAL_TOO_LATE' });
    expect(f.approvals('DELETE')).toEqual([]);
  }, 10_000);

  it('with the real hook signal the wall cuts the slow answer: denied "approval timed out" and the too-late report is still sent', async () => {
    const f = await fakeConsole();
    f.answerDelayMs = 1_500;
    const run = gatedRun(f, { approvals: gate, wallMs: 3_000 });
    const row = await f.row();
    await sleep(Math.max(0, row.expiresAt - Date.now() - 100));
    f.decide(row.id, 'approved');
    const out = await run;
    expect(out.ran).toEqual([]);
    expect(out.ms).toBeLessThan(3_000 + 300);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    for (let i = 0; i < 100 && row.outcome === undefined; i++) await sleep(10);
    expect(row.outcome).toBe('too_late');
  }, 10_000);
});

describe('approvals: Stop (done-when 5)', () => {
  it('Stop while waiting → DELETE sent, the row is cancelled, the run ends ABORTED within 1 s', async () => {
    const f = await fakeConsole();
    const ac = new AbortController();
    const run = gatedRun(f, { approvals: gate, signal: ac.signal });
    const row = await f.row();
    await sleep(200);
    const t = Date.now();
    ac.abort();
    const out = await run;
    expect(Date.now() - t).toBeLessThan(1_000);
    expect((out.result as LoopError).code).toBe('ABORTED');
    expect(out.ran).toEqual([]);
    expect(f.approvals('DELETE').map((q) => q.query)).toEqual(['']);
    expect(row.state).toBe('cancelled');
    expect(out.toolEnd).toMatchObject({ status: 'denied', decisions: [{ hook: 'steward.approvals', action: 'deny', reason: 'aborted' }] });
    expect(out.exp.stats()).toMatchObject({ approvalsCancelled: 1 });
  });

  it('the exporter closes while a call waits → denied, and the row is cancelled (not left pending for an approver)', async () => {
    const f = await fakeConsole();
    const exp = consoleExporter({ url: `${f.url}/v1/events`, key: KEY, flushMs: 60_000, log: () => undefined, approvals: gate });
    const run = gatedRun(f, { exp });
    const row = await f.row();
    await sleep(200);
    await exp.close();
    const out = await run;
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approvals unavailable: exporter closed');
    expect(f.approvals('DELETE').map((q) => q.query)).toEqual(['']);
    expect(row.state).toBe('cancelled');
  });

  it('a cancelled answer (cancelled elsewhere) → "approval cancelled"', async () => {
    const f = await fakeConsole();
    f.get = () => ({ status: 200, body: { id: 'x', state: 'cancelled' } });
    const out = await gatedRun(f, { approvals: gate });
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval cancelled');
  });
});

describe('approvals: Console down, 503, 429 (done-when 6)', () => {
  it('network errors, 503 SHUTTING_DOWN and 429 with Retry-After → keeps polling, then the approve runs the tool', async () => {
    const f = await fakeConsole();
    f.post = (n) => (n === 1 ? 'reset' : n === 2 ? { status: 429, headers: { 'retry-after': '1' } } : undefined);
    f.get = (n) => (n === 1 ? 'reset' : n === 2 ? { status: 503, body: { code: 'SHUTTING_DOWN' }, headers: { 'retry-after': '1' } } : n === 3 ? { status: 503, body: { code: 'APPROVAL_WAITS_FULL' } } : undefined);
    const run = gatedRun(f, { approvals: gate, wallMs: 15_000 });
    const row = await f.row();
    for (let i = 0; i < 400 && f.approvals('GET').length < 4; i++) await sleep(10);
    f.decide(row.id, 'approved');
    const out = await run;
    expect(out.ran.length).toBe(1);
    const posts = f.approvals('POST');
    expect(posts.length).toBe(3);
    expect(posts[2]!.at - posts[1]!.at).toBeGreaterThanOrEqual(950); // Retry-After: 1
    expect(f.approvals('GET').length).toBeGreaterThanOrEqual(4);
    expect(out.exp.stats()).toMatchObject({ approvalErrors: 0, approvalsApproved: 1 });
  }, 15_000);

  it('Console unreachable for the whole wait → retried until expiry, then "approval timed out"', async () => {
    const f = await fakeConsole();
    const url = f.url;
    await f.close(); fakes.pop();
    const dead = { url, approvals: () => [] } as unknown as Fake;
    const out = await gatedRun(dead, { approvals: gate, wallMs: 2_000 });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    expect(out.ms).toBeGreaterThanOrEqual(900); // not denied at the first network error
    expect(out.exp.stats()).toMatchObject({ approvalsExpired: 1, approvalErrors: 0 });
  });
});

describe('approvals: fail closed (done-when 7)', () => {
  it('404 (Console 0.3.0) → every gated call denied "approvals unavailable: 404", one log line, never the key', async () => {
    const f = await fakeConsole();
    f.post = () => ({ status: 404, body: { code: 'NOT_FOUND' } });
    const first = await gatedRun(f, { approvals: gate });
    const second = await gatedRun(f, { approvals: gate, exp: first.exp });
    for (const o of [first, second]) {
      expect(o.ran).toEqual([]);
      expect(obsOf(o.result)).toBe('error: refused by steward.approvals: approvals unavailable: 404');
    }
    expect(first.logs.length + second.logs.length).toBe(1);
    expect(first.logs.join('')).not.toContain('secretvalue');
    expect(first.exp.stats()).toMatchObject({ approvalErrors: 2, approvalsRequested: 0 });
  });

  it('401 on the poll → denied, one log line', async () => {
    const f = await fakeConsole();
    f.get = () => ({ status: 401, body: { code: 'UNAUTHORIZED' } });
    const out = await gatedRun(f, { approvals: gate });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approvals unavailable: 401');
    expect(out.logs.length).toBe(1);
    expect(out.logs[0]).not.toContain('secretvalue');
  });

  it('an unknown state or an unreadable answer → denied', async () => {
    const f = await fakeConsole();
    f.get = (n) => (n === 1 ? { status: 200, body: { id: 'x', state: 'suspended' } } : { status: 200, body: { id: 'x', state: 'edited', decision: { editedArgs: 'not an object' } } });
    const a = await gatedRun(f, { approvals: gate });
    expect(obsOf(a.result)).toMatch(/^error: refused by steward.approvals: approvals unavailable: unknown state/);
    const b = await gatedRun(f, { approvals: gate });
    expect(b.ran).toEqual([]);
    expect(obsOf(b.result)).toBe('error: refused by steward.approvals: approvals unavailable: unreadable answer');
  });

  it('the app\'s redact throws → denied, nothing is sent (the raw args never leave the process)', async () => {
    const f = await fakeConsole();
    const out = await gatedRun(f, { approvals: { ...gate, redact: () => { throw new Error('boom ops@example.com'); } } });
    expect(out.ran).toEqual([]);
    expect(obsOf(out.result)).toBe('error: refused by steward.approvals: approvals unavailable: the args could not be redacted');
    expect(f.approvals()).toEqual([]);
    expect(out.logs.length).toBe(1);
    expect(out.logs[0]).not.toContain('ops@example.com');
  });

  it('args over 64 KiB are cut and flagged', async () => {
    const f = await fakeConsole();
    f.get = () => ({ status: 200, body: { id: 'x', state: 'approved' } });
    await gatedRun(f, { approvals: gate, args: { body: 'é'.repeat(70_000) } });
    const post = f.approvals('POST')[0]!.body!;
    expect(post['argsTruncated']).toBe(true);
    expect(Buffer.byteLength(String(post['args']))).toBeLessThanOrEqual(65_536);
    expect(Buffer.byteLength(String(post['args']))).toBeGreaterThan(60_000);
  });

  it('a bad approvals option throws at app start', () => {
    expect(() => consoleExporter({ url: 'http://x/v1/events', key: KEY, approvals: { tools: 'send_email' } as unknown as ApprovalsOptions })).toThrow(/approvals.tools/);
    expect(() => consoleExporter({ url: 'http://x/v1/events', key: KEY, approvals: { tools: [], pollWaitS: 26 } })).toThrow(/pollWaitS/);
  });
});

describe('approvals: off means off (done-when 8)', () => {
  async function twin(withExporter: boolean, f: Fake) {
    const exp = withExporter ? consoleExporter({ url: `${f.url}/v1/events`, key: KEY, flushMs: 60_000, log: () => undefined }) : undefined;
    const mem = memorySink();
    const telemetry = createTelemetry({ projectId: 'p', observers: [mem.observe], interceptors: exp ? [...exp.interceptors] : [] });
    const onEvent: unknown[] = [];
    const tools: LoopTool[] = [{ name: 'send_email', description: 'x', parameters: { type: 'object' }, async execute() { return 'sent'; } }];
    const r = await runLoop('sys', 'go', { provider: new MockProvider([toolCall('send_email', { to: 'a' }), toolCall('nope', {}), { kind: 'assistant', content: 'done' }]), tools, telemetry, onEvent: (e) => onEvent.push(e) });
    await exp?.close();
    return { result: { ...r, wallMs: 0 }, onEvent, stream: normalise(mem.events.map((e) => JSON.parse(JSON.stringify(e)) as StewardEvent)), interceptors: exp?.interceptors.length ?? 0, stats: exp?.stats() };
  }

  it('an exporter without `approvals` adds no interceptor and changes nothing in the run', async () => {
    const f = await fakeConsole();
    const off = await twin(false, f);
    const on = await twin(true, f);
    expect(on.interceptors).toBe(0);
    expect(on.result).toEqual(off.result);
    expect(on.onEvent).toEqual(off.onEvent);
    expect(on.stream).toEqual(off.stream);
    expect(f.approvals()).toEqual([]);
    expect(on.stats).toMatchObject({ approvalsRequested: 0, approvalsApproved: 0, approvalsDenied: 0, approvalsEdited: 0, approvalsExpired: 0, approvalsCancelled: 0, approvalErrors: 0 });
  });
});

describe('approvals: restart (D11)', () => {
  it('a process that died mid-wait is not resumed: the new process\'s run posts a new row and ignores the old decision', async () => {
    const f = await fakeConsole();
    // process 1: waiting, then gone (a crash: no Stop, and nothing reaches the network any more, so no DELETE)
    let dead = false;
    const fetchImpl: typeof fetch = (input, init) => (dead ? Promise.reject(new TypeError('process gone')) : fetch(input, init));
    const exp1 = consoleExporter({ url: `${f.url}/v1/events`, key: KEY, flushMs: 60_000, log: () => undefined, approvals: gate, fetchImpl });
    const run1 = gatedRun(f, { exp: exp1 });
    const old = await f.row(1);
    dead = true;
    await exp1.close(10);
    const out1 = await run1;
    expect(out1.ran).toEqual([]);
    expect(f.approvals('DELETE')).toEqual([]);
    expect(old.state).toBe('pending');
    f.decide(old.id, 'approved'); // a decision on the "app gone" row changes nothing in any app
    // process 2: the same scripted run
    const t2 = Date.now();
    const run2 = gatedRun(f, { approvals: gate });
    const fresh = await f.row(2);
    expect(fresh.id).not.toBe(old.id);
    expect(fresh.runId).not.toBe(old.runId);
    expect(fresh.spanId).not.toBe(old.spanId);
    await sleep(300);
    f.decide(fresh.id, 'denied', { by: 'Ana', reason: 'stale' });
    const out2 = await run2;
    expect(out2.ran).toEqual([]);
    expect(obsOf(out2.result)).toBe('error: refused by steward.approvals: denied by Ana: stale');
    expect(f.approvals().filter((q) => q.path.endsWith(old.id) && q.at >= t2)).toEqual([]); // nobody asks for the old row again
  });
});

describe('approvals: onWait / onSettle (steward serve S1, D12)', () => {
  type W = ApprovalWaitInfo; type S = ApprovalSettleInfo;
  const watched = (extra: Partial<ApprovalsOptions> = {}) => {
    const order: string[] = []; const waits: W[] = []; const settles: S[] = [];
    const approvals: ApprovalsOptions = { ...gate, onWait: (i) => { order.push('wait'); waits.push(i); }, onSettle: (i) => { order.push('settle'); settles.push(i); }, ...extra };
    return { approvals, order, waits, settles };
  };

  it('approve: onWait once when the row exists (id, tool, run, span, expiresAt), onSettle once after with the outcome', async () => {
    const f = await fakeConsole();
    const w = watched();
    const t0 = Date.now();
    const run = gatedRun(f, { approvals: w.approvals });
    const row = await f.row();
    await sleep(100);
    expect(w.waits).toHaveLength(1);
    expect(w.settles).toHaveLength(0); // still waiting
    f.decide(row.id, 'approved');
    const out = await run;
    expect(w.order).toEqual(['wait', 'settle']);
    expect(w.waits[0]).toEqual({ approvalId: row.id, tool: 'send_email', runId: out.toolEnd['runId'], spanId: out.toolEnd['spanId'], traceId: out.toolEnd['traceId'], expiresAt: expect.any(String) });
    const exp = Date.parse(w.waits[0]!.expiresAt);
    expect(exp).toBeGreaterThan(t0);
    expect(exp).toBeLessThanOrEqual(Date.now() + 20_000);
    expect(w.settles[0]).toEqual({ approvalId: row.id, tool: 'send_email', runId: out.toolEnd['runId'], spanId: out.toolEnd['spanId'], traceId: out.toolEnd['traceId'], outcome: 'approved' });
    expect(JSON.stringify(w.waits)).not.toContain('ops@example.com'); // the args never reach the callbacks
  });

  it.each([
    ['denied', (f: Fake, id: string) => f.decide(id, 'denied', { by: 'Ana', reason: 'no' })],
    ['edited', (f: Fake, id: string) => f.decide(id, 'edited', { by: 'Ana', editedArgs: { to: 'x@example.com' } })],
  ] as const)('%s → onSettle outcome %s', async (outcome, act) => {
    const f = await fakeConsole();
    const w = watched();
    const run = gatedRun(f, { approvals: w.approvals });
    act(f, (await f.row()).id);
    await run;
    expect(w.settles.map((s) => s.outcome)).toEqual([outcome]);
    expect(w.waits).toHaveLength(1);
  });

  it('expired (the server says so), cancelled (Stop) and error (401 on the poll) each settle once', async () => {
    const f1 = await fakeConsole();
    f1.get = () => ({ status: 200, body: { id: 'x', state: 'expired' } });
    const w1 = watched();
    await gatedRun(f1, { approvals: w1.approvals });
    expect(w1.settles.map((s) => s.outcome)).toEqual(['expired']);

    const f2 = await fakeConsole();
    const w2 = watched();
    const ac = new AbortController();
    const run = gatedRun(f2, { approvals: w2.approvals, signal: ac.signal });
    await f2.row();
    await sleep(150);
    ac.abort();
    await run;
    expect(w2.settles.map((s) => s.outcome)).toEqual(['cancelled']);

    const f3 = await fakeConsole();
    f3.get = () => ({ status: 401, body: { code: 'UNAUTHORIZED' } });
    const w3 = watched();
    await gatedRun(f3, { approvals: w3.approvals });
    expect(w3.order).toEqual(['wait', 'settle']);
    expect(w3.settles.map((s) => s.outcome)).toEqual(['error']);
  });

  it('a call that is not gated, or whose row was never created (404), fires neither', async () => {
    const f = await fakeConsole();
    const w = watched();
    await gatedRun(f, { approvals: w.approvals, tool: 'read_file' });
    f.post = () => ({ status: 404, body: { code: 'NOT_FOUND' } });
    await gatedRun(f, { approvals: w.approvals });
    expect(w.order).toEqual([]);
  });

  it('throwing or rejecting callbacks never reach the run: the approve still runs the tool; one log line per callback', async () => {
    const f = await fakeConsole();
    const approvals: ApprovalsOptions = {
      ...gate,
      onWait: () => { throw new Error(`boom ${KEY}`); },
      onSettle: () => Promise.reject(new Error('async boom')),
    };
    const first = gatedRun(f, { approvals });
    f.decide((await f.row(1)).id, 'approved');
    const a = await first;
    const second = gatedRun(f, { exp: a.exp });
    f.decide((await f.row(2)).id, 'approved');
    const b = await second;
    expect([...a.ran, ...b.ran].map((r) => r['name'])).toEqual(['send_email', 'send_email']);
    await sleep(20); // the rejected promise's catch runs on a later tick
    const lines = a.logs.filter((l) => /onWait|onSettle/.test(l));
    expect(lines).toHaveLength(2);
    expect(lines.join('\n')).not.toContain('secretvalue');
    expect(a.exp.stats()).toMatchObject({ approvalsApproved: 2, approvalErrors: 0 });
  });

  it('a non-function onWait or onSettle throws at app start', () => {
    expect(() => checkApprovalsOptions({ tools: ['x'], onWait: 'nope' })).toThrow(/onWait/);
    expect(() => checkApprovalsOptions({ tools: ['x'], onSettle: 1 })).toThrow(/onSettle/);
  });
});

describe('approvals: onSettle on the remaining ways out (review L4): each settles exactly once', () => {
  const watch = () => {
    const waits: ApprovalWaitInfo[] = []; const settles: ApprovalSettleInfo[] = [];
    return { waits, settles, approvals: { ...gate, pollWaitS: 5, onWait: (i: ApprovalWaitInfo) => { waits.push(i); }, onSettle: (i: ApprovalSettleInfo) => { settles.push(i); } } satisfies ApprovalsOptions };
  };
  const until = async (cond: () => boolean): Promise<void> => { const end = Date.now() + 10_000; while (!cond()) { if (Date.now() > end) throw new Error('condition not met in time'); await sleep(10); } };

  it('the exporter closes while a call waits → error, once', async () => {
    const f = await fakeConsole();
    const w = watch();
    const exp = consoleExporter({ url: `${f.url}/v1/events`, key: KEY, flushMs: 60_000, log: () => undefined, approvals: w.approvals });
    const run = gatedRun(f, { exp });
    await until(() => w.waits.length === 1); // the wait has begun (the row exists): no timing guess
    await exp.close();
    await run;
    expect(w.settles.map((s) => s.outcome)).toEqual(['error']);
    expect(w.settles[0]!.approvalId).toBe(w.waits[0]!.approvalId);
  });

  it('the run\'s wall ends the wait (the Console never answers) → expired, once', async () => {
    const f = await fakeConsole();
    f.get = () => 'hang';
    const w = watch();
    const out = await gatedRun(f, { approvals: w.approvals, wallMs: 1_500 });
    expect(out.ran).toEqual([]);
    expect(w.waits).toHaveLength(1);
    expect(w.settles.map((s) => s.outcome)).toEqual(['expired']);
  });

  it('an approve read after the SDK\'s deadline (APPROVAL_TOO_LATE) → expired, once, and the tool never runs', async () => {
    const f = await fakeConsole();
    f.answerDelayMs = 3_000; // the approve is given at once, but its answer reaches the SDK after the 2 s work deadline
    const w = watch();
    const lateTimer = (ic: Interceptor): Interceptor => ({ ...ic, beforeToolCall: (ctx, v) => ic.beforeToolCall!.call(ic, { ...ctx, signal: new AbortController().signal }, v) });
    const run = gatedRun(f, { approvals: w.approvals, wallMs: 2_000, wrap: lateTimer });
    f.decide((await f.row()).id, 'approved');
    const out = await run;
    expect(out.ran).toEqual([]);
    expect(out.toolEnd).toMatchObject({ errorCode: 'APPROVAL_TOO_LATE' });
    expect(w.settles.map((s) => s.outcome)).toEqual(['expired']);
  }, 15_000);
});
