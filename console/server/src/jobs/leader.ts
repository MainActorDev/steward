/** The jobs lock (A11 second instance, DC9): only the instance holding a Postgres session advisory lock runs jobs.
 *  The lock lives on its own connection, so a crash or a dropped connection frees it at once, and another instance
 *  takes it at its next try (every `retryMs`). The holder checks its connection on the same interval and gives the
 *  lead up when the check fails; it then sits out two intervals, so another instance takes over instead of the one
 *  whose connection just failed. */

import { Client, type ClientConfig } from 'pg';

/** 'STJB' */
export const JOBS_LOCK_KEY = 0x53_54_4a_42;
export const LEADER_RETRY_MS = 5_000;

export interface LeaderOptions {
  connect: () => Client;
  retryMs?: number;
  onLead?: () => void;
  onLose?: (why: string) => void;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export interface Leader {
  start(): void;
  leading(): boolean;
  /** the backend pid of the lock connection (tests) */
  pid(): number | null;
  stop(): Promise<void>;
}

export const leaderClient = (databaseUrl: string): (() => Client) => () =>
  new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000, application_name: 'steward-console jobs lock' } as ClientConfig);

export function createLeader(o: LeaderOptions): Leader {
  const retryMs = o.retryMs ?? LEADER_RETRY_MS;
  let client: Client | null = null;
  let backend: number | null = null;
  let lead = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let busy: Promise<void> = Promise.resolve();
  /** after losing the lead, sit out two retry intervals, so a healthy instance takes the lock first */
  let restUntil = 0;

  const drop = async (why: string): Promise<void> => {
    const c = client;
    client = null;
    backend = null;
    if (lead) { lead = false; restUntil = Date.now() + 2 * retryMs; o.onLose?.(why); }
    await c?.end().catch(() => undefined);
  };

  const attempt = async (): Promise<void> => {
    if (stopped || Date.now() < restUntil) return;
    try {
      if (lead && client) {
        await client.query('SELECT 1');
        return;
      }
      if (!client) {
        const c = o.connect();
        c.on('error', () => { void drop('the lock connection failed'); });
        await c.connect();
        client = c;
        backend = (await c.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      }
      const got = (await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [JOBS_LOCK_KEY])).rows[0]!.ok;
      if (got && !stopped) { lead = true; o.log?.('took the jobs lock; this instance runs the jobs'); o.onLead?.(); }
    } catch (err) {
      await drop(`the lock connection failed: ${(err as Error).message}`);
    }
  };

  const loop = (): void => {
    if (stopped) return;
    busy = attempt().finally(() => {
      if (stopped) return;
      timer = setTimeout(loop, retryMs);
      timer.unref();
    });
  };

  return {
    start: loop,
    leading: () => lead,
    pid: () => backend,
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await busy.catch(() => undefined);
      await drop('stopping');
    },
  };
}
