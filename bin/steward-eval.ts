#!/usr/bin/env node
/** steward-eval — post an eval results file (written by `writeResults`) to a Steward Console and exit by its gate
 *  verdict. All logic lives in src/console/eval-cli.ts (type-checked, unit-tested); this file only wires the real
 *  process in. It sets `process.exitCode` and lets Node exit on its own: `process.exit()` would cut piped output.
 *
 *    npx steward-eval post eval-results.json --junit junit.xml   (STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY from env) */
import { readFile, writeFile } from 'node:fs/promises';
import { runEvalCli, EXIT } from '../src/console/eval-cli.ts';

try {
  process.exitCode = await runEvalCli({
    argv: process.argv.slice(2),
    env: process.env,
    out: (s) => { process.stdout.write(s); },
    err: (s) => { process.stderr.write(s); },
    readFile: (p) => readFile(p, 'utf8'),
    writeFile: (p, d) => writeFile(p, d, 'utf8'),
  });
} catch (e) {
  // INTERNAL_ERROR (exit 3): a crash must never read as a failed gate; the message names the error class only
  process.stderr.write(`steward-eval: INTERNAL_ERROR (${e instanceof Error ? e.name : typeof e}); please report it\n`);
  process.exitCode = EXIT.INTERNAL;
}
