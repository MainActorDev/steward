/** Console stage 4.1 (plan 20261219T000000Z-butler-console-v1-phase-4, M4, N8b, 11.2-5a): `src/console/redact.ts` and
 *  everything it imports load under plain `node` type stripping — no tsx, no loader — because the Console's redaction
 *  worker (stage 4.2) loads this graph that way. A non-erasable construct (enum, namespace, parameter property) or an
 *  import of `src/provider/` (whose `ProviderError` has parameter properties) fails here. */

import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const run = promisify(execFile);
const REDACT = pathToFileURL(fileURLToPath(new URL('../src/console/redact.ts', import.meta.url))).href;

describe('redact.ts is erasable TypeScript (the Console worker loads it without tsx)', () => {
  it('node alone imports it and redacts a sample', async () => {
    const env = { ...process.env };
    delete env['NODE_OPTIONS']; // no inherited --import tsx (or any loader vitest may add)
    const script = `
      const m = await import(${JSON.stringify(REDACT)});
      const key = ['sk', 'a1B2c3D4e5F6g7H8i9J0kLmN'].join('-');
      const r = m.redactText('k=' + key + ' \\u0000', { kind: 'tool.result', runId: 'r', spanId: 's' });
      console.log(JSON.stringify(r));`;
    const { stdout } = await run(process.execPath, ['--input-type=module', '--no-warnings', '-e', script], { env, timeout: 15_000 });
    expect(JSON.parse(stdout.trim())).toEqual({ text: 'k=[REDACTED:api_key] \uFFFD', redactions: 1, sanitized: 1 });
  });
});
