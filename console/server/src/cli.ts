/** `steward-console [serve]`, `steward-console admin reset <email>` (stage 1.3), `steward-console restore <file> --yes`
 *  (stage 1.5) and `steward-console bench a2 …` (stage 3.1, phase-3 plan P25). */

import { parseArgs } from 'node:util';
import { ConfigError, loadConfig } from './config.ts';
import { createPool } from './db/pool.ts';
import { issueReset } from './accounts/resets.ts';
import { serve } from './main.ts';
import { existsSync } from 'node:fs';
import { countTables } from './jobs/backup.ts';
import { pgTool, scrub, type ToolOptions } from './jobs/pg-tools.ts';

export const USAGE = `usage: steward-console [command]

commands:
  serve                     start the Console (the default)
  admin reset <email>       print a one-time password-reset link (valid 1 hour) for that user
  restore <file> --yes      replace the database's contents with a dump (stop the console service first:
                            docker compose stop console && docker compose run --rm console steward-console restore …)
  bench a2 [--seed small|full] [options]
                            the A2 read/ingest/live bench on a scratch database (STEWARD_TEST_PG: a role that may
                            CREATE DATABASE); never touches this instance's database or backups (console/server/bench/README.md)

configuration comes from the environment; see console/server/README.md`;

/** `admin reset <email>`: run in the container shell; prints the link on stdout. Exit 1 when no user has that email. */
export async function adminReset(email: string, env: NodeJS.ProcessEnv, out: (s: string) => void = (s) => { process.stdout.write(s); }): Promise<number> {
  let config;
  try { config = loadConfig(env); } catch (err) {
    if (err instanceof ConfigError) { process.stderr.write(`steward-console: ${err.message}\n`); return 1; }
    throw err;
  }
  const pool = createPool(config.databaseUrl, { max: 1, waitMs: 10_000 });
  try {
    const link = await issueReset(pool, email, config.publicUrl, new Date());
    if (!link) { process.stderr.write('steward-console: no user has that email\n'); return 1; }
    out(`Password reset link for ${email} (works once, until ${link.expiresAt.toISOString()}):\n${link.url}\n`);
    return 0;
  } finally {
    await pool.end();
  }
}

/** `restore <file> --yes`: `pg_restore --clean --if-exists --no-owner --exit-on-error` into the database of
 *  `DATABASE_URL` (connection by `PG*` variables, E25), then prints the row count of every table. Without `--yes` it
 *  refuses. Run it with the console service stopped: a running Console would write between the restore's statements. */
export async function restoreCommand(file: string, yes: boolean, env: NodeJS.ProcessEnv, out: (s: string) => void = (s) => { process.stdout.write(s); }, tools: ToolOptions = {}): Promise<number> {
  const err = (m: string): number => { process.stderr.write(`steward-console: ${m}\n`); return 1; };
  if (!yes) { process.stderr.write(`steward-console: restore replaces every table of the Console's database with the dump's contents; stop the console service, then run it again with --yes\n`); return 2; }
  if (!existsSync(file)) return err(`no such file: ${file}`);
  let config;
  try { config = loadConfig(env); } catch (e) {
    if (e instanceof ConfigError) return err(e.message);
    throw e;
  }
  try {
    await pgTool('pg_restore', ['--clean', '--if-exists', '--no-owner', '--exit-on-error', `--dbname=${new URL(config.databaseUrl).pathname.slice(1)}`, file], config.databaseUrl, { ...tools, env });
  } catch (e) {
    return err(`restore failed: ${scrub((e as Error).message, config.databaseUrl)}`);
  }
  const pool = createPool(config.databaseUrl, { max: 1, waitMs: 10_000 });
  try {
    const counts = await countTables(pool);
    out(`restored ${file}\n${Object.entries(counts).map(([t, n]) => `  ${t}: ${n}`).join('\n')}\n`);
    return 0;
  } finally {
    await pool.end();
  }
}

/** Returns the exit code; `serve` resolves once the server is listening (the process then lives on). */
export async function runCli(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  // the bench parses its own options (loaded only when asked for)
  if (argv[0] === 'bench' && argv[1] === 'a2') {
    const { a2Main } = await import('../bench/a2.ts');
    return a2Main(argv.slice(2), env);
  }
  let parsed: ReturnType<typeof parseArgs<{ allowPositionals: true; options: { help: { type: 'boolean'; short: 'h' }; yes: { type: 'boolean' } } }>>;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { help: { type: 'boolean', short: 'h' }, yes: { type: 'boolean' } } });
  } catch (err) {
    process.stderr.write(`steward-console: ${(err as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (parsed.values.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  const [command = 'serve', ...rest] = parsed.positionals;
  if (command === 'serve' && rest.length === 0) return serve(env);
  if (command === 'admin' && rest[0] === 'reset' && rest.length === 2) return adminReset(rest[1]!, env);
  if (command === 'restore' && rest.length === 1) return restoreCommand(rest[0]!, parsed.values.yes === true, env);
  process.stderr.write(`steward-console: unknown command: ${[command, ...rest].join(' ')}\n${USAGE}\n`);
  return 2;
}
