#!/usr/bin/env node
/** steward-eval — post an eval results file (written by `writeResults`) to a Steward Console and exit by its gate
 *  verdict. All logic lives in src/console/eval-cli.ts (type-checked, unit-tested); this file only wires the real
 *  process in. It sets `process.exitCode` and lets Node exit on its own: `process.exit()` would cut piped output.
 *
 *    npx --no -- steward-eval post eval-results.json --junit junit.xml   (STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY from env)
 *  (`--no`: never download; the bare name `steward-eval` on npm isn't this package) */
import { readFile, writeFile } from 'node:fs/promises';
import { runEvalCli, worstExit, EXIT, type ExitCode } from '../src/console/eval-cli.ts';

/** The exit code set so far (unset = 0); anything outside 0–5 counts as an internal error. */
const currentExit = (): ExitCode => {
  const c = Number(process.exitCode ?? 0);
  return c === 0 || c === 1 || c === 2 || c === 3 || c === 4 || c === 5 ? c : EXIT.INTERNAL;
};

/** Any error that escapes the run, synchronous or not (a timer, a stream 'error', a stray rejection), is
 *  INTERNAL_ERROR, exit 3: Node's own default would be exit 1, which reads as a failed gate. Only the error's class
 *  is printed (a message or `cause` may carry the URL). Every write keeps the WORST code (4 > 3 > 2 > 1 > 5 > 0):
 *  an error firing mid-run must not be overwritten by the run's 0 or 1, and a late error must not lower a 4. */
const internal = (e: unknown): void => {
  process.stderr.write(`steward-eval: INTERNAL_ERROR (${e instanceof Error ? e.name : typeof e}); please report it\n`);
  process.exitCode = worstExit([currentExit(), EXIT.INTERNAL]);
};
process.on('uncaughtException', internal);
process.on('unhandledRejection', internal);

try {
  const code = await runEvalCli({
    argv: process.argv.slice(2),
    env: process.env,
    out: (s) => { process.stdout.write(s); },
    err: (s) => { process.stderr.write(s); },
    readFile: (p) => readFile(p, 'utf8'),
    writeFile: (p, d) => writeFile(p, d, 'utf8'),
  });
  process.exitCode = worstExit([currentExit(), code]);
} catch (e) {
  // INTERNAL_ERROR (exit 3): a crash must never read as a failed gate
  internal(e);
}
