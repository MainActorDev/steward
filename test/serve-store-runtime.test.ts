/** steward serve S2 chunk C (plan D13, §7): the store's runtime duties — the lease renewed on a timer (a lost lease stops
 *  the process from writing as if it still owned the store), the hourly retention purge, restart recovery at boot, and
 *  the lease released on close so the next process starts at once. */

import { describe, expect, it, afterAll, afterEach } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { hostname } from 'node:os';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteRunStore } from '../src/serve/store-sqlite.ts';
import { startStoreRuntime } from '../src/serve/store-runtime.ts';
import type { RunStore } from '../src/serve/store.ts';
import Database from 'better-sqlite3';
import { SqliteStorage } from '../src/memory/sqlite.ts';
import { gate } from './helpers/serve-provider.ts';
import { serveApp, closeServeApps } from './helpers/serve-app.ts';

const dirs: string[] = [];
const tmp = (): string => { const d = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-rt-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
afterEach(closeServeApps);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timed out'); await sleep(5); }
}

function spy(store: RunStore) {
  const calls = { renew: 0, purge: 0, recover: 0 };
  const renew = store.renewLease.bind(store);
  const purge = store.purge.bind(store);
  const recover = store.recoverAfterRestart.bind(store);
  store.renewLease = async (n) => { calls.renew += 1; return renew(n); };
  store.purge = async (o) => { calls.purge += 1; return purge(o); };
  store.recoverAfterRestart = async (n) => { calls.recover += 1; return recover(n); };
  return calls;
}

describe('startStoreRuntime', () => {
  it('opens with the lease, recovers once, renews and purges on their intervals, releases the lease on stop', async () => {
    const path = join(tmp(), 's.db');
    const store = new SqliteRunStore(path);
    const calls = spy(store);
    const lines: string[] = [];
    const rt = await startStoreRuntime({ store, owner: 'p1', leaseMs: 1_000, renewMs: 20, purgeMs: 30, log: (l) => lines.push(l), onLeaseLost: () => {} });
    expect(calls.recover).toBe(1);
    expect(rt.recovery).toEqual({ requeued: [], interrupted: [], interruptedBefore: [], failedUnstored: [] });
    await until(() => calls.renew >= 2 && calls.purge >= 2);
    // a second process is refused while the lease is held
    const other = new SqliteRunStore(path);
    await expect(other.open('p2', 1_000, Date.now())).rejects.toMatchObject({ code: 'SERVE_STORE_LEASED' });
    await rt.stop();
    const n = calls.renew;
    await sleep(60);
    expect(calls.renew).toBe(n); // timers stopped
    // released: the next process opens at once
    await expect(other.open('p2', 1_000, Date.now())).resolves.toBeUndefined();
    await other.close();
    expect(lines.join('\n')).toBe('');
  });

  it('retention (review round 2): the purge uses the configured windows, and runs once at boot (a process restarted more often than hourly still purges)', async () => {
    const path = join(tmp(), 's.db');
    const seed = new SqliteRunStore(path);
    const T = Date.now();
    await seed.open('seed', 1_000, T);
    const base = { sessionId: null, agent: 'a', caller: 'c', mode: 'wait' as const, stored: true, inputBytes: 1 };
    await seed.createRun({ ...base, id: 'run_old', createdAt: T - 2 * 86_400_000 }); // 2 days old
    await seed.createRun({ ...base, id: 'run_new', createdAt: T - 3_600_000 });
    await seed.releaseLease(); await seed.close();
    const store = new SqliteRunStore(path);
    const seen: unknown[] = [];
    const purge = store.purge.bind(store);
    store.purge = async (o) => { seen.push({ ...o, now: 0 }); return purge(o); };
    const rt = await startStoreRuntime({
      store, owner: 'p1', purgeMs: 3_600_000, log: () => {}, onLeaseLost: () => {},
      retention: { runsMs: 86_400_000, eventsAfterEndMs: 2 * 3_600_000, idempotencyMs: 3 * 3_600_000 },
    });
    await until(() => seen.length === 1);
    expect(seen[0]).toEqual({ now: 0, runsMs: 86_400_000, eventsAfterEndMs: 2 * 3_600_000, idempotencyMs: 3 * 3_600_000 });
    await rt.stop();
    const check = new SqliteRunStore(path);
    await check.open('check', 1_000, Date.now());
    expect(await check.getRun('run_old')).toBeNull();
    expect((await check.getRun('run_new'))?.id).toBe('run_new');
    await check.close();
  });

  describe('review L7: the purge never holds the event loop, starts after listen, never overlaps', () => {
    const T = Date.now();
    async function aged(n: number): Promise<string> {
      const path = join(tmp(), 's.db');
      const seed = new SqliteRunStore(path);
      await seed.open('seed', 1_000, T);
      const base = { sessionId: null, agent: 'a', caller: 'c', mode: 'wait' as const, stored: true, inputBytes: 1 };
      for (let i = 0; i < n; i++) await seed.createRun({ ...base, id: `run_${String(i).padStart(26, '0')}`, createdAt: T - 40 * 86_400_000 });
      await seed.releaseLease(); await seed.close();
      return path;
    }
    const left = (path: string): number => {
      const db = new Database(path, { readonly: true });
      try { return (db.prepare('SELECT count(*) AS n FROM steward_serve_runs').get() as { n: number }).n; } finally { db.close(); }
    };

    it('SQLite: a purge of many batches yields between them (a callback queued after it starts runs before it ends)', async () => {
      const path = await aged(2_000);
      const store = new SqliteRunStore(path);
      await store.open('p', 60_000, T);
      let done = false;
      const p = store.purge({ now: T, batch: 250 }).then((r) => { done = true; return r; });
      await new Promise((r) => setImmediate(r));
      expect(done).toBe(false);
      expect((await p).runs).toBe(2_000);
      await store.close();
    });

    it('deferred: no purge until startPurging (after listen); /healthz answers while a gated purge is half done; ticks never overlap it', async () => {
      const path = await aged(1_000);
      const store = new SqliteRunStore(path);
      const g = gate();
      let calls = 0;
      let batches = 0;
      const purge = store.purge.bind(store);
      store.purge = async (o) => { calls += 1; return purge({ ...o, batch: 100, between: async () => { batches += 1; if (batches === 1) await g.promise; } }); };
      const rt = await startStoreRuntime({ store, owner: 'p1', purgeMs: 20, deferPurge: true, log: () => {}, onLeaseLost: () => {} });
      await new Promise((r) => setImmediate(r));
      expect(calls).toBe(0); // nothing before the server listens
      const app = await serveApp([], { reuse: { store, sessions: SqliteStorage.memory() } });
      rt.startPurging();
      await until(() => batches === 1);
      const h = await fetch(`${app.base}/healthz`);
      expect(h.status).toBe(200);
      expect(left(path)).toBe(900); // one batch gone, the rest waits
      const t = Date.now();
      await until(() => Date.now() - t > 100); // five ticks of 20 ms pass while the first purge is held
      expect(calls).toBe(1);
      g.open();
      await until(() => left(path) === 0);
      await rt.stop();
    });
  });

  it('a lost lease (another owner took it) is reported once and the timers stop', async () => {
    const store = new SqliteRunStore(join(tmp(), 's.db'));
    let lost = 0;
    const rt = await startStoreRuntime({ store, owner: 'p1', leaseMs: 1_000, renewMs: 10, purgeMs: 60_000, log: () => {}, onLeaseLost: () => { lost += 1; } });
    store.renewLease = async () => false;
    await until(() => lost === 1);
    await sleep(50);
    expect(lost).toBe(1);
    await rt.stop();
  });

  it('a failing purge is logged by code and retried on the next tick; it never throws out of the timer', async () => {
    const store = new SqliteRunStore(join(tmp(), 's.db'));
    const lines: string[] = [];
    let n = 0;
    const rt = await startStoreRuntime({ store, owner: 'p1', leaseMs: 1_000, renewMs: 60_000, purgeMs: 15, log: (l) => lines.push(l), onLeaseLost: () => {} });
    store.purge = async () => { n += 1; throw Object.assign(new Error('PLANTED secret'), { code: 'SQLITE_BUSY' }); };
    await until(() => n >= 2);
    await rt.stop();
    expect(lines[0]).toMatch(/^serve: store purge failed \(Error \(SQLITE_BUSY\)\); retrying in/);
    expect(lines.join()).not.toContain('PLANTED');
  });
});

describe('S3 diff check L7: two processes opening one fresh SQLite store at the same moment', () => {
  // each child imports the store, says `ready`, then on `go` opens the store and reports `open` or the refusal's code; it
  // stays alive (holding its lease) until the test ends it, so the lease holder is a live process
  const CHILD = `
    const { SqliteRunStore } = await import(process.argv[1]);
    process.stdout.write('ready\\n');
    process.stdin.once('data', async () => {
      try {
        const s = new SqliteRunStore(process.argv[2]);
        await s.open(process.argv[3], 60000, Date.now());
        process.stdout.write('open\\n');
      } catch (e) {
        process.stdout.write('err ' + (e && e.code ? e.code : '-') + ' ' + String(e && e.message).replace(/\\s+/g, ' ').slice(0, 160) + '\\n');
      }
    });`;
  const storeUrl = pathToFileURL(join(import.meta.dirname, '..', 'src', 'serve', 'store-sqlite.ts')).href;

  function child(db: string, n: number): { proc: ChildProcess; line: (want: RegExp) => Promise<string> } {
    const proc = spawn(process.execPath, ['--input-type=module', '-e', CHILD, storeUrl, db, `${hostname()}:${process.pid}:${n}`], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    proc.stdout!.on('data', (b: Buffer) => { out += b.toString(); });
    proc.stderr!.on('data', (b: Buffer) => { out += b.toString(); });
    const line = async (want: RegExp): Promise<string> => {
      await until(() => want.test(out) || proc.exitCode !== null, 20_000);
      return out.split('\n').find((l) => want.test(l)) ?? `exited ${String(proc.exitCode)}: ${out.slice(0, 300)}`;
    };
    return { proc, line };
  }

  it('20 times on a fresh file and 20 on an existing store: one opens, the other is refused SERVE_STORE_LEASED, never SQLITE_BUSY', async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < 40; i++) {
      const db = join(tmp(), 'store.db');
      if (i >= 20) {
        // an existing store, its lease released: the schema steps are no-ops, so the first write comes after reads
        const s = new SqliteRunStore(db);
        await s.open(`${hostname()}:${process.pid}:pre`, 60_000, Date.now());
        await s.releaseLease();
        await s.close();
      }
      const kids = [child(db, 2 * i), child(db, 2 * i + 1)];
      try {
        await Promise.all(kids.map((k) => k.line(/^ready$/m)));
        for (const k of kids) k.proc.stdin!.write('go\n');
        const got = await Promise.all(kids.map((k) => k.line(/^(open|err .*)$/m)));
        outcomes.push(got.map((g) => (g === 'open' ? 'open' : g.startsWith('err SERVE_STORE_LEASED') ? 'leased' : g)).sort().join(' | '));
      } finally {
        for (const k of kids) k.proc.kill('SIGKILL');
      }
    }
    expect(outcomes).toEqual(Array.from({ length: 40 }, () => 'leased | open'));
  }, 180_000);

  it('a store still busy past the busy timeout while opening is refused SERVE_STORE_LEASED, not an internal error', async () => {
    const db = join(tmp(), 'store.db');
    const holder = new Database(db);
    holder.pragma('journal_mode = WAL');
    holder.exec('CREATE TABLE x(a); BEGIN IMMEDIATE; INSERT INTO x VALUES (1)');
    try {
      const t0 = Date.now();
      const s = new SqliteRunStore(db);
      await expect(s.open(`${hostname()}:${process.pid}:busy`, 60_000, Date.now())).rejects.toMatchObject({ code: 'SERVE_STORE_LEASED', message: 'storage: another process is opening this store; one process per store; start again when it has stopped' });
      expect(Date.now() - t0).toBeGreaterThanOrEqual(4_500); // it waited the busy timeout first
    } finally { holder.exec('ROLLBACK'); holder.close(); }
  }, 20_000);

  it('a fresh file another process is writing: the switch to WAL is refused SERVE_STORE_LEASED (SQLite answers it busy at once)', async () => {
    const db = join(tmp(), 'store.db');
    const holder = new Database(db); // rollback journal: the WAL switch needs the lock this write holds
    holder.exec('CREATE TABLE x(a); BEGIN IMMEDIATE; INSERT INTO x VALUES (1)');
    try {
      expect(() => new SqliteRunStore(db)).toThrow(expect.objectContaining({ code: 'SERVE_STORE_LEASED' }));
    } finally { holder.exec('ROLLBACK'); holder.close(); }
  }, 20_000);
})
