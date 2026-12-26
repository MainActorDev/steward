/** steward serve — the run store's runtime duties (plan D13, §7, OQ2):
 *  - open with the lease (`SERVE_STORE_LEASED` refuses a second process on the same store);
 *  - restart recovery once at boot (the run manager starts the requeued runs); then, before the server listens, the
 *    stored deltas of every run recovery found without an end are redacted again as one text (review L6: a key split
 *    across two rows is caught only by the whole-text pass, which a killed process never reached);
 *  - renew the lease on a timer; a lost lease (another process took it after this one stalled past the lease) is
 *    reported once through `onLeaseLost` and the timers stop, so this process never writes as the owner again;
 *  - purge retention once at start and then hourly (`deferPurge`: from `startPurging()`, which `steward serve` calls
 *    once it listens; review L7), never two purges at once, each yielding between its batches, with the configured windows (default: events
 *    24 h after the run ends, runs 30 days, idempotency 24 h; batched) — the boot purge means a process restarted more
 *    often than hourly still purges; a failed purge is logged by error class and code (never the message) and retried
 *    on the next tick;
 *  - on stop: timers stopped, an in-flight tick awaited, the lease released, the store closed. */

import { errorClass } from './node-version.ts';
import type { PurgeOptions, Recovery, RunStore } from './store.ts';

export const LEASE_MS = 60_000;
export const LEASE_RENEW_MS = 20_000;
export const PURGE_EVERY_MS = 3_600_000;

export interface StoreRuntimeOptions {
  store: RunStore;
  /** this process's lease owner id */
  owner: string;
  log: (line: string) => void;
  onLeaseLost: () => void;
  leaseMs?: number;
  renewMs?: number;
  purgeMs?: number;
  /** the retention windows (`STEWARD_SERVE_RETENTION_*`); a field left out keeps the store's default */
  retention?: Pick<PurgeOptions, 'runsMs' | 'eventsAfterEndMs' | 'idempotencyMs'>;
  /** start no purge (nor session expiry) until `startPurging()` (steward serve: after listen) */
  deferPurge?: boolean;
  now?: () => number;
}

export interface StoreRuntime {
  readonly recovery: Recovery;
  /** run `fn` now and after every purge (the session idle TTL, review round 2; set once the run manager exists) */
  setSessionExpiry(fn: (now: number) => Promise<unknown>): void;
  /** start the purge timer and run one purge now (with `deferPurge`; otherwise a no-op) */
  startPurging(): void;
  stop(): Promise<void>;
}

/** a run's stored `text.delta` rows, redacted again as one text (their current texts, in seq order) */
export async function redactRunDeltasWhole(store: RunStore, runId: string): Promise<void> {
  const rows: Array<{ seq: number; raw: string }> = [];
  let at = 0;
  for (;;) {
    const page = await store.readEvents(runId, at, 500);
    for (const e of page) if (e.type === 'text.delta') rows.push({ seq: e.seq, raw: String((e.data as { delta?: unknown }).delta ?? '') });
    const last = page[page.length - 1];
    if (page.length < 500 || last === undefined) break;
    at = last.seq;
  }
  if (rows.length > 1) await store.redactDeltaRows(runId, rows);
}

export async function startStoreRuntime(o: StoreRuntimeOptions): Promise<StoreRuntime> {
  const now = o.now ?? Date.now;
  const purgeMs = o.purgeMs ?? PURGE_EVERY_MS;
  await o.store.open(o.owner, o.leaseMs ?? LEASE_MS, now());
  const recovery = await o.store.recoverAfterRestart(now());
  for (const run of [...recovery.interrupted, ...recovery.interruptedBefore, ...recovery.requeued]) {
    if (!run.stored) continue;
    await redactRunDeltasWhole(o.store, run.id).catch((e: unknown) => { o.log(`serve: redacting the events of ${run.id} after a restart failed (${errorClass(e)})`); });
  }
  let stopped = false;
  let inflight: Promise<unknown> = Promise.resolve();
  const track = (p: Promise<unknown>): void => { inflight = inflight.then(() => p).catch(() => {}); };

  const renew = setInterval(() => {
    if (stopped) return;
    track(o.store.renewLease(now()).then((held) => {
      if (held || stopped) return;
      stopped = true;
      clearInterval(renew);
      clearInterval(purge);
      o.log('serve: lost the store lease to another process; stopping');
      o.onLeaseLost();
    }, (e: unknown) => { o.log(`serve: store lease renewal failed (${errorClass(e)}); retrying`); }));
  }, o.renewMs ?? LEASE_RENEW_MS);
  renew.unref();

  let expireSessions: ((now: number) => Promise<unknown>) | null = null;
  let purgingOn = o.deferPurge !== true;
  let purging = false;
  const expireOnce = (): void => {
    if (stopped || !purgingOn || expireSessions === null) return;
    const fn = expireSessions;
    track(fn(now()).catch((e: unknown) => { o.log(`serve: session expiry failed (${errorClass(e)}); retrying in ${Math.round(purgeMs / 1_000)} s`); }));
  };
  const purgeOnce = (): void => {
    // never two at once: a tick that finds the last purge still going skips
    if (stopped || !purgingOn || purging) return;
    purging = true;
    track(o.store.purge({ now: now(), ...(o.retention ?? {}) }).catch((e: unknown) => {
      o.log(`serve: store purge failed (${errorClass(e)}); retrying in ${Math.round(purgeMs / 1_000)} s`);
    }).finally(() => { purging = false; }));
    expireOnce();
  };
  const purge = setInterval(purgeOnce, purgeMs);
  purge.unref();
  purgeOnce();

  return {
    recovery,
    setSessionExpiry(fn) { expireSessions = fn; expireOnce(); },
    startPurging() { if (purgingOn) return; purgingOn = true; purgeOnce(); },
    async stop() {
      const wasStopped = stopped;
      stopped = true;
      clearInterval(renew);
      clearInterval(purge);
      await inflight;
      if (!wasStopped) await o.store.releaseLease().catch(() => {});
      await o.store.close();
    },
  };
}
