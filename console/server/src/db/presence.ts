/** The presence connection (phase-8 plan D21, review W16, p16). A running Console keeps ONE extra connection for its
 *  whole life, named `steward-console presence`, holding a SHARED session advisory lock. `migrate --down-to` takes the
 *  same key EXCLUSIVELY with `pg_try_advisory_lock` and refuses (`CONSOLE_RUNNING`) while any Console holds it: the
 *  request pool alone is not enough, because pg's Pool closes idle clients after 10 s and an idle Console then shows 0
 *  sessions in `pg_stat_activity` (p16). Shared, so any number of Consoles can hold it at once. A lost connection is
 *  re-opened every `retryMs` until `close()`. */

import { Client, type ClientConfig } from 'pg';

/** 'STPR' — its own key, apart from MIGRATION_LOCK_KEY ('STEW'), the jobs lock and the `pg_advisory_xact_lock`
 *  namespaces of the write paths (hashtextextended of 'agents:…' / 'evals:…' / 'project/run') */
export const PRESENCE_LOCK_KEY = 0x5354_5052;
export const PRESENCE_APP = 'steward-console presence';
export const PRESENCE_RETRY_MS = 5_000;

export interface Presence {
  /** true while the shared lock is held */
  held(): boolean;
  close(): Promise<void>;
}

export interface PresenceOptions {
  databaseUrl: string;
  log?: (level: 'info' | 'warn', msg: string) => void;
  retryMs?: number;
  /** test seam */
  client?: () => Client;
}

/** Opens the presence connection; resolves once the first attempt has finished (held or not: a failed first attempt
 *  is logged and retried, it never stops the boot). */
export async function openPresence(o: PresenceOptions): Promise<Presence> {
  const retryMs = o.retryMs ?? PRESENCE_RETRY_MS;
  const make = o.client ?? (() => new Client({ connectionString: o.databaseUrl, connectionTimeoutMillis: 5_000, application_name: PRESENCE_APP } as ClientConfig));
  let client: Client | null = null;
  let holding = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const retry = (): void => {
    if (closed || timer) return;
    timer = setTimeout(() => { timer = null; void attempt(); }, retryMs);
    timer.unref();
  };
  const attempt = async (): Promise<void> => {
    if (closed) return;
    const c = make();
    c.on('error', () => {
      // the server went away: drop this client and try again later
      if (client === c) { client = null; holding = false; o.log?.('warn', 'the presence connection was lost; re-opening'); retry(); }
    });
    try {
      await c.connect();
      await c.query('SELECT pg_advisory_lock_shared($1)', [PRESENCE_LOCK_KEY]);
      if (closed) { await c.end().catch(() => undefined); return; }
      client = c;
      holding = true;
    } catch (err) {
      await c.end().catch(() => undefined);
      o.log?.('warn', `the presence connection could not be opened (${(err as { code?: string }).code ?? 'error'}); retrying`);
      retry();
    }
  };
  await attempt();
  return {
    held: () => holding,
    close: async () => {
      closed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      const c = client;
      client = null;
      holding = false;
      await c?.end().catch(() => undefined);
    },
  };
}
