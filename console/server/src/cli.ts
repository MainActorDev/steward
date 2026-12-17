/** `steward-console [serve]` and `steward-console admin reset <email>` (stage 1.3). More arrive in 1.5 (restore). */

import { parseArgs } from 'node:util';
import { ConfigError, loadConfig } from './config.ts';
import { createPool } from './db/pool.ts';
import { issueReset } from './accounts/resets.ts';
import { serve } from './main.ts';

export const USAGE = `usage: steward-console [command]

commands:
  serve                     start the Console (the default)
  admin reset <email>       print a one-time password-reset link (valid 1 hour) for that user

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

/** Returns the exit code; `serve` resolves once the server is listening (the process then lives on). */
export async function runCli(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ allowPositionals: true; options: { help: { type: 'boolean'; short: 'h' } } }>>;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { help: { type: 'boolean', short: 'h' } } });
  } catch (err) {
    process.stderr.write(`steward-console: ${(err as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (parsed.values.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  const [command = 'serve', ...rest] = parsed.positionals;
  if (command === 'serve' && rest.length === 0) return serve(env);
  if (command === 'admin' && rest[0] === 'reset' && rest.length === 2) return adminReset(rest[1]!, env);
  process.stderr.write(`steward-console: unknown command: ${[command, ...rest].join(' ')}\n${USAGE}\n`);
  return 2;
}
