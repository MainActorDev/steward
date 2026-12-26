/** steward serve S2 chunk C (plan D13, §7): the store's runtime duties — the lease renewed on a timer (a lost lease stops
 *  the process from writing as if it still owned the store), the hourly retention purge, restart recovery at boot, and
 *  the lease released on close so the next process starts at once. */

import { describe, expect, it, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteRunStore } from '../src/serve/store-sqlite.ts';
import { startStoreRuntime } from '../src/serve/store-runtime.ts';
import type { RunStore } from '../src/serve/store.ts';

const dirs: string[] = [];
const tmp = (): string => { const d = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-rt-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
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
