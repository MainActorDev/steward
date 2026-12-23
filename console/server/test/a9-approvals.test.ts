/** A9, the Console half (phase-6 plan §3 done-when 1, §13 done-when 14 and 16): the 6.1 SDK from this branch — a real
 *  `runLoop` with `consoleExporter({ approvals })` — against the real Console listening on a port:
 *  - approve → the tool runs with the original args, the row reads `approved`, the trace read shows it on the span;
 *  - deny with a reason → the observation `error: refused by steward.approvals: denied by <label>: <reason>`, no run;
 *  - edit → the tool runs with the edited args;
 *  - an approve whose answer reaches the app after its deadline → the tool does not run and the history row reads
 *    `approved` with `outcome: 'too_late'` ("approved, too late: not run");
 *  - Stop during the wait → the run ends `ABORTED` within 1 s and the row reads `cancelled`;
 *  - a Console without approvals (0.3.0-shaped: `/v1/approvals` → 404) → denied `approvals unavailable: 404`. */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { consoleExporter, createTelemetry, LoopError, MockProvider, runLoop, type ConsoleExporter, type LoopResult, type LoopTool, type StewardEvent } from '@mainactordev/steward';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describeDb('A9: the SDK approvals interceptor against the real Console', () => {
  let db: TestDb;
  let t: TestApp;
  let app: FastifyInstance;
  let base: string;
  let key: string;
  const slow = { on: false };

  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() });
    app = t.app;
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    key = (await seedKey(t.pool, 'a9')).key;
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  /** a fetch that, while `slow.on`, holds back a decided long-poll answer for 3 s (aborted by the request's signal) */
  const fetchImpl: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    if (!slow.on || init?.method !== 'GET' || !String(input).includes('/v1/approvals/')) return res;
    const text = await res.text();
    if (!text.includes('"pending"')) {
      await new Promise<void>((resolve, reject) => {
        const tm = setTimeout(resolve, 3_000);
        init.signal?.addEventListener('abort', () => { clearTimeout(tm); reject(init.signal!.reason); }, { once: true });
      });
    }
    return new Response(text, { status: res.status, headers: res.headers });
  };

  async function gatedRun(o: { url?: string; wallMs?: number; signal?: AbortSignal; onRow?: (id: string) => Promise<void> } = {}): Promise<{ result: LoopResult | LoopError; ran: Record<string, unknown>[]; events: StewardEvent[]; logs: string[]; ms: number; exp: ConsoleExporter }> {
    const logs: string[] = [];
    const exp = consoleExporter({ url: `${o.url ?? base}/v1/events`, key, flushMs: 60_000, log: (l) => logs.push(l), fetchImpl, approvals: { tools: ['send_email'], pollWaitS: 2 } });
    const events: StewardEvent[] = [];
    const ran: Record<string, unknown>[] = [];
    const tools: LoopTool[] = ['send_email'].map((name) => ({ name, description: name, parameters: { type: 'object' }, async execute(a) { ran.push({ ...a }); return 'sent'; } }) as LoopTool);
    const telemetry = createTelemetry({ projectId: 'a9', observers: [(e: StewardEvent) => events.push(e), exp.observe], interceptors: exp.interceptors } as never);
    const before = new Set((await t.pool.query(`SELECT id FROM approvals`)).rows.map((r: { id: string }) => r.id));
    const t0 = Date.now();
    const run = runLoop('sys', 'go', {
      provider: new MockProvider([{ kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'send_email', arguments: JSON.stringify({ to: 'ops@example.com' }) } }] }, { kind: 'assistant', content: 'done' }, { kind: 'assistant', content: 'done' }] as never),
      tools, telemetry, budget: { wallMs: o.wallMs ?? 20_000 }, ...(o.signal ? { signal: o.signal } : {}),
    } as never).catch((e: unknown) => e as LoopError);
    if (o.onRow) {
      let id: string | undefined;
      for (let i = 0; i < 300 && id === undefined; i++) {
        id = (await t.pool.query(`SELECT id FROM approvals WHERE project_id = 'a9'`)).rows.map((r: { id: string }) => r.id).find((x) => !before.has(x));
        if (id === undefined) await sleep(10);
      }
      expect(id, 'the approval row appears').toBeDefined();
      await o.onRow(id!);
    }
    const result = await run;
    const ms = Date.now() - t0;
    await exp.close();
    return { result, ran, events, logs, ms, exp };
  }

  const decide = (id: string, body: unknown) => call(app, 'POST', `/api/projects/a9/approvals/${id}/decision`, { body });
  const obs = (r: LoopResult | LoopError): string => String(((r instanceof LoopError ? r.partial : r.messages) as { role: string; content: unknown }[]).find((m) => m.role === 'tool')?.content ?? '');
  const row = async (id: string) => (await t.pool.query(`SELECT state, outcome, reason, decider_label FROM approvals WHERE id = $1`, [id])).rows[0];

  it('approve → the tool runs with the original args; the trace read shows `approved` on the tool span', async () => {
    let id = '';
    const out = await gatedRun({ onRow: async (x) => { id = x; await sleep(100); expect((await decide(x, { decision: 'approve' })).statusCode).toBe(200); } });
    expect(out.ran).toEqual([{ to: 'ops@example.com' }]);
    expect(await row(id)).toMatchObject({ state: 'approved', outcome: null, decider_label: 'local (logins off)' });
    const runId = out.events.find((e) => e.type === 'run.start')!.runId;
    const tr = await call(app, 'GET', `/api/projects/a9/runs/${runId}/trace`);
    expect(tr.statusCode, tr.body).toBe(200);
    expect(tr.json().spans.find((s: { kind: string }) => s.kind === 'tool').approval).toEqual({ id, state: 'approved', outcome: null, decidedBy: 'local (logins off)', expiresAt: expect.any(String), decidedAppGone: false });
  });

  it('deny with a reason → refused with the reason, the tool does not run', async () => {
    const out = await gatedRun({ onRow: async (x) => { expect((await decide(x, { decision: 'deny', reason: 'not today' })).statusCode).toBe(200); } });
    expect(out.ran).toEqual([]);
    expect(obs(out.result)).toBe('error: refused by steward.approvals: denied by local (logins off): not today');
  });

  it('edit → the tool runs with the edited args', async () => {
    const out = await gatedRun({ onRow: async (x) => { expect((await decide(x, { decision: 'edit', args: { to: 'team@example.com' } })).statusCode).toBe(200); } });
    expect(out.ran).toEqual([{ to: 'team@example.com' }]);
  });

  it('DW 16: an approve that reaches the app after its deadline → not run; history reads approved + outcome too_late', async () => {
    slow.on = true;
    let id = '';
    try {
      const out = await gatedRun({ wallMs: 3_000, onRow: async (x) => { id = x; expect((await decide(x, { decision: 'approve' })).statusCode).toBe(200); } });
      expect(out.ran).toEqual([]);
      expect(obs(out.result)).toBe('error: refused by steward.approvals: approval timed out');
    } finally { slow.on = false; }
    for (let i = 0; i < 100 && (await row(id)).outcome === null; i++) await sleep(20);
    expect(await row(id)).toMatchObject({ state: 'approved', outcome: 'too_late' });
    const h = (await call(app, 'GET', '/api/projects/a9/approvals?state=decided')).json();
    expect(h.approvals.find((a: { id: string }) => a.id === id)).toMatchObject({ state: 'approved', outcome: 'too_late' });
  }, 15_000);

  it('Stop during the wait → ABORTED within 1 s; the row reads cancelled', async () => {
    const ac = new AbortController();
    let id = '';
    let stoppedAt = 0;
    const out = await gatedRun({ signal: ac.signal, onRow: async (x) => { id = x; await sleep(300); stoppedAt = Date.now(); ac.abort(); } });
    expect(out.result).toBeInstanceOf(LoopError);
    expect((out.result as LoopError).code).toBe('ABORTED');
    expect(Date.now() - stoppedAt).toBeLessThan(1_000 + 500); // incl. the exporter's close()
    expect(out.ran).toEqual([]);
    for (let i = 0; i < 100 && (await row(id)).state === 'pending'; i++) await sleep(10);
    expect((await row(id)).state).toBe('cancelled');
  });

  it('a 0.3.0-shaped Console (`/v1/approvals` → 404 with a valid key) → denied `approvals unavailable: 404`, not run', async () => {
    const old: Server = createServer((req, res) => {
      if (req.url?.startsWith('/v1/events')) { req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"accepted":0,"rejected":[]}'); }); return; }
      res.writeHead(404, { 'content-type': 'application/problem+json' }); res.end('{"type":"about:blank","title":"Not Found","status":404,"code":"NOT_FOUND"}');
    });
    await new Promise<void>((r) => old.listen(0, '127.0.0.1', r));
    try {
      const out = await gatedRun({ url: `http://127.0.0.1:${(old.address() as AddressInfo).port}` });
      expect(out.ran).toEqual([]);
      expect(obs(out.result)).toBe('error: refused by steward.approvals: approvals unavailable: 404');
      expect(out.logs.filter((l) => l.includes('approvals')).length).toBe(1);
    } finally { await new Promise((r) => old.close(r)); }
  });
});
