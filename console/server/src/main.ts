/** Boot (plan §5.8, §5.9, §5.11): config → loopback rule → wait for Postgres → pool → pre-migration dump (E26) → migrate → one timed Argon2id hash (E1) →
 *  claim token when logins are on and there is no admin → app → listen → jobs (on the jobs-lock holder; none with
 *  STEWARD_CONSOLE_JOBS=off, phase-3 plan §6);
 *  SIGTERM/SIGINT drain
 *  in-flight requests for up to 30 s. A signal before the server listens exits at once: an open migration transaction
 *  is rolled back by Postgres when the connection goes. */

import { createRootSweeper } from './otlp/sweep.ts';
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
import { preMigrationDump, PreMigrationDumpError } from './jobs/backup.ts';
import { startJobs, type Jobs } from './jobs/runner.ts';
import { createWebhookSender } from './jobs/webhooks.ts';
import { createEvalPurger } from './jobs/eval-purge.ts';
import { recordKeyId } from './webhooks/rotate.ts';
import { openPresence, type Presence } from './db/presence.ts';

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
  let jobs: Jobs | null = null;
  let presence: Presence | null = null;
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
    // phase-8 D21 (W16): held for the process's life, so `migrate --down-to` refuses while this Console runs
    presence = await openPresence({ databaseUrl: config.databaseUrl, log: (level, msg) => log(level, msg) });
    if (config.backupDir === null) log('info', 'backups are off (STEWARD_CONSOLE_BACKUP_DIR is not set)');
    await preMigrationDump({ pool, databaseUrl: config.databaseUrl, dir: config.backupDir, skip: config.skipPreMigrationDump, now: new Date(), keepDays: config.backupKeep, log });
    const { ran, applied } = await migrate(pool);
    log('info', ran.length ? `applied migrations ${ran.join(', ')}` : 'no migrations to apply', { migrations: applied });
    log('info', 'password hashing (Argon2id) timed at boot', { argon2Ms: await timeOneHash() });
    // logins on and no enabled admin: print a one-time claim token (E33 writer, the only secret on stdout)
    if (config.logins) await ensureClaimToken(pool, config.publicUrl);
    // stage 5.2 (D12, R6): webhooks need the secret key; the sender runs only on the jobs leader
    const webhookSender = config.secrets ? createWebhookSender({ pool, keys: config.secrets }) : null;
    if (config.secrets) { const w = await recordKeyId(pool, config.secrets); if (w) log('warn', w); } // D8, N5: never on /readyz
    if (!config.secrets) log('info', 'webhooks are off (STEWARD_CONSOLE_SECRET_KEY is not set): budgets and the stop still work');
    const evalPurger = createEvalPurger({ pool, log: (level, msg, extra) => log(level, msg, extra) }); // runs on the jobs leader only
    const rootSweeper = createRootSweeper({ pool, log: (level, msg, extra) => log(level, msg, extra) }); // stage 9.2: jobs leader only
    app = buildApp({ config, pool, evalPurger, rootSweeper, ...(webhookSender ? { webhookSender } : {}) });
    await app.listen({ host: config.host, port: config.port });
    const appLog = app.log;
    if (config.jobs) jobs = startJobs({ pool, config, log: (level, msg, extra = {}) => appLog[level](extra, msg), evalPurger, rootSweeper, ...(webhookSender ? { webhooks: webhookSender } : {}) });
    else log('info', 'scheduled jobs are off on this instance (STEWARD_CONSOLE_JOBS=off): no retention, backup or restore check runs here');
  } catch (err) {
    process.removeListener('SIGTERM', early).removeListener('SIGINT', early);
    await jobs?.stop().catch(() => undefined);
    await presence?.close().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    if (err instanceof ConfigError || err instanceof BindError || err instanceof DatabaseWaitError || err instanceof MigrateError || err instanceof PreMigrationDumpError) {
      log('error', err.message, err instanceof MigrateError ? { code: err.code } : {});
      process.stderr.write(`steward-console: ${err.message}\n`);
      return 1;
    }
    throw err;
  }
  process.removeListener('SIGTERM', early).removeListener('SIGINT', early);
  const running = { app, pool, jobs, presence };
  const stop = (signal: string): void => {
    running.app.log.info(`${signal}: draining (up to ${DRAIN_MS / 1000} s)`);
    const force = setTimeout(() => { running.app.log.warn('drain deadline passed; exiting'); process.exit(1); }, DRAIN_MS);
    force.unref();
    void running.app.close().then(() => running.jobs?.stop()).then(() => running.presence?.close()).then(() => running.pool.end()).then(() => { clearTimeout(force); process.exit(0); }, () => process.exit(1));
  };
  process.once('SIGTERM', () => stop('SIGTERM')).once('SIGINT', () => stop('SIGINT'));
  return 0;
}
