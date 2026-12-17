/** Boot (plan §5.8, §5.9): config → loopback rule → wait for Postgres → pool → migrate → one timed Argon2id hash (E1) →
 *  claim token when logins are on and there is no admin → app → listen; SIGTERM/SIGINT drain
 *  in-flight requests for up to 30 s. A signal before the server listens exits at once: an open migration transaction
 *  is rolled back by Postgres when the connection goes. */

import { Client } from 'pg';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assertSafeBind, BindError, ConfigError, loadConfig } from './config.ts';
import { buildApp } from './app.ts';
import { createPool } from './db/pool.ts';
import { migrate, MigrateError } from './db/migrate.ts';
import { DatabaseWaitError, waitForDatabase } from './db/wait.ts';
import { bootLogger, type BootLog } from './log.ts';
import { timeOneHash } from './accounts/passwords.ts';
import { ensureClaimToken } from './accounts/setup.ts';

/** the Node floor for Argon2id off the event loop (plan E1; nodejs/node#62863, fixed in 24.16.0) */
export const MIN_NODE = [24, 16] as const;

export function nodeVersionWarning(version: string): string | null {
  const [maj = 0, min = 0] = version.replace(/^v/, '').split('.').map(Number);
  if (maj > MIN_NODE[0] || (maj === MIN_NODE[0] && min >= MIN_NODE[1])) return null;
  return `Node ${version} is older than ${MIN_NODE.join('.')}: password hashing will block the event loop (nodejs/node#62863); use Node >= ${MIN_NODE.join('.')}`;
}

export const DRAIN_MS = 30_000;

/** Starts the Console. Resolves with 0 once it listens, or with the exit code after a boot failure. */
export async function serve(env: NodeJS.ProcessEnv = process.env, log: BootLog = bootLogger()): Promise<number> {
  let app: FastifyInstance | null = null;
  let pool: Pool | null = null;
  const early = (signal: string): void => { log('warn', `${signal} before the Console was ready; exiting`); process.exit(1); };
  process.once('SIGTERM', early).once('SIGINT', early);
  try {
    const config = loadConfig(env);
    assertSafeBind(config);
    const warning = nodeVersionWarning(process.version);
    if (warning) log('warn', warning);
    await waitForDatabase({
      connect: async () => {
        const c = new Client({ connectionString: config.databaseUrl, connectionTimeoutMillis: 5_000 });
        try { await c.connect(); await c.query('SELECT 1'); } finally { await c.end().catch(() => undefined); }
      },
      log: (line) => log('warn', line),
    });
    pool = createPool(config.databaseUrl);
    const { ran, applied } = await migrate(pool);
    log('info', ran.length ? `applied migrations ${ran.join(', ')}` : 'no migrations to apply', { migrations: applied });
    log('info', 'password hashing (Argon2id) timed at boot', { argon2Ms: await timeOneHash() });
    // logins on and no enabled admin: print a one-time claim token (E33 writer, the only secret on stdout)
    if (config.logins) await ensureClaimToken(pool, config.publicUrl);
    app = buildApp({ config, pool });
    await app.listen({ host: config.host, port: config.port });
  } catch (err) {
    process.removeListener('SIGTERM', early).removeListener('SIGINT', early);
    await pool?.end().catch(() => undefined);
    if (err instanceof ConfigError || err instanceof BindError || err instanceof DatabaseWaitError || err instanceof MigrateError) {
      log('error', err.message, err instanceof MigrateError ? { code: err.code } : {});
      process.stderr.write(`steward-console: ${err.message}\n`);
      return 1;
    }
    throw err;
  }
  process.removeListener('SIGTERM', early).removeListener('SIGINT', early);
  const running = { app, pool };
  const stop = (signal: string): void => {
    running.app.log.info(`${signal}: draining (up to ${DRAIN_MS / 1000} s)`);
    const force = setTimeout(() => { running.app.log.warn('drain deadline passed; exiting'); process.exit(1); }, DRAIN_MS);
    force.unref();
    void running.app.close().then(() => running.pool.end()).then(() => { clearTimeout(force); process.exit(0); }, () => process.exit(1));
  };
  process.once('SIGTERM', () => stop('SIGTERM')).once('SIGINT', () => stop('SIGINT'));
  return 0;
}
