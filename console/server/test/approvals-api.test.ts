/** `/api` approvals, the SSE `approvals` event and the trace read's `approval` field (phase-6 plan §13 done-when 5,
 *  6, 7, 8, 10, 16, 17, 21; D7, D8, D10–D14, D17; V8–V12, W4):
 *  - D7: 20 concurrent decisions (two admins, approve vs deny) → one state change, one audit row, quiet losers (no
 *    warn/error log line); the winner repeating its decision → 200; the parked poll is answered with the decided row
 *    (the wake comes after the commit);
 *  - D17 server fence: a decision after `expires_at` → 409 `APPROVAL_EXPIRED` and the poll answers `expired`;
 *  - D8 + V8: edit refused on redacted or cut args, on a secret, on U+0000 / a lone surrogate in a key or value (field
 *    named, the value never reaches SQL); `reason` ≤ 500; an edit stores `edited_args` and the poll gets them;
 *  - roles and fences: member 403, cross-site 403 `CSRF` (row stays pending), malformed and foreign ids 404;
 *  - inbox (soonest expiry first, `appGone`, server `now`) and history (newest first, paged, `outcome`, and pending rows
 *    past their expiry that nobody read, listed `expired` — the chunk-A condition);
 *  - SSE: `approvals { projects: { <id>: true } }` on create, decision, cancel, expiry write and the too-late report, and
 *    only to streams whose `liveCanRead` allows the project (V11);
 *  - trace read: `approval: { id, state, outcome }` on gated tool spans, one approvals query per read (W4). */

import { request, type IncomingMessage } from 'node:http';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE } from '../src/accounts/sessions.ts';
import { call, login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { ApprovalsResponse, TraceResponse } from '../src/read/schemas.ts';

const PW = 'correct horse battery staple';

interface Sse { events: { event: string; data: unknown }[]; close(): void }
function openLive(port: number, cookie: string): Promise<Sse> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/live', headers: { accept: 'text/event-stream', cookie: `${SESSION_COOKIE}=${cookie}` } }, (res: IncomingMessage) => {
      const s: Sse = { events: [], close: () => req.destroy() };
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        let k: number;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, k); buf = buf.slice(k + 2);
          const ev = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (ev) s.events.push({ event: ev, data: data ? JSON.parse(data) : null });
        }
      });
      res.on('error', () => undefined);
      resolve(s);
    });
    req.on('error', reject);
    req.end();
  });
}

let spanSeq = 0;
const span = (): string => (0x3000000000000 + ++spanSeq).toString(16).padStart(16, '0');

describeDb('/api approvals', () => {
  let db: TestDb;
  let t: TestApp;
  let app: FastifyInstance;
  let port: number;
  let admin: string;
  let admin2: string;
  let member: string;
  let keyA: string;
  let keyHidden: string;
  const logs: string[] = [];
  const params: unknown[][] = [];

  /** a pending row through the real POST (the redaction pass runs) */
  const create = async (over: Record<string, unknown> = {}, key = keyA): Promise<string> => {
    const r = await app.inject({ method: 'POST', url: '/v1/approvals', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ spanId: span(), runId: 'bbbbbbbbbbbbbbbb', traceId: 'c'.repeat(32), tool: 'send_email', args: '{"to":"a@example.com"}', argsRedactions: 0, argsTruncated: false, expiresInMs: 600_000, ...over }) });
    expect(r.statusCode, r.body).toBe(201);
    return r.json().id as string;
  };
  const decide = (id: string, body: unknown, cookie = admin, project = 'pa', headers: Record<string, string> = {}) =>
    call(app, 'POST', `/api/projects/${project}/approvals/${id}/decision`, { body, cookie, headers });
  const v1Get = async (id: string, wait = 0) => (await fetch(`http://127.0.0.1:${port}/v1/approvals/${id}?wait=${wait}`, { headers: { authorization: `Bearer ${keyA}` } })).json() as Promise<Record<string, unknown>>;
  const row = async (id: string) => (await t.pool.query(`SELECT * FROM approvals WHERE id = $1`, [id])).rows[0];

  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { logLevel: 'info' }, {
      ingestBucket: noLimit(), liveCanRead: (_a, p) => p !== 'hidden',
      logStream: { write: (l: string) => { logs.push(l); } },
    });
    app = t.app;
    const q = t.pool.query.bind(t.pool) as (...a: unknown[]) => Promise<unknown>;
    (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = (...a: unknown[]) => { if (Array.isArray(a[1])) params.push(a[1] as unknown[]); return q(...a); };
    await app.listen({ port: 0, host: '127.0.0.1' });
    port = (app.server.address() as { port: number }).port;
    await seedUser(t.pool, { email: 'ann@example.com', name: 'Ann', role: 'admin', password: PW });
    await seedUser(t.pool, { email: 'bo@example.com', name: 'Bo', role: 'admin', password: PW });
    await seedUser(t.pool, { email: 'mo@example.com', name: 'Mo', role: 'member', password: PW });
    admin = await login(app, 'ann@example.com', PW);
    admin2 = await login(app, 'bo@example.com', PW);
    member = await login(app, 'mo@example.com', PW);
    keyA = (await seedKey(t.pool, 'pa')).key;
    keyHidden = (await seedKey(t.pool, 'hidden')).key;
    await seedKey(t.pool, 'pb');
  });
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(() => { logs.length = 0; params.length = 0; });

  it('approve: 200 with the row, the parked poll answers `approved` (woken after the commit), one audit row without args or reason', async () => {
    const id = await create();
    const poll = v1Get(id, 10);
    await new Promise((r) => setTimeout(r, 150));
    expect(app.approvalWaiters.isParked('pa', id)).toBe(true);
    const r = await decide(id, { decision: 'approve', reason: 'looks fine' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ id, state: 'approved', decidedBy: 'Ann <ann@example.com>', reason: 'looks fine', appGone: false });
    expect(await poll).toMatchObject({ state: 'approved', decision: { by: 'Ann <ann@example.com>', reason: 'looks fine' } });
    const a = (await t.pool.query(`SELECT actor_label, action, target_type, target_id, detail FROM audit_log WHERE action = 'approval_decided' AND target_id = $1`, [id])).rows;
    expect(a).toEqual([{ actor_label: 'Ann <ann@example.com>', action: 'approval_decided', target_type: 'approval', target_id: id,
      detail: { projectId: 'pa', tool: 'send_email', runId: 'bbbbbbbbbbbbbbbb', decision: 'approved', edited: false, hasReason: true } }]);
    expect(JSON.stringify(a)).not.toContain('looks fine');
    expect(JSON.stringify(a)).not.toContain('a@example.com');
  });

  it('D7: 20 concurrent decisions by two admins → one winner, one audit row, quiet losers; the winner repeating → 200', async () => {
    const id = await create();
    const out = await Promise.all(Array.from({ length: 20 }, (_, i) => decide(id, { decision: i % 2 ? 'deny' : 'approve' }, i % 2 ? admin2 : admin)));
    const r = await row(id);
    const winner = r.decider_label === 'Ann <ann@example.com>' ? 0 : 1;
    const codes = out.map((o, i) => `${i % 2 === winner ? 'w' : 'l'}:${o.statusCode}:${o.statusCode === 409 ? o.json().code : ''}`);
    expect(codes.filter((c) => c.startsWith('w')).every((c) => c === 'w:200:')).toBe(true);
    expect(codes.filter((c) => c.startsWith('l')).every((c) => c === 'l:409:APPROVAL_ALREADY_DECIDED')).toBe(true);
    const loser = out.find((o) => o.statusCode === 409)!.json();
    expect(loser).toMatchObject({ state: winner === 0 ? 'approved' : 'denied', decidedBy: winner === 0 ? 'Ann <ann@example.com>' : 'Bo <bo@example.com>' });
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'approval_decided' AND target_id = $1`, [id])).rows[0].n).toBe(1);
    expect(logs.filter((l) => /"level":(40|50|60)/.test(l))).toEqual([]);
  });

  it('D7: the audit row is written in the decision\'s transaction — a failing audit insert leaves the row pending (5xx)', async () => {
    const id = await create();
    await t.pool.query(`CREATE FUNCTION b62_no_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit refused'; END $$`);
    await t.pool.query(`CREATE TRIGGER b62_no_audit BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.action = 'approval_decided') EXECUTE FUNCTION b62_no_audit()`);
    try {
      const r = await decide(id, { decision: 'approve' });
      expect(r.statusCode).toBeGreaterThanOrEqual(500);
      await new Promise((res) => setTimeout(res, 100)); // an audit written after the answer would have landed by now
      expect(await row(id)).toMatchObject({ state: 'pending', decided_at: null });
    } finally {
      await t.pool.query(`DROP TRIGGER b62_no_audit ON audit_log; DROP FUNCTION b62_no_audit()`);
    }
    expect((await decide(id, { decision: 'approve' })).statusCode).toBe(200);
  });

  it('D17 server fence: a decision after expires_at → 409 APPROVAL_EXPIRED and the poll answers `expired`; a cancelled row → 409 APPROVAL_CANCELLED', async () => {
    const id = await create();
    await t.pool.query(`UPDATE approvals SET expires_at = now() - interval '1 millisecond' WHERE id = $1`, [id]);
    const r = await decide(id, { decision: 'approve' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'APPROVAL_EXPIRED', state: 'expired' });
    expect(await v1Get(id)).toMatchObject({ state: 'expired' });
    expect((await row(id)).decider_label).toBeNull();
    const c = await create();
    await app.inject({ method: 'DELETE', url: `/v1/approvals/${c}`, headers: { authorization: `Bearer ${keyA}` } });
    expect((await decide(c, { decision: 'deny' })).json()).toMatchObject({ code: 'APPROVAL_CANCELLED', state: 'cancelled' });
  });

  it('D17: the UPDATE itself fences — a row expiring between the route\'s read and its UPDATE → 409 APPROVAL_EXPIRED, nothing decided', async () => {
    const id = await create();
    const q = (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query;
    let fired = false;
    (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = async (...a: unknown[]) => {
      const r = await q(...a);
      if (!fired && String(a[0]).startsWith('SELECT') && String(a[0]).includes('FROM approvals WHERE id = $1') && (a[1] as unknown[])[0] === id) {
        fired = true;
        await q(`UPDATE approvals SET expires_at = now() - interval '1 millisecond' WHERE id = $1`, [id]);
      }
      return r;
    };
    try {
      const r = await decide(id, { decision: 'approve' });
      expect(fired).toBe(true);
      expect(r.statusCode, r.body).toBe(409);
      expect(r.json()).toMatchObject({ code: 'APPROVAL_EXPIRED', state: 'expired' });
    } finally {
      (t.pool as unknown as { query: unknown }).query = q;
    }
    expect(await row(id)).toMatchObject({ state: 'expired', decider_label: null });
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE target_id = $1`, [id])).rows[0].n).toBe(0);
  });

  it('D8: edit on redacted or cut args → 400 APPROVAL_EDIT_NOT_ALLOWED; a secret → APPROVAL_EDIT_SECRET; a clean edit is stored and polled', async () => {
    const redacted = await create({ argsRedactions: 1 });
    const cut = await create({ argsTruncated: true });
    for (const id of [redacted, cut]) {
      const r = await decide(id, { decision: 'edit', args: { to: 'b@example.com' } });
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('APPROVAL_EDIT_NOT_ALLOWED');
      expect((await row(id)).state).toBe('pending');
    }
    const id = await create();
    const secret = `sk-proj-${'A1b2C3d4'.repeat(6)}`;
    const s = await decide(id, { decision: 'edit', args: { to: 'b@example.com', note: `key ${secret}` } });
    expect(s.statusCode).toBe(400);
    expect(s.json().code).toBe('APPROVAL_EDIT_SECRET');
    expect(s.body).not.toContain(secret);
    expect(params.flat().some((p) => typeof p === 'string' && p.includes(secret))).toBe(false);
    for (const bad of [[1, 2], 'x', null]) expect((await decide(id, { decision: 'edit', args: bad })).json().code).toBe('APPROVAL_INVALID');
    expect((await decide(id, { decision: 'approve', args: { a: 1 } })).json().code).toBe('APPROVAL_INVALID');
    expect((await decide(id, { decision: 'deny', reason: 'x'.repeat(501) })).json()).toMatchObject({ code: 'APPROVAL_INVALID', detail: 'invalid field(s): reason' });
    const ok = await decide(id, { decision: 'edit', args: { to: 'b@example.com' } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ state: 'edited', editedArgs: { to: 'b@example.com' } });
    expect(await v1Get(id)).toMatchObject({ state: 'edited', decision: { editedArgs: { to: 'b@example.com' } } });
    expect((await t.pool.query(`SELECT detail FROM audit_log WHERE target_id = $1`, [id])).rows[0].detail).toMatchObject({ decision: 'edited', edited: true, hasReason: false });
  });

  it('D7: the same admin repeating an edit gets 200 even though jsonb stored the keys in another order (a double click is not a conflict)', async () => {
    const id = await create();
    const args = { order_id: 'ord_88213', amount_usd: 40, currency: 'USD', reason: 'damaged on arrival' }; // jsonb sorts keys by length
    const first = await decide(id, { decision: 'edit', args });
    expect(first.statusCode, first.body).toBe(200);
    const again = await decide(id, { decision: 'edit', args });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ state: 'edited', editedArgs: args });
    const other = await decide(id, { decision: 'edit', args: { ...args, amount_usd: 41 } });
    expect(other.statusCode).toBe(409);
    expect(other.json().code).toBe('APPROVAL_ALREADY_DECIDED');
    // 6.3: the refusal names who and when (the inbox notice "Already edited by X · decided N s ago")
    expect(other.json()).toMatchObject({ state: 'edited', decidedBy: expect.any(String), decidedAt: first.json().decidedAt });
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE target_id = $1`, [id])).rows[0].n).toBe(1);
  });

  it('V8: U+0000 or a lone surrogate in an edited key or value → 400 APPROVAL_INVALID naming the field; the value never reaches SQL', async () => {
    const id = await create();
    for (const [args, field] of [
      [{ to: 'a\u0000b' }, 'args.to'], [{ nested: { list: ['ok', 'x\ud800y'] } }, 'args.nested.list[1]'], [{ ['k\u0000ey']: 1 }, 'args (a key)'], [{ to: 'lo\udc00ne' }, 'args.to'],
    ] as const) {
      params.length = 0;
      const r = await call(app, 'POST', `/api/projects/pa/approvals/${id}/decision`, { cookie: admin, raw: JSON.stringify({ decision: 'edit', args }) });
      expect(r.statusCode, r.body).toBe(400);
      expect(r.json().code).toBe('APPROVAL_INVALID');
      expect(r.json().detail).toBe(`${field}: holds U+0000 or an unpaired surrogate`);
      expect(params.flat().some((p) => typeof p === 'string' && /\u0000|[\ud800-\udfff]/.test(p))).toBe(false);
    }
    expect((await row(id)).state).toBe('pending');
  });

  it('roles and fences: member 403, cross-site 403 CSRF (row stays pending), malformed and foreign ids 404', async () => {
    const id = await create();
    expect((await decide(id, { decision: 'approve' }, member)).statusCode).toBe(403);
    const cs = await decide(id, { decision: 'approve' }, admin, 'pa', { 'sec-fetch-site': 'cross-site' });
    expect(cs.statusCode).toBe(403);
    expect(cs.json().code).toBe('CSRF');
    expect((await row(id)).state).toBe('pending');
    for (const bad of ['abc', `${id}0`, "x';--"]) expect((await decide(encodeURIComponent(bad), { decision: 'approve' })).statusCode).toBe(404);
    expect((await decide(id, { decision: 'approve' }, admin, 'pb')).statusCode).toBe(404);
    expect((await decide(id, { decision: 'approve' }, admin, 'nope')).statusCode).toBe(404);
    expect((await row(id)).state).toBe('pending');
    expect((await call(app, 'GET', '/api/projects/pa/approvals', { cookie: member })).statusCode).toBe(200);
    expect((await call(app, 'GET', '/api/projects/nope/approvals', { cookie: member })).statusCode).toBe(404);
  });

  it('inbox: pending only, soonest expiry first, appGone by D11, the server `now`; history: newest first, paged, outcome, unread expired rows', async () => {
    await t.pool.query(`DELETE FROM approvals WHERE project_id = 'pa'`);
    const late = await create({ expiresInMs: 900_000 });
    const soon = await create({ expiresInMs: 120_000 });
    const gone = await create({ expiresInMs: 300_000 });
    await t.pool.query(`UPDATE approvals SET last_polled_at = now() - interval '31 seconds', created_at = now() - interval '40 seconds' WHERE id = $1`, [gone]);
    await t.pool.query(`UPDATE approvals SET last_polled_at = now() - interval '31 seconds' WHERE id = $1`, [late]);
    const parked = v1Get(late, 5); // parked → not gone however old its last poll was before
    await new Promise((r) => setTimeout(r, 150));
    await t.pool.query(`UPDATE approvals SET last_polled_at = now() - interval '31 seconds' WHERE id = $1`, [late]);
    const unread = await create();
    await t.pool.query(`UPDATE approvals SET expires_at = now() - interval '2 hours' WHERE id = $1`, [unread]); // never read since: decided_at NULL
    const p = await call(app, 'GET', '/api/projects/pa/approvals?state=pending', { cookie: member });
    expect(p.statusCode, p.body).toBe(200);
    const pj = ApprovalsResponse.parse(p.json());
    expect(Math.abs(Date.parse(pj.now) - Date.now())).toBeLessThan(5_000);
    expect(pj.approvals.map((a: { id: string; appGone: boolean }) => [a.id, a.appGone])).toEqual([[soon, false], [gone, true], [late, false]]);
    expect(pj.approvals[0]).toMatchObject({ tool: 'send_email', args: '{"to":"a@example.com"}', editable: true, state: 'pending', outcome: null });
    app.approvalWaiters.wake('pa', late);
    await parked;

    // history: decide two, report one too late; the unread expired row is listed `expired`, ended at its expiry
    expect((await decide(soon, { decision: 'approve' })).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 5));
    expect((await decide(gone, { decision: 'deny', reason: 'no' })).statusCode).toBe(200);
    await app.inject({ method: 'DELETE', url: `/v1/approvals/${soon}?reason=too_late`, headers: { authorization: `Bearer ${keyA}` } });
    expect((await row(unread)).decided_at).toBeNull();
    const h1 = ApprovalsResponse.parse((await call(app, 'GET', '/api/projects/pa/approvals?state=decided&limit=2', { cookie: member })).json());
    expect(h1.approvals.map((a: { id: string }) => a.id)).toEqual([gone, soon]);
    expect(h1.approvals[1]).toMatchObject({ state: 'approved', outcome: 'too_late', decidedAppGone: false });
    // 6.3 (D26): `gone` was decided while its app was not waiting (no parked poll, last poll 31 s ago) → recorded so
    expect(h1.approvals[0]).toMatchObject({ state: 'denied', decidedAppGone: true });
    expect((await row(gone)).decided_app_gone).toBe(true);
    expect((await row(soon)).decided_app_gone).toBe(false);
    expect(h1.next).toEqual(expect.any(String));
    const h2 = ApprovalsResponse.parse((await call(app, 'GET', `/api/projects/pa/approvals?state=decided&limit=2&cursor=${h1.next}`, { cookie: member })).json());
    expect(h2.approvals.map((a: { id: string; state: string }) => [a.id, a.state])).toEqual([[unread, 'expired']]);
    expect(Date.parse(h2.approvals[0]!.decidedAt!)).toBe(Date.parse(h2.approvals[0]!.expiresAt));
    expect(h2.next).toBeNull();
    expect((await call(app, 'GET', '/api/projects/pa/approvals?state=decided&cursor=garbage', { cookie: member })).statusCode).toBe(400);
  });

  it('D26 (6.3): a decision while a poll is parked records decidedAppGone false, however old the last poll', async () => {
    const id = await create({ expiresInMs: 300_000 });
    const parked = v1Get(id, 5);
    await new Promise((r) => setTimeout(r, 150));
    await t.pool.query(`UPDATE approvals SET last_polled_at = now() - interval '31 seconds', created_at = now() - interval '40 seconds' WHERE id = $1`, [id]);
    expect((await decide(id, { decision: 'approve' })).statusCode).toBe(200);
    expect(await parked).toMatchObject({ state: 'approved' });
    expect((await row(id)).decided_app_gone).toBe(false);
  });

  it('the pending inbox: at most 500 rows, `total` = the full pending count (501 → 500 of 501); history has total null', async () => {
    await t.pool.query(`DELETE FROM approvals WHERE project_id = 'pb'`);
    await t.pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
      SELECT 'pb', lpad(to_hex(g), 16, '0'), 'bbbbbbbbbbbbbbbb', $1, 'send_email', '{}', '\\x00', 2, 0, false, now() + g * interval '1 second' FROM generate_series(1, 501) g`, ['c'.repeat(32)]);
    await t.pool.query(`INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
      VALUES ('pb', 'ffffffffffffffff', 'bbbbbbbbbbbbbbbb', $1, 'send_email', '{}', '\\x00', 2, 0, false, now() - interval '1 second')`, ['c'.repeat(32)]);
    const p = ApprovalsResponse.parse((await call(app, 'GET', '/api/projects/pb/approvals', { cookie: member })).json());
    expect(p.approvals).toHaveLength(500);
    expect(p.total).toBe(501);
    expect(p.approvals[0]!.spanId).toBe('0000000000000001');
    const h = ApprovalsResponse.parse((await call(app, 'GET', '/api/projects/pb/approvals?state=decided', { cookie: member })).json());
    expect(h).toMatchObject({ total: null });
    expect(h.approvals).toHaveLength(1);
    await t.pool.query(`DELETE FROM approvals WHERE project_id = 'pb'`);
    expect((await call(app, 'GET', '/api/projects/pb/approvals', { cookie: member })).json()).toMatchObject({ total: 0, approvals: [] });
  });

  it('SSE: `approvals { projects: { pa: true } }` on create, decision, cancel, expiry write and too-late report; never for a project the stream may not read', async () => {
    const s = await openLive(port, admin);
    try {
      await new Promise((r) => setTimeout(r, 100));
      const wait = async (n: number): Promise<void> => { const end = Date.now() + 3_000; while (s.events.filter((e) => e.event === 'approvals').length < n) { if (Date.now() > end) throw new Error(`only ${s.events.filter((e) => e.event === 'approvals').length} approvals events`); await new Promise((r) => setTimeout(r, 20)); } };
      const id = await create();
      await wait(1);
      await create({}, keyHidden); // hidden: no event on this stream
      await new Promise((r) => setTimeout(r, 1_100)); // past the coalescing window
      expect(await decide(id, { decision: 'approve' })).toMatchObject({ statusCode: 200 });
      await wait(2);
      await new Promise((r) => setTimeout(r, 1_100));
      await app.inject({ method: 'DELETE', url: `/v1/approvals/${id}?reason=too_late`, headers: { authorization: `Bearer ${keyA}` } });
      await wait(3);
      await new Promise((r) => setTimeout(r, 1_100));
      const c = await create();
      await new Promise((r) => setTimeout(r, 1_100));
      await app.inject({ method: 'DELETE', url: `/v1/approvals/${c}`, headers: { authorization: `Bearer ${keyA}` } });
      await wait(5);
      await new Promise((r) => setTimeout(r, 1_100));
      const e = await create();
      await new Promise((r) => setTimeout(r, 1_100));
      await t.pool.query(`UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id = $1`, [e]);
      await v1Get(e); // the read writes `expired`
      await wait(7);
      const evs = s.events.filter((x) => x.event === 'approvals');
      expect(evs.every((x) => JSON.stringify(x.data) === '{"projects":{"pa":true}}')).toBe(true);
    } finally { s.close(); }
  }, 30_000);

  it('trace read: `approval { id, state, outcome }` on gated tool spans, ONE approvals query for 3 gated spans among 200', async () => {
    const run = 'dddddddddddddd01';
    const trace = 'e'.repeat(32);
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at) VALUES ('pa', $1, $2, $1, 'run', 'agent.run', 'open', now())`, [run, trace]);
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, kind, name, status, started_at, attrs)
      SELECT 'pa', lpad(to_hex(4096 + g), 16, '0'), $2, $1, $1, CASE WHEN g % 2 = 0 THEN 'tool' ELSE 'model' END, 'x', 'ok', now() + g * interval '1 ms', '{}'
        FROM generate_series(1, 199) g`, [run, trace]);
    const gated = ['0000000000001002', '0000000000001004', '0000000000001006'];
    const ids: string[] = [];
    for (const sp of gated) ids.push(await create({ spanId: sp, runId: run, traceId: trace }));
    await decide(ids[1]!, { decision: 'approve' });
    await app.inject({ method: 'DELETE', url: `/v1/approvals/${ids[1]}?reason=too_late`, headers: { authorization: `Bearer ${keyA}` } });
    await t.pool.query(`UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id = $1`, [ids[2]]);
    // 6.3 (D26, break E-S1): the trace carries the stored flag, not a constant
    await t.pool.query('UPDATE approvals SET decided_app_gone = true WHERE id = $1', [ids[1]]);
    params.length = 0;
    const sqls: string[] = [];
    const q = (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query;
    (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = (...a: unknown[]) => { sqls.push(String(a[0])); return q(...a); };
    try {
      const r = await call(app, 'GET', `/api/projects/pa/runs/${run}/trace`, { cookie: member });
      expect(r.statusCode, r.body).toBe(200);
      const spans = r.json().spans as { spanId: string; approval?: unknown }[];
      expect(spans).toHaveLength(200);
      expect(spans.filter((s) => s.approval).map((s) => [s.spanId, s.approval])).toEqual([
        [gated[0], { id: ids[0], state: 'pending', outcome: null, decidedBy: null, expiresAt: expect.any(String), decidedAppGone: false }],
        [gated[1], { id: ids[1], state: 'approved', outcome: 'too_late', decidedBy: expect.any(String), expiresAt: expect.any(String), decidedAppGone: true }],
        [gated[2], { id: ids[2], state: 'expired', outcome: null, decidedBy: null, expiresAt: expect.any(String), decidedAppGone: false }],
      ]);
      TraceResponse.parse(r.json());
      expect(sqls.filter((s) => /FROM approvals/.test(s))).toHaveLength(1);
    } finally {
      (t.pool as unknown as { query: unknown }).query = q;
    }
  });
});
