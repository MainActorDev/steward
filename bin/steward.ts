#!/usr/bin/env node
/** steward — the Steward command line (`steward serve ./agents.ts`). All logic lives in src/serve/cli.ts (type-checked,
 *  unit-tested); this file gates the Node version FIRST (before importing anything that could fail to load on an old
 *  Node), then wires the real process in. It sets `process.exitCode` and lets Node exit on its own.
 *
 *    npx tsx node_modules/@mainactordev/steward/bin/steward.ts serve ./agents.ts */
import { nodeSupport, errorClass } from '../src/serve/node-version.ts';

const gate = nodeSupport(process.version);
if (!gate.ok) {
  process.stderr.write(`steward: SERVE_NODE_UNSUPPORTED: ${gate.message}\n`);
  process.exitCode = 1;
} else {
  // a crash ends the process (a server left running in an unknown state is worse); only the error's class and code
  // are printed: a message or `cause` may carry a URL, a key or content
  const internal = (e: unknown): void => {
    process.stderr.write(`steward: INTERNAL: ${errorClass(e)}; please report it\n`, () => process.exit(3));
  };
  process.on('uncaughtException', internal);
  process.on('unhandledRejection', internal);
  const { runStewardCli } = await import('../src/serve/cli.ts');
  process.exitCode = await runStewardCli({
    argv: process.argv.slice(2),
    env: process.env,
    out: (s) => { process.stdout.write(s); },
    err: (s) => { process.stderr.write(s); },
    onSignal: (sig, fn) => { process.once(sig, fn); },
  });
}
