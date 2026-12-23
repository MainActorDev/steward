// p6: end to end, the repo's runLoop + a PROTOTYPE of the 6.1 approvals interceptor (plan §6.2) against a STUB of the
// 6.2 /v1/approvals routes (plan §6.3, D5–D7, D10) on PG 17. HookCtx has no signal/deadlineAt yet, so the prototype
// gets them from the probe (closure), as 6.1 will from the loop.
//  1 fence: an admin approves 200 ms after the server's expiry → 409 APPROVAL_EXPIRED; the SDK's poll answers
//    `expired` → deny; the tool never runs.            1b break: no server expiry → the late approve wins, tool runs.
//  2 SDK fence: a legal approve whose answer reaches the SDK after its local deadline (stub delays the poll answer)
//    → the interceptor denies; tool never runs.        2b break: no post-answer deadline check → tool runs late.
//  3 restart mid-wait: the app process is SIGKILLed while waiting; the row stays pending, its last poll ages ("app
//    gone"), a decision on it is accepted and nothing runs; the restarted app's run gets new run/span ids → a new row.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runLoop } from '../../../../../src/loop.ts';
import { MockProvider } from '../../../../../src/provider/mock.ts';
import { createTelemetry, type Interceptor } from '../../../../../src/telemetry/hooks.ts';
const require = createRequire(fileURLToPath(new URL('../../../../../console/server/package.json', import.meta.url)));
const Fastify = require('fastify'); const { Pool, Client } = require('pg');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ prototype SDK interceptor (plan §6.2)
function approvals(o: { base: string; signal: AbortSignal; deadlineAt: number; pollWaitS: number; postAnswerCheck?: boolean; log?: (s: string) => void }): Interceptor {
  return { name: 'steward.approvals', async beforeToolCall(ctx, call) {
    const expiresInMs = Math.min(30 * 60_000, o.deadlineAt - Date.now() - 1_000);
    if (expiresInMs <= 0) return { action: 'deny', reason: 'approval timed out' };
    const r = await fetch(`${o.base}/v1/approvals`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spanId: ctx.spanId, runId: ctx.runId, tool: call.tool, args: JSON.stringify(call.args), expiresInMs }) });
    if (r.status !== 200 && r.status !== 201) return { action: 'deny', reason: `approvals unavailable: ${r.status}` };
    const { id } = await r.json() as { id: string };
    o.log?.(`POSTED ${id} span=${ctx.spanId} run=${ctx.runId}`);
    for (;;) {
      if (o.signal.aborted) { void fetch(`${o.base}/v1/approvals/${id}`, { method: 'DELETE', signal: AbortSignal.timeout(1000) }).catch(() => {}); return { action: 'deny', reason: 'aborted' }; }
      if (Date.now() >= o.deadlineAt) return { action: 'deny', reason: 'approval timed out' };
      let a: { state: string; reason?: string; editedArgs?: Record<string, unknown> };
      try { a = await (await fetch(`${o.base}/v1/approvals/${id}?wait=${o.pollWaitS}`, { signal: AbortSignal.any([o.signal, AbortSignal.timeout(o.pollWaitS * 1000 + 3000)]) })).json() as typeof a; }
      catch { await sleep(250); continue; }
      if (a.state === 'pending') continue;
      if ((o.postAnswerCheck ?? true) && Date.now() >= o.deadlineAt) return { action: 'deny', reason: 'approval timed out' };
      if (a.state === 'approved') return { action: 'allow' };
      if (a.state === 'edited') return { action: 'modify', args: a.editedArgs! };
      return { action: 'deny', reason: a.state === 'denied' ? `denied: ${a.reason ?? ''}` : `approval ${a.state}` };
    }
  } };
}

async function gatedRun(base: string, wallMs: number, pollWaitS: number, postAnswerCheck = true, log?: (s: string) => void) {
  const ran: number[] = []; const t0 = Date.now(); const ac = new AbortController();
  const tel = createTelemetry({ projectId: 'p6', interceptors: [approvals({ base, signal: ac.signal, deadlineAt: t0 + wallMs, pollWaitS, postAnswerCheck, log })] });
  const call = { id: 'c1', type: 'function' as const, function: { name: 'send_email', arguments: '{"to":"ops@example.com"}' } };
  const tools = [{ name: 'send_email', description: 'x', parameters: { type: 'object' }, execute: async () => { ran.push(Date.now() - t0); log?.('TOOL_RAN'); return 'sent'; } }];
  let outcome: string;
  try { await runLoop('s', 'u', { provider: new MockProvider([{ kind: 'assistant', content: null, toolCalls: [call] }, { kind: 'assistant', content: 'done' }]), tools, telemetry: tel, budget: { wallMs: wallMs + 60_000 }, signal: ac.signal }); outcome = 'ok'; }
  catch (e: any) { outcome = e.code; }
  return { toolRanAtMs: ran, outcome, endedAfterMs: Date.now() - t0 };
}

if (process.argv[2] === 'child') { // the app process for case 3
  await gatedRun(process.argv[3]!, 120_000, 1, true, (s) => console.log(s));
  process.exit(0);
}

// ------------------------------------------------------------------ stub of the 6.2 routes
const BASE = process.env.PG_URL ?? 'postgres://postgres@127.0.0.1:55432/postgres'; const DB = `rv6_stub_${Date.now().toString(36)}`;
const adm = new Client({ connectionString: BASE }); await adm.connect(); await adm.query(`CREATE DATABASE ${DB}`); await adm.end();
const pool = new Pool({ connectionString: BASE.replace(/\/[^/]*$/, `/${DB}`), max: 20, connectionTimeoutMillis: 2000 });
await pool.query(`CREATE TABLE approvals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id text NOT NULL, span_id text NOT NULL, run_id text NOT NULL, tool text NOT NULL, args text NOT NULL,
  state text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, last_polled_at timestamptz, decided_at timestamptz, decider text, reason text, UNIQUE (project_id, span_id))`);
const cfg = { fence: true, answerDelayMs: 0, project: 'p6' };
const waiters = new Map<string, Set<() => void>>(); const wake = (id: string) => { for (const f of waiters.get(id) ?? []) f(); };
const app = Fastify();
const read = async (id: string) => (await pool.query(`UPDATE approvals SET last_polled_at = now(), state = CASE WHEN $2 AND state = 'pending' AND expires_at <= now() THEN 'expired' ELSE state END WHERE id = $1
  RETURNING state, reason, greatest(0, extract(epoch FROM expires_at - now()) * 1000)::int AS left_ms`, [id, cfg.fence])).rows[0];
app.post('/v1/approvals', async (req: any, reply: any) => {
  const b = req.body; const r = (await pool.query(`INSERT INTO approvals (project_id, span_id, run_id, tool, args, expires_at) VALUES ($6, $1, $2, $3, $4, now() + make_interval(secs => least(greatest($5::int, 1000), 1800000) / 1000.0))
    ON CONFLICT (project_id, span_id) DO UPDATE SET project_id = EXCLUDED.project_id RETURNING id, state, expires_at, (xmax = 0) AS created`, [b.spanId, b.runId, b.tool, b.args, b.expiresInMs, cfg.project])).rows[0];
  return reply.code(r.created ? 201 : 200).send({ id: r.id, state: r.state, expiresAt: r.expires_at });
});
app.get('/v1/approvals/:id', async (req: any) => {
  const id = req.params.id; let r = await read(id);
  if (r.state === 'pending') {
    const park = Math.min(Number(req.query.wait) * 1000, cfg.fence ? r.left_ms + 20 : Infinity);
    await new Promise<void>((res) => { const done = () => { clearTimeout(t); waiters.get(id)?.delete(done); res(); }; const t = setTimeout(done, park); if (!waiters.has(id)) waiters.set(id, new Set()); waiters.get(id)!.add(done); });
    r = await read(id);
  }
  if (cfg.answerDelayMs && r.state !== 'pending') await sleep(cfg.answerDelayMs);
  return { id, state: r.state, reason: r.reason };
});
app.delete('/v1/approvals/:id', async (req: any) => { const r = (await pool.query(`UPDATE approvals SET state = CASE WHEN state = 'pending' THEN 'cancelled' ELSE state END WHERE id = $1 RETURNING state`, [req.params.id])).rows[0]; wake(req.params.id); return r; });
app.post('/decide/:id', async (req: any, reply: any) => {
  const id = req.params.id; const c = await pool.connect();
  try { await c.query('BEGIN');
    const r = await c.query(`UPDATE approvals SET state = $2, decided_at = now(), decider = 'admin' WHERE id = $1 AND state = 'pending' ${cfg.fence ? 'AND expires_at > now()' : ''} RETURNING state`, [id, req.body.decision]);
    await c.query('COMMIT');
    if (r.rowCount) { wake(id); return { state: r.rows[0].state }; }
    const cur = (await c.query(`SELECT state, expires_at <= now() AS past FROM approvals WHERE id = $1`, [id])).rows[0];
    return reply.code(409).send({ code: (cur.state === 'pending' && cur.past) || cur.state === 'expired' ? 'APPROVAL_EXPIRED' : 'APPROVAL_ALREADY_DECIDED', state: cur.state });
  } finally { c.release(); }
});
await app.listen({ port: 0, host: '127.0.0.1' }); const base = `http://127.0.0.1:${app.server.address().port}`;
const pendingRow = async () => { for (let i = 0; i < 200; i++) { const r = (await pool.query(`SELECT id, extract(epoch FROM expires_at)*1000 AS exp_ms, extract(epoch FROM now())*1000 AS now_ms FROM approvals WHERE state = 'pending' AND project_id = $1 ORDER BY created_at DESC LIMIT 1`, [cfg.project])).rows[0]; if (r) return r; await sleep(25); } throw new Error('no pending row'); };
const decideAt = async (offsetFromExpiryMs: number, decision = 'approved') => { const r = await pendingRow(); await sleep(Math.max(0, Number(r.exp_ms) - Number(r.now_ms) + offsetFromExpiryMs)); const x = await fetch(`${base}/decide/${r.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision }) }); return { status: x.status, body: await x.json() }; };
const out: Record<string, unknown> = { database: DB };
const caseRun = async (name: string, f: { fence: boolean; answerDelayMs: number }, wall: number, offset: number, check = true) => {
  Object.assign(cfg, f, { project: name });
  const [run, decision] = await Promise.all([gatedRun(base, wall, 1, check), decideAt(offset)]);
  out[name] = { serverFence: f.fence, answerDelayMs: f.answerDelayMs, sdkPostAnswerCheck: check, localDeadlineMs: wall, decisionAtServerExpiryPlusMs: offset, decision, run, row: (await pool.query('SELECT state FROM approvals WHERE project_id = $1', [name])).rows[0]?.state };
};
await caseRun('1_fence_late_approve', { fence: true, answerDelayMs: 0 }, 4000, 200);
await caseRun('1b_break_no_server_expiry', { fence: false, answerDelayMs: 0 }, 4000, 200);
await caseRun('2_sdk_fence_slow_answer', { fence: true, answerDelayMs: 1500 }, 4000, -100);
await caseRun('2b_break_no_post_answer_check', { fence: true, answerDelayMs: 1500 }, 4000, -100, false);
// 3 restart mid-wait
Object.assign(cfg, { fence: true, answerDelayMs: 0, project: 'restart' });
const spawnApp = () => { const p = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), 'child', base], { cwd: fileURLToPath(new URL('../../../../../', import.meta.url)) }); let o = ''; p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); return { p, o: () => o }; };
const app1 = spawnApp(); const r1 = await pendingRow(); await sleep(2500); app1.p.kill('SIGKILL'); await new Promise((r) => app1.p.once('exit', r));
await sleep(5000);
const afterKill = (await pool.query(`SELECT state, round(extract(epoch FROM now() - last_polled_at)*1000)::int AS last_poll_age_ms, round(extract(epoch FROM expires_at - now()))::int AS expires_in_s FROM approvals WHERE id = $1`, [r1.id])).rows[0];
const late = await fetch(`${base}/decide/${r1.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'approved' }) });
const lateDecision = { status: late.status, body: await late.json() };
const app2 = spawnApp(); await sleep(2500);
const rows = (await pool.query(`SELECT run_id, span_id, state FROM approvals WHERE project_id = 'restart' ORDER BY created_at`)).rows;
app2.p.kill('SIGKILL'); await new Promise((r) => app2.p.once('exit', r));
out['3_restart_mid_wait'] = { app1Output: app1.o().trim().split('\n'), afterKill, appGoneRule: 'pending AND last_polled_at older than pollWait + 2 s (probe: 3 s)', appGone: afterKill.state === 'pending' && afterKill.last_poll_age_ms > 3000, decisionOnGoneRow: lateDecision, toolRanInApp1: app1.o().includes('TOOL_RAN'),
  afterRestart: { rows: rows.length, distinctRunIds: new Set(rows.map((r: any) => r.run_id)).size, distinctSpanIds: new Set(rows.map((r: any) => r.span_id)).size, states: rows.map((r: any) => r.state) }, app2Output: app2.o().trim().split('\n') };
console.log(JSON.stringify(out, null, 1));
await app.close(); await pool.end();
