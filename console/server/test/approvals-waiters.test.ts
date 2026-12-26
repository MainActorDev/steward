/** The approvals long-poll and its waiter registry (phase-6 plan §13 done-when 3, 4, 8, 12, 15, 20; D3, D4, D11, D18)
 *  on the real app listening on a port, with real HTTP clients (an aborted fetch is a real socket close):
 *  - 200 parked polls hold no database client (pool `waitingCount` 0, at most the pool's 5 clients, ingest keeps
 *    working); the 201st is refused `503 APPROVAL_WAITS_FULL` (`scope: instance`) + `Retry-After` with no query of its
 *    own (only key auth runs); one project at its 50-poll cap gets `scope: project` refusals and does not stop another
 *    project's polls from parking (p8 case 1);
 *  - a cancel or a decision wakes the poll in < 100 ms; a decision committed between the poll's first read and its
 *    parking still wakes it (D18); a second poll for an id answers the first `superseded` and the open count stays 1
 *    (p8 case 2); a client that goes away frees its slot and its poll writes no `last_polled_at`;
 *  - project B's key polling A's parked id gets 404 and A's waiter stays parked, unanswered (W2);
 *  - `app.close()` with 50 parked polls finishes in < 1 s, each answered `503 SHUTTING_DOWN` + `Retry-After` (p8 case 3);
 *  - D11 "app gone": no parked waiter AND no poll for 30 s; a poll stream with 4 s gaps and one `Retry-After: 2`
 *    refusal never reads gone over 2 minutes (simulated clock), a killed client reads gone 30 s after its last poll. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { appGone, ApprovalWaiters, ApprovalWaitsFull, APP_GONE_AFTER_MS } from '../src/approvals/waiters.ts';
import type { HttpProblem } from '../src/http/problem.ts';
import { LAST_POLLED_EVERY_S } from '../src/approvals/store.ts';
import { makeApp, type TestApp } from './helpers/app.ts';
import { genEvents, noLimit, postEvents, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

describe('the waiter registry (no I/O)', () => {
  it('D4 order: one waiter per (project, id) supersedes; then the per-project cap; then the instance cap', async () => {
    const r = new ApprovalWaiters({ max: 3, perProject: 2 });
    const a1 = r.park('pa', 'x');
    const a1b = r.park('pa', 'x');
    expect(await a1.ended).toBe('superseded');
    expect(r.counts()).toMatchObject({ open: 1, byProject: [{ projectId: 'pa', open: 1 }] });
    r.park('pa', 'y');
    expect(() => r.park('pa', 'z')).toThrow(ApprovalWaitsFull);
    try { r.park('pa', 'z'); } catch (e) { expect((e as ApprovalWaitsFull).body).toMatchObject({ status: 503, code: 'APPROVAL_WAITS_FULL', scope: 'project' }); expect((e as ApprovalWaitsFull).headers['retry-after']).toBe('2'); }
    // the same id under another project is another key: it neither supersedes nor wakes pa's waiter
    const b = r.park('pb', 'x');
    expect(r.isParked('pa', 'x')).toBe(true);
    r.wake('pb', 'x');
    expect(await b.ended).toBe('wake');
    expect(r.isParked('pa', 'x')).toBe(true);
    r.park('pb', 'w');
    try { r.park('pc', 'v'); expect.fail('instance cap'); } catch (e) { expect((e as ApprovalWaitsFull).scope).toBe('instance'); }
    r.endAll('shutdown');
    expect(await a1b.ended).toBe('shutdown');
    expect(r.counts()).toEqual({ open: 0, cap: 3, perProjectCap: 2, byProject: [] });
    expect(() => new ApprovalWaiters({ max: 10, perProject: 11 })).toThrow(/must not exceed/);
  });

  it('shutdown: a poll that parks after endAll (its request was already past the key check when close began) is refused 503 SHUTTING_DOWN, not held for its wait', () => {
    const r = new ApprovalWaiters({ max: 10, perProject: 5 });
    r.park('pa', 'x');
    r.endAll('shutdown');
    try { r.park('pa', 'late'); expect.fail('parked after shutdown'); } catch (e) {
      expect((e as HttpProblem).body).toMatchObject({ status: 503, code: 'SHUTTING_DOWN' });
      expect((e as HttpProblem).headers).toMatchObject({ 'retry-after': '2', connection: 'close' });
    }
    expect(r.counts().open).toBe(0);
  });

  it('a waiter ends once: arm → timeout, end is idempotent and frees the slot synchronously', async () => {
    const r = new ApprovalWaiters({ max: 2, perProject: 2 });
    const w = r.park('pa', 'x');
    w.arm(20);
    expect(await w.ended).toBe('timeout');
    w.end('wake');
    expect(await w.ended).toBe('timeout');
    expect(r.counts().open).toBe(0);
    const v = r.park('pa', 'y');
    v.arm(-5); // clamped, no RangeError
    expect(await v.ended).toBe('timeout');
  });

  it('D11 app gone: a live app with 25 s polls, 4 s gaps and one Retry-After: 2 refusal never reads gone over 2 min; a killed one reads gone 30 s after its last poll', () => {
    // simulated timeline (ms): each poll parks 25 s, then the app pauses 4 s; at t = 60 s one poll is refused 503 and
    // the app waits 2 s; `last_polled_at` follows the store's rule (written on a poll's reads, at most once per 10 s)
    const created = 0;
    let lastPolled: number | null = null;
    const touch = (t: number): void => { if (lastPolled === null || t - lastPolled >= LAST_POLLED_EVERY_S * 1000) lastPolled = t; };
    const parkedAt: Array<[number, number]> = [];
    let t = 100;
    let refused = false;
    while (t < 120_000) {
      if (!refused && t >= 60_000) { refused = true; t += 2_000; continue; } // 503 before any query: no write
      touch(t); parkedAt.push([t, t + 25_000]); touch(t + 25_000);
      t += 25_000 + 4_000;
    }
    const lastStream = { last: lastPolled };
    for (let now = 0; now <= 120_000; now += 250) {
      const parked = parkedAt.some(([a, b]) => now >= a && now < b);
      // `lastPolled` as of `now`: the latest write at or before now
      const writes = parkedAt.flatMap(([a, b]) => [a, b]).filter((x) => x <= now);
      const lp = writes.length ? new Date(Math.max(...writes)) : null;
      expect(appGone(parked, lp, new Date(created), now), `t=${now}`).toBe(false);
    }
    expect(lastStream.last).not.toBeNull();
    // killed right after its last poll's first read
    const last = 50_000;
    expect(appGone(false, new Date(last), new Date(created), last + APP_GONE_AFTER_MS - 1)).toBe(false);
    expect(appGone(false, new Date(last), new Date(created), last + APP_GONE_AFTER_MS + 1)).toBe(true);
    expect(appGone(true, new Date(last), new Date(created), last + 10 * APP_GONE_AFTER_MS)).toBe(false);
    // never polled: counted from the row's creation
    expect(appGone(false, null, new Date(created), APP_GONE_AFTER_MS + 1)).toBe(true);
  });
});

type PollOut = { status: number; body: Record<string, unknown> | null; retryAfter: string | null; ms: number };

describeDb('the approvals long-poll on the real app', () => {
  let db: TestDb;
  let t: TestApp;
  let base: string;
  let keys: Record<string, string>;
  let queries = 0;
  /** every pool query's parameters, in order (the 201st poll's assertion reads which ids they named) */
  const queryParams: unknown[][] = [];
  const controllers: AbortController[] = [];

  const seedRows = async (projectId: string, n: number): Promise<string[]> => (await t.pool.query<{ id: string }>(
    `INSERT INTO approvals (project_id, span_id, run_id, trace_id, tool, args, args_sha256, args_bytes, args_redactions, args_truncated, expires_at)
     SELECT $1, substr(md5(gen_random_uuid()::text), 1, 16), 'bbbbbbbbbbbbbbbb', $3, 'send_email', '{}', '\\x00', 2, 0, false, now() + interval '10 minutes'
     FROM generate_series(1, $2::int) g RETURNING id`, [projectId, n, 'c'.repeat(32)])).rows.map((r) => r.id);
  const poll = (projectId: string, id: string, wait = 25): Promise<PollOut> => {
    const c = new AbortController();
    controllers.push(c);
    const t0 = performance.now();
    return fetch(`${base}/v1/approvals/${id}?wait=${wait}`, { headers: { authorization: `Bearer ${keys[projectId]}` }, signal: c.signal })
      .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) as Record<string, unknown> | null, retryAfter: r.headers.get('retry-after'), ms: performance.now() - t0 }));
  };
  const open = (): number => t.app.approvalWaiters.counts().open;
  const until = async (f: () => boolean, ms = 5_000): Promise<void> => {
    const end = Date.now() + ms;
    while (!f()) { if (Date.now() > end) throw new Error('condition not met in time'); await new Promise((r) => setTimeout(r, 10)); }
  };
  const pace = async <T>(n: number, f: (i: number) => Promise<T>): Promise<Promise<T>[]> => {
    const out: Promise<T>[] = [];
    for (let i = 0; i < n; i++) { out.push(f(i)); if (i % 20 === 19) await new Promise((r) => setTimeout(r, 25)); } // macOS accept backlog (p2)
    return out;
  };

  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    const q = t.pool.query.bind(t.pool) as (...a: unknown[]) => Promise<unknown>;
    (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = (...a: unknown[]) => { queries += 1; queryParams.push(Array.isArray(a[1]) ? a[1] as unknown[] : []); return q(...a); };
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(t.app.server.address() as { port: number }).port}`;
    keys = {};
    for (const p of ['pa', 'pb', 'p1', 'p2', 'p3', 'p4', 'p5']) keys[p] = (await seedKey(t.pool, p)).key;
  });
  afterAll(async () => { for (const c of controllers) c.abort(); await t.close(); await db.drop(); });

  it('DW 4: a cancel and a decision wake the parked poll in < 100 ms', async () => {
    const [a, b] = await seedRows('pa', 2);
    const p = poll('pa', a!);
    await until(() => t.app.approvalWaiters.isParked('pa', a!));
    const t0 = performance.now();
    const del = await fetch(`${base}/v1/approvals/${a}`, { method: 'DELETE', headers: { authorization: `Bearer ${keys['pa']}` } });
    expect(await del.json()).toEqual({ state: 'cancelled' });
    const out = await p;
    expect(out.body).toMatchObject({ id: a, state: 'cancelled' });
    expect(performance.now() - t0).toBeLessThan(100);

    const p2 = poll('pa', b!);
    await until(() => t.app.approvalWaiters.isParked('pa', b!));
    const t1 = performance.now();
    // the decision route (chunk C) commits, then wakes; modelled here with its two steps
    await t.pool.query(`UPDATE approvals SET state = 'approved', decided_at = now(), decider_label = 'Ann' WHERE id = $1`, [b]);
    t.app.approvalWaiters.wake('pa', b!);
    expect((await p2).body).toMatchObject({ state: 'approved', decision: { by: 'Ann' } });
    expect(performance.now() - t1).toBeLessThan(100);
    expect(open()).toBe(0);
  });

  it('DW 4 / D18: a decision committed between the first read and the parking still wakes the poll', async () => {
    const [id] = await seedRows('pa', 1);
    // right after the poll's first SELECT of this row returns `pending`, decide and wake (before the route parks)
    const orig = (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query;
    let fired = false;
    (t.pool as unknown as { query: (...a: unknown[]) => Promise<unknown> }).query = async (...a: unknown[]) => {
      const r = await orig(...a);
      const sql = String(a[0]);
      if (!fired && sql.startsWith('SELECT') && sql.includes('FROM approvals WHERE id = $1') && (a[1] as unknown[])[0] === id) {
        fired = true;
        await orig(`UPDATE approvals SET state = 'denied', decided_at = now(), decider_label = 'Bo', reason = 'no' WHERE id = $1`, [id]);
        t.app.approvalWaiters.wake('pa', id!);
      }
      return r;
    };
    try {
      const out = await poll('pa', id!, 3);
      expect(fired).toBe(true);
      expect(out.body).toMatchObject({ state: 'denied', decision: { by: 'Bo', reason: 'no' } });
      expect(out.ms).toBeLessThan(1_000);
    } finally {
      (t.pool as unknown as { query: unknown }).query = orig;
    }
  });

  it('DW 4 (p8 case 2): a second poll for an id answers the first `superseded` at once; the open count stays 1', async () => {
    const [id] = await seedRows('pa', 1);
    const first = poll('pa', id!);
    await until(() => open() === 1);
    const t0 = performance.now();
    const second = poll('pa', id!);
    const a = await first;
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ id, state: 'pending', superseded: true });
    expect(performance.now() - t0).toBeLessThan(500);
    await until(() => t.app.approvalWaiters.isParked('pa', id!));
    expect(open()).toBe(1);
    t.app.approvalWaiters.wake('pa', id!);
    expect((await second).body).toMatchObject({ state: 'pending' });
    expect((await second).body).not.toHaveProperty('superseded');
  });

  it('DW 4 + 12 (D18): a client that goes away frees its slot and writes no last_polled_at', async () => {
    const [id] = await seedRows('pa', 1);
    const p = poll('pa', id!).catch(() => null);
    await until(() => open() === 1);
    // the first read wrote last_polled_at; age it past the 10 s throttle, so any later read with touch would rewrite it
    await t.pool.query(`UPDATE approvals SET last_polled_at = now() - interval '15 seconds' WHERE id = $1`, [id]);
    controllers.at(-1)!.abort();
    expect(await p).toBeNull();
    await until(() => open() === 0);
    await new Promise((r) => setTimeout(r, 150));
    const age = (await t.pool.query(`SELECT extract(epoch FROM now() - last_polled_at)::float8 AS s FROM approvals WHERE id = $1`, [id])).rows[0].s as number;
    expect(age).toBeGreaterThan(14);
  });

  it('DW 20 (W2): project B polling A\'s parked id gets 404; A\'s waiter stays parked, unanswered, its count unchanged', async () => {
    const [id] = await seedRows('pa', 1);
    let answered = false;
    const a = poll('pa', id!).then((o) => { answered = true; return o; });
    await until(() => t.app.approvalWaiters.isParked('pa', id!));
    const before = t.app.approvalWaiters.counts();
    const b = await poll('pb', id!);
    expect(b.status).toBe(404);
    expect(b.body).toMatchObject({ code: 'NOT_FOUND' });
    await new Promise((r) => setTimeout(r, 100));
    expect(answered).toBe(false);
    expect(t.app.approvalWaiters.isParked('pa', id!)).toBe(true);
    expect(t.app.approvalWaiters.counts()).toEqual(before);
    t.app.approvalWaiters.wake('pa', id!);
    expect((await a).body).toMatchObject({ state: 'pending' });
    expect((await a).body).not.toHaveProperty('superseded');
  });

  it('DW 3 + 8: 50 per project, 200 per instance, no held client, ingest unaffected; the 201st → 503 before any query', async () => {
    const p1 = await seedRows('p1', 60);
    const first = await pace(60, (i) => poll('p1', p1[i]!));
    const settled: PollOut[] = [];
    for (const p of first) void p.then((o) => settled.push(o));
    await until(() => open() === 50 && settled.length === 10);
    expect(settled.map((r) => [r.status, r.body?.['code'], r.body?.['scope'], r.retryAfter])).toEqual(Array(10).fill([503, 'APPROVAL_WAITS_FULL', 'project', '2']));
    // another project still parks (p8 case 1)
    const others: Promise<PollOut>[] = [];
    for (const p of ['p2', 'p3', 'p4']) {
      const ids = await seedRows(p, 50);
      others.push(...await pace(50, (i) => poll(p, ids[i]!)));
    }
    const pool = t.pool as Pool;
    // a waiter registers BEFORE its first read (a decision between the two must wake it), so the 200th can count as
    // open while some first reads still queue for a client; a held client would keep 195+ queued and never drain
    await until(() => open() === 200 && pool.waitingCount === 0, 10_000);
    expect({ waiting: pool.waitingCount, total: pool.totalCount <= 5 }).toEqual({ waiting: 0, total: true });

    const [extra] = await seedRows('p5', 1);
    const q0 = queryParams.length;
    const r201 = await poll('p5', extra!);
    // the cap answered before the route's first read: no query named the 201st poll's approval id. Counted by what the
    // queries named, not how many ran: the 200 parked polls are live, and one whose wait ends meanwhile re-reads its own
    // row (a slow CI runner reached the 25 s wait mid-test: "expected 2 to be 1")
    expect(queryParams.slice(q0).filter((p) => p.includes(extra))).toEqual([]);
    expect([r201.status, r201.body?.['code'], r201.body?.['scope'], r201.retryAfter]).toEqual([503, 'APPROVAL_WAITS_FULL', 'instance', '2']);

    // ingest with 200 polls parked on a 5-client pool
    const ev = await genEvents(2, 3, 'p5');
    for (let i = 0; i < 3; i++) {
      const r = await postEvents(t.app, keys['p5']!, ev);
      expect(r.statusCode, r.body).toBe(200);
    }
    expect(pool.waitingCount).toBe(0);
    process.stdout.write(`200 parked: pool total ${pool.totalCount}, idle ${pool.idleCount}, waiting ${pool.waitingCount}\n`);
    t.app.approvalWaiters.endAll('wake');
    const answered = (await Promise.all([...first, ...others])).filter((o) => o.status === 200);
    expect(answered.length).toBe(200);
    expect(answered.every((o) => o.body?.['state'] === 'pending')).toBe(true);
    expect(open()).toBe(0);
  }, 60_000);

  it('DW 15 (p8 case 3): app.close() with 50 parked polls < 1 s; each answered 503 SHUTTING_DOWN + Retry-After', async () => {
    const t2 = await makeApp(db, {}, { ingestBucket: noLimit() });
    await t2.app.listen({ port: 0, host: '127.0.0.1' });
    const b2 = `http://127.0.0.1:${(t2.app.server.address() as { port: number }).port}`;
    const ids = await seedRows('pa', 50);
    const ps = await pace(50, (i) => fetch(`${b2}/v1/approvals/${ids[i]}?wait=25`, { headers: { authorization: `Bearer ${keys['pa']}` } })
      .then(async (r) => ({ status: r.status, code: (await r.json() as { code?: string }).code, retryAfter: r.headers.get('retry-after'), connection: r.headers.get('connection') })));
    await until(() => t2.app.approvalWaiters.counts().open === 50);
    const t0 = performance.now();
    await t2.close();
    const closeMs = performance.now() - t0;
    const out = await Promise.all(ps);
    process.stdout.write(`app.close() with 50 parked polls: ${Math.round(closeMs)} ms\n`);
    expect(closeMs).toBeLessThan(1_000);
    expect(out).toEqual(Array(50).fill({ status: 503, code: 'SHUTTING_DOWN', retryAfter: '2', connection: 'close' }));
  }, 30_000);

  it('a pending row expiring while parked answers `expired` at its expiry, not at the end of the wait', async () => {
    const [id] = await seedRows('pa', 1);
    await t.pool.query(`UPDATE approvals SET expires_at = now() + interval '300 milliseconds' WHERE id = $1`, [id]);
    // the longest wait, so the expiry wake (~350 ms) and the end of the wait (25 s) are far apart: a bound with room
    // for a loaded CI runner (the old 1.5 s bound on a 5 s wait flaked there) still tells the two apart
    const out = await poll('pa', id!, 25);
    expect(out.body).toMatchObject({ state: 'expired' });
    expect(out.ms).toBeLessThan(10_000);
    expect((await t.pool.query(`SELECT state FROM approvals WHERE id = $1`, [id])).rows[0].state).toBe('expired');
  });
});
