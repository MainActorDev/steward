/** `pg_dump` / `pg_restore` / `psql` helpers (E25): the connection goes to the tools as `PG*` environment variables,
 *  never as a URL on the command line (libpq splits a raw `@` or `&` in a password into a fake host and prints part of
 *  it); TLS options in the URL's query string become `PGSSLMODE` etc. (P2: node-postgres reads `sslmode` from the URL,
 *  `pg_dump` only from the environment). Dumps are written to `<file>.part` and renamed on success. Any error text is
 *  scrubbed of the URL and the password (raw and decoded) before it is logged or stored. */

import { execFile } from 'node:child_process';
import { renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** URL query parameter → libpq environment variable (the TLS-only parameters the `DATABASE_URL` rule allows) */
const QUERY_ENV: Record<string, string> = { sslmode: 'PGSSLMODE', sslrootcert: 'PGSSLROOTCERT', sslcert: 'PGSSLCERT', sslkey: 'PGSSLKEY' };

const decode = (v: string): string => v.replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });

/** the environment for a libpq tool: the base environment without any inherited `PG*` connection setting, plus the
 *  URL's parts; `database` overrides the URL's database (restore check, restore) */
export function pgEnv(databaseUrl: string, base: NodeJS.ProcessEnv = process.env, database?: string): NodeJS.ProcessEnv {
  const u = new URL(databaseUrl);
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!/^PG[A-Z]+$/.test(k) || k === 'PGTZ') out[k] = v;
  // an inherited PGSSLMODE (the documented alternative to ?sslmode=) is kept when the URL has none
  for (const k of Object.values(QUERY_ENV)) if (base[k] !== undefined) out[k] = base[k];
  out['PGHOST'] = u.hostname.replace(/^\[(.*)\]$/, '$1') || 'localhost';
  if (u.port) out['PGPORT'] = u.port;
  if (u.username) out['PGUSER'] = decode(u.username);
  if (u.password) out['PGPASSWORD'] = decode(u.password);
  else if (base['PGPASSWORD'] !== undefined) out['PGPASSWORD'] = base['PGPASSWORD'];
  out['PGDATABASE'] = database ?? decode(u.pathname.replace(/^\//, ''));
  for (const [param, name] of Object.entries(QUERY_ENV)) {
    const v = u.searchParams.get(param);
    if (v !== null) out[name] = v;
  }
  out['PGAPPNAME'] = 'steward-console';
  return out;
}

/** removes the URL and every form of its password from a text */
export function scrub(text: string, databaseUrl: string): string {
  let out = text.split(databaseUrl).join('(database url)');
  let raw = '';
  try { raw = new URL(databaseUrl).password; } catch { /* not a URL: nothing else to cut */ }
  for (const pw of [raw, decode(raw), encodeURIComponent(decode(raw))]) if (pw.length >= 1) out = out.split(pw).join('(password)');
  return out;
}

export class PgToolError extends Error {
  constructor(message: string) { super(message); this.name = 'PgToolError'; }
}

export interface ToolOptions {
  /** directory of the PostgreSQL client tools; '' = PATH (the image's postgresql-client-17) */
  bin?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

/** runs a client tool against `databaseUrl` (optionally another database on the same server); rejects with a
 *  scrubbed `PgToolError` */
export async function pgTool(tool: 'pg_dump' | 'pg_restore' | 'psql', args: string[], databaseUrl: string, o: ToolOptions & { database?: string } = {}): Promise<string> {
  const file = o.bin ? join(o.bin, tool) : tool;
  try {
    const r = await run(file, args, { env: pgEnv(databaseUrl, o.env ?? process.env, o.database), timeout: o.timeoutMs ?? 0, maxBuffer: 16 * 1024 * 1024 });
    return r.stdout;
  } catch (err) {
    const e = err as { code?: unknown; stderr?: string; message?: string };
    const detail = (e.stderr?.trim() || e.message || String(err)).slice(0, 2000);
    const why = e.code === 'ENOENT' ? `${tool} not found (install the PostgreSQL ${'17'} client tools)` : `${tool} failed: ${detail}`;
    throw new PgToolError(scrub(why, databaseUrl));
  }
}

/** writes `dest` through `write(<dest>.part)`; the part file is renamed on success and removed on any failure */
export async function writeAtomically(dest: string, write: (part: string) => Promise<void>): Promise<void> {
  const part = `${dest}.part`;
  try {
    await write(part);
    renameSync(part, dest);
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
}

/** a `pg_dump --format=custom --no-owner` of the whole database into `dest` (via `.part`) */
export async function dumpTo(dest: string, databaseUrl: string, o: ToolOptions & { snapshot?: string } = {}): Promise<void> {
  await writeAtomically(dest, async (part) => {
    await pgTool('pg_dump', ['--format=custom', '--no-owner', ...(o.snapshot ? [`--snapshot=${o.snapshot}`] : []), `--file=${part}`], databaseUrl, o);
  });
}

/** UTC `YYYYMMDDhhmmss` */
export const stampOf = (d: Date): string => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
