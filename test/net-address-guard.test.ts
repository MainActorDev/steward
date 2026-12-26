/** `steward serve` plan §12a (S1): the address guard lives in the SDK at `src/net/address-guard.ts`, published as the
 *  subpath `@mainactordev/steward/net/address-guard` (the Console's webhook sender and the MCP client share it). The
 *  subpath hands out the module's own objects, loads under plain `node` (erasable TS, no tsx), and reaches at run time
 *  only itself plus `node:dns/promises` and `node:net`. Done-when: `169.254.169.254`, `[::ffff:a9fe:a9fe]` and a DNS
 *  name resolving to `10.0.0.1` are refused. */

import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as sub from '@mainactordev/steward/net/address-guard';
import * as mod from '../src/net/address-guard.ts';

const run = promisify(execFile);
const FILE = fileURLToPath(new URL('../src/net/address-guard.ts', import.meta.url));

describe('address guard subpath', () => {
  it('the subpath is the module itself (toBe per export)', () => {
    expect(Object.keys(sub).sort()).toEqual(Object.keys(mod).sort());
    for (const k of Object.keys(mod) as Array<keyof typeof mod>) expect(sub[k], k).toBe(mod[k]);
  });

  it('imports only node:dns/promises and node:net (no loop, provider, telemetry or package)', () => {
    const src = readFileSync(FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const specs = [...src.matchAll(/(?:^|\n)\s*(?:import|export)\s+[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(specs.sort()).toEqual(['node:dns/promises', 'node:net']);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });

  it('plain node (type stripping, no loader) imports it and checks an address', async () => {
    const env = { ...process.env };
    delete env['NODE_OPTIONS'];
    const script = `const m = await import(${JSON.stringify(pathToFileURL(FILE).href)});
      console.log(JSON.stringify([m.addressAllowed('8.8.8.8'), m.addressAllowed('169.254.169.254')]));`;
    const { stdout } = await run(process.execPath, ['--input-type=module', '--no-warnings', '-e', script], { env, timeout: 15_000 });
    expect(JSON.parse(stdout.trim())).toEqual([true, false]);
  });
});

describe('address guard refusals (S1 done-when)', () => {
  it('refuses the metadata address in IPv4 and IPv4-mapped IPv6 spellings', () => {
    expect(sub.addressAllowed('169.254.169.254')).toBe(false);
    expect(sub.addressAllowed('::ffff:a9fe:a9fe')).toBe(false);
    expect(sub.addressAllowed('::ffff:169.254.169.254')).toBe(false);
  });
  it('a URL host spelled [::ffff:a9fe:a9fe] is refused as an IP literal, without DNS', async () => {
    const c = sub.checkWebhookUrl('https://[::ffff:a9fe:a9fe]/x');
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    let asked = 0;
    await expect(sub.resolveChecked(c.host, async () => { asked++; return []; })).rejects.toMatchObject({ reason: 'blocked_address' });
    expect(asked).toBe(0);
  });
  it('a DNS name resolving to 10.0.0.1 is refused; a public answer is returned for pinning', async () => {
    await expect(sub.resolveChecked('internal.example', async () => [{ address: '10.0.0.1', family: 4 }])).rejects.toBeInstanceOf(sub.GuardError);
    await expect(sub.resolveChecked('ok.example', async () => [{ address: '8.8.8.8', family: 4 }])).resolves.toEqual({ address: '8.8.8.8', family: 4 });
  });
});
