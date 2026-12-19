// REVIEW MODEL: the K12 worker under Vitest (the server package's own config: forks pool, no tsx in execArgv).
import { writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { runChecks } from './fixtures/r4-checks.ts';

test('r4 worker under vitest', async () => {
  const lines = await runChecks('vitest');
  if (process.env['R4_OUT']) writeFileSync(process.env['R4_OUT'], `${lines.join('\n')}\n`);
  expect(lines.length).toBeGreaterThan(1);
}, 60_000);
