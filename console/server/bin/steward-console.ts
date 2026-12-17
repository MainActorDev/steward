#!/usr/bin/env node
/** The Console's command line. Kept thin: everything is in src/cli.ts (type-checked, unit-tested). */
import { runCli } from '../src/cli.ts';

process.exitCode = await runCli(process.argv.slice(2));
