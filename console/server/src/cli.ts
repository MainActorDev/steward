/** `steward-console [serve]` — the only command in stage 1.2; more arrive in 1.3 (admin reset) and 1.5 (restore). */

import { parseArgs } from 'node:util';
import { serve } from './main.ts';

export const USAGE = `usage: steward-console [command]

commands:
  serve    start the Console (the default)

configuration comes from the environment; see console/server/README.md`;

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
  if (rest.length > 0 || command !== 'serve') {
    process.stderr.write(`steward-console: unknown command: ${[command, ...rest].join(' ')}\n${USAGE}\n`);
    return 2;
  }
  return serve(env);
}
