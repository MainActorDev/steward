/** Waits for Postgres at boot (plan §5.8 edge cases): on first install the role and database exist only once the
 *  container's init script has finished, so authentication and "database does not exist" answers are retried too.
 *  Under scram a missing role answers 28P01 like a wrong password, so a genuinely wrong password also fails after the
 *  deadline, with the last error named. */

/** connection-level failures plus the answers Postgres gives while it (or its init script) is still starting */
const RETRY_CODES = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'EHOSTUNREACH',
  '57P03' /* cannot_connect_now: starting up */, '28P01' /* invalid_password (also: role missing, under scram) */,
  '28000' /* invalid_authorization_specification */, '3D000' /* invalid_catalog_name: database missing */,
]);

export function isRetryableBootError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (typeof e?.code === 'string') return RETRY_CODES.has(e.code);
  // node-postgres's own connect timeout carries no code
  return typeof e?.message === 'string' && /Connection terminated|timeout/i.test(e.message);
}

export interface WaitOptions {
  connect: () => Promise<void>;
  deadlineMs?: number;
  logEveryMs?: number;
  retryEveryMs?: number;
  log?: (line: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class DatabaseWaitError extends Error {
  constructor(message: string, options?: { cause?: unknown }) { super(message, options); this.name = 'DatabaseWaitError'; }
}

const describe = (err: unknown): string => {
  const e = err as { code?: unknown; message?: unknown };
  return `${typeof e?.code === 'string' ? `${e.code} ` : ''}${typeof e?.message === 'string' ? e.message : String(err)}`;
};

/** Resolves once `connect` succeeds; throws DatabaseWaitError after `deadlineMs` or on a non-retryable error. */
export async function waitForDatabase(o: WaitOptions): Promise<{ attempts: number }> {
  const deadlineMs = o.deadlineMs ?? 60_000;
  const logEveryMs = o.logEveryMs ?? 5_000;
  const retryEveryMs = o.retryEveryMs ?? 500;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = o.log ?? (() => undefined);
  const started = now();
  let lastLog = -Infinity;
  for (let attempts = 1; ; attempts++) {
    try {
      await o.connect();
      return { attempts };
    } catch (err) {
      if (!isRetryableBootError(err)) throw new DatabaseWaitError(`database refused the connection: ${describe(err)}`, { cause: err });
      const elapsed = now() - started;
      if (elapsed >= deadlineMs) throw new DatabaseWaitError(`database not reachable after ${Math.round(elapsed / 1000)} s; last error: ${describe(err)}`, { cause: err });
      if (now() - lastLog >= logEveryMs) { lastLog = now(); log(`waiting for the database (${describe(err)})`); }
      await sleep(retryEveryMs);
    }
  }
}
