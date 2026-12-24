/** The live view (phase-3 plan §9.2 done-when 5, P8–P10, D9): a real `listen` on port 0 and a real HTTP client. The
 *  behaviours of `sse-probe.mts` ported: headers, `hello`, events naming their project, the `canRead` filter,
 *  coalescing, the cap before the hijack, disconnect, the heartbeat's session re-check, no replay, `close()` with open
 *  streams; plus a real `/v1/events` batch reaching a stream, and a failed write publishing nothing. */

import { request, type IncomingMessage } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/accounts/sessions.ts';
import { LivePublisher, type LiveStream } from '../src/live/publisher.ts';
import { genEvents, noLimit, postEvents, seedKey } from './helpers/ingest.ts';
import { login, makeApp, seedUser, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

interface Sse { res: IncomingMessage; status: number; headers: IncomingMessage['headers']; events: { id: string | null; event: string; data: any }[]; comments: number; body: string; ended: Promise<void>; close(): void }

/** opens GET /api/live and parses events as they arrive */
function open(port: number, cookie: string | null, headers: Record<string, string> = {}): Promise<Sse> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/live', headers: { accept: 'text/event-stream', ...(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {}), ...headers } }, (res) => {
      let buf = '';
      let done!: () => void;
      const s: Sse = { res, status: res.statusCode!, headers: res.headers, events: [], comments: 0, body: '', ended: new Promise((r) => { done = r; }), close: () => req.destroy() };
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        s.body += chunk;
        buf += chunk;
        let k: number;
        while ((k = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, k);
          buf = buf.slice(k + 2);
          if (block.startsWith(':')) { s.comments++; continue; }
          const f: Record<string, string> = {};
          for (const line of block.split('\n')) { const c = line.indexOf(': '); f[line.slice(0, c)] = line.slice(c + 2); }
          s.events.push({ id: f['id'] ?? null, event: f['event']!, data: f['data'] ? JSON.parse(f['data']) : null });
        }
      });
      res.on('end', () => done());
      res.on('close', () => done());
      resolve(s);
    });
    req.on('error', reject);
    req.end();
  });
}

const until = async (cond: () => boolean, ms = 2000): Promise<void> => {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

describeDb('live: GET /api/live', () => {
  let db: TestDb;
  let t: TestApp;
  let port: number;
  let cookie: string;
  let keyA: string;
  let keyB: string;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit(), liveMaxStreams: 3, liveHeartbeatMs: 150, liveCanRead: (_a, p) => p !== 'hidden' });
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    port = (t.app.server.address() as { port: number }).port;
    await seedUser(t.pool, { email: 'm@example.com' });
    cookie = await login(t.app, 'm@example.com');
    keyA = (await seedKey(t.pool, 'pa')).key;
    keyB = (await seedKey(t.pool, 'pb')).key;
    await seedKey(t.pool, 'hidden');
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('headers, hello, no retry line; Last-Event-ID is not replayed', async () => {
    const s = await open(port, cookie, { 'last-event-id': 'deadbeef-7' });
    try {
      expect(s.status).toBe(200);
      expect(s.headers['content-type']).toBe('text/event-stream; charset=utf-8');
      expect(s.headers['cache-control']).toBe('no-store, no-transform');
      expect(s.headers['x-accel-buffering']).toBe('no');
      expect(s.headers['x-request-id']).toMatch(/\S/);
      await until(() => s.events.length >= 1);
      const bootId = t.app.live.bootId;
      expect(s.events[0]).toEqual({ id: `${bootId}-1`, event: 'hello', data: { bootId, heartbeatMs: 150 } });
      await new Promise((r) => setTimeout(r, 200));
      expect(s.events).toHaveLength(1);
      expect(s.body).not.toMatch(/^retry:/m);
    } finally { s.close(); }
  });

  it('a batch posted to /v1/events reaches the stream within 1 s, naming its project; a hidden project never does; several projects coalesce into one message', async () => {
    const s = await open(port, cookie);
    try {
      await until(() => s.events.length >= 1);
      const evA = await genEvents(1, 1, 'pa');
      const t0 = Date.now();
      expect((await postEvents(t.app, keyA, evA)).statusCode).toBe(200);
      await until(() => s.events.length >= 2, 1000);
      expect(Date.now() - t0).toBeLessThan(1000);
      expect(s.events[1]).toMatchObject({ event: 'runs', data: { projects: { pa: [evA[0]!.runId] } } });
      // within the next second: pa twice, pb once, hidden once → one message with pa and pb only
      const h = (await seedKey(t.pool, 'hidden')).key;
      const [a2, b1, x1] = [await genEvents(1, 1, 'pa'), await genEvents(1, 1, 'pb'), await genEvents(1, 1, 'hidden')];
      await postEvents(t.app, keyA, a2);
      await postEvents(t.app, keyB, b1);
      await postEvents(t.app, h, x1);
      await until(() => s.events.length >= 3, 1500);
      await new Promise((r) => setTimeout(r, 300));
      expect(s.events).toHaveLength(3);
      expect(Object.keys(s.events[2]!.data.projects).sort()).toEqual(['pa', 'pb']);
      expect(s.events.slice(1).every((e) => e.event === 'runs' && Object.keys(e.data.projects).length > 0)).toBe(true);
      expect(s.body).not.toContain('hidden');
    } finally { s.close(); }
  });

  it('a batch whose write fails publishes nothing', async () => {
    const s = await open(port, cookie);
    await t.pool.query(`CREATE FUNCTION fail_usage() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$`);
    await t.pool.query(`CREATE TRIGGER fail_usage BEFORE INSERT ON usage FOR EACH ROW EXECUTE FUNCTION fail_usage()`);
    try {
      await until(() => s.events.length >= 1);
      await new Promise((r) => setTimeout(r, 1100)); // past any coalescing window
      expect((await postEvents(t.app, keyA, await genEvents(1, 1, 'pa'))).statusCode).toBe(503);
      await new Promise((r) => setTimeout(r, 1200));
      expect(s.events.map((e) => e.event)).toEqual(['hello']);
    } finally {
      await t.pool.query('DROP TRIGGER fail_usage ON usage; DROP FUNCTION fail_usage()');
      s.close();
    }
  });

  it('the cap: the 4th stream of 3 → 503 LIVE_STREAMS_FULL with Retry-After and requestId; a disconnect frees a slot', async () => {
    const open3 = await Promise.all([open(port, cookie), open(port, cookie), open(port, cookie)]);
    try {
      await until(() => t.app.live.open === 3);
      const full = await open(port, cookie);
      expect(full.status).toBe(503);
      expect(full.headers['retry-after']).toBe('10');
      expect(full.headers['content-type']).toMatch(/^application\/problem\+json/);
      await full.ended;
      const body = JSON.parse(full.body);
      expect(body).toMatchObject({ code: 'LIVE_STREAMS_FULL', status: 503 });
      expect(body.requestId).toBe(full.headers['x-request-id']);
      open3[0]!.close();
      await until(() => t.app.live.open === 2);
      const again = await open(port, cookie);
      expect(again.status).toBe(200);
      again.close();
    } finally { for (const s of open3) s.close(); }
    await until(() => t.app.live.open === 0);
  });

  it('phase-9 D19 (site 6): a readable project queued for the background delete ends the stream with bye project-deleted; an unreadable one does not', async () => {
    const s = await open(port, cookie);
    await until(() => s.comments >= 1, 1000);
    await t.pool.query(`UPDATE projects SET deleting_at = now() WHERE id = 'hidden'`);
    await t.pool.query(`INSERT INTO project_purge (project_id) VALUES ('hidden')`);
    const n = s.comments;
    await until(() => s.comments >= n + 2, 1000); // two more heartbeats, still open
    expect(s.events.some((e) => e.event === 'bye')).toBe(false);
    await t.pool.query(`UPDATE projects SET deleting_at = now() WHERE id = 'pb'`);
    await t.pool.query(`INSERT INTO project_purge (project_id) VALUES ('pb')`);
    await s.ended;
    expect(s.events.at(-1)).toMatchObject({ event: 'bye', data: { reason: 'project-deleted' } });
    // a stream opened after the delete was queued stays open (it never saw the project)
    const s2 = await open(port, cookie);
    await until(() => s2.comments >= 2, 1000);
    expect(s2.events.some((e) => e.event === 'bye')).toBe(false);
    s2.close();
    await t.pool.query(`DELETE FROM project_purge WHERE project_id IN ('pb', 'hidden')`);
    await t.pool.query(`UPDATE projects SET deleting_at = NULL WHERE id IN ('pb', 'hidden')`);
    await until(() => t.app.live.open === 0);
  });

  it('heartbeat: a ping every 150 ms; a revoked session ends the stream with bye signed-out; no session → 401', async () => {
    await seedUser(t.pool, { email: 'gone@example.com' });
    const c2 = await login(t.app, 'gone@example.com');
    const s = await open(port, c2);
    await until(() => s.comments >= 2, 1000);
    await t.pool.query(`DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = 'gone@example.com')`);
    await s.ended;
    expect(s.events.at(-1)).toMatchObject({ event: 'bye', data: { reason: 'signed-out' } });
    await until(() => t.app.live.open === 0);
    const none = await open(port, null);
    expect(none.status).toBe(401);
  });

  it('a session touch before the stream re-sends its cookie in the hijacked headers', async () => {
    await t.pool.query(`UPDATE sessions SET last_seen_at = now() - interval '10 minutes'`);
    const s = await open(port, cookie);
    try {
      expect(s.status).toBe(200);
      expect(String(s.headers['set-cookie'])).toContain(`${SESSION_COOKIE}=${cookie}`);
    } finally { s.close(); }
  });

  it('app.close() with open streams returns within 1 s and each stream gets bye shutdown', async () => {
    const extra = await makeApp(db, {}, { liveHeartbeatMs: 60_000 });
    await extra.app.listen({ port: 0, host: '127.0.0.1' });
    const p2 = (extra.app.server.address() as { port: number }).port;
    const c = await login(extra.app, 'm@example.com');
    const streams = [await open(p2, c), await open(p2, c)];
    await until(() => streams.every((s) => s.events.length >= 1));
    const t0 = Date.now();
    await extra.close();
    expect(Date.now() - t0).toBeLessThan(1000);
    await Promise.all(streams.map((s) => s.ended));
    for (const s of streams) expect(s.events.at(-1)).toMatchObject({ event: 'bye', data: { reason: 'shutdown' } });
  });
});

describe('live publisher (P8), no database', () => {
  const stream = (readable: (p: string) => boolean = () => true) => {
    const got: { event: string; data: any }[] = [];
    const s: LiveStream = { readable, send: (event, data) => got.push({ event, data }), end: () => undefined };
    return { s, got };
  };
  it('the first message goes at once; later ones coalesce to one per second, merging projects; >100 ids → null', async () => {
    let t = 10_000;
    const pub = new LivePublisher({ now: () => t, coalesceMs: 50 });
    const a = stream();
    pub.add(a.s);
    pub.publish('p1', ['r1']);
    expect(a.got).toEqual([{ event: 'runs', data: { projects: { p1: ['r1'] } } }]);
    pub.publish('p1', ['r2']);
    pub.publish('p2', ['r3', 'r3']);
    pub.publish('p3', Array.from({ length: 101 }, (_, k) => `x${k}`));
    expect(a.got).toHaveLength(1);
    t += 50;
    await new Promise((r) => setTimeout(r, 80));
    expect(a.got).toHaveLength(2);
    expect(a.got[1]!.data).toEqual({ projects: { p1: ['r2'], p2: ['r3'], p3: null } });
  });
  it('a stream that may not read a project never gets it; the cap refuses the 201st', () => {
    const pub = new LivePublisher();
    const hidden = stream((p) => p !== 'secret');
    pub.add(hidden.s);
    pub.publish('secret', ['r1']);
    expect(hidden.got).toEqual([]);
    for (let k = 1; k < 200; k++) expect(pub.add(stream().s)).toBe(true);
    expect(pub.full()).toBe(true);
    expect(pub.add(stream().s)).toBe(false);
  });
});
