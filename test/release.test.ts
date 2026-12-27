/** The release's version pins agree (the release commit of SDK 0.17.0 and Console 0.9.0, serve plan S6): package.json,
 *  STEWARD_VERSION, both Console packages, the README badges, the CHANGELOG's release heading, the docs' version lines.
 *  A release that bumps one place and not another fails here, before a tag's guard (publish.yml, serve-image.yml,
 *  console-image.yml) refuses it on GitHub. */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STEWARD_VERSION } from '../src/version.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8');
const v = (JSON.parse(read('package.json')) as { version: string }).version;
const cv = (JSON.parse(read('console/server/package.json')) as { version: string }).version;

describe('release pins', () => {
  it('the SDK: package.json = STEWARD_VERSION; the Console: server = web', () => {
    expect(STEWARD_VERSION).toBe(v);
    expect((JSON.parse(read('console/web/package.json')) as { version: string }).version).toBe(cv);
  });

  it('the README badges name both versions and link their tags', () => {
    const r = read('README.md');
    expect(r).toContain(`<a href="https://github.com/MainActorDev/steward/releases/tag/v${v}"><img src="https://img.shields.io/badge/steward-v${v}-blue" alt="Steward SDK ${v}" /></a>`);
    expect(r).toContain(`<a href="https://github.com/MainActorDev/steward/releases/tag/console-v${cv}"><img src="https://img.shields.io/badge/console-v${cv}-blue" alt="Steward Console ${cv}" /></a>`);
  });

  it('the CHANGELOG: an empty [Unreleased], then a dated release heading naming both; nothing left "next release" or "unreleased"', () => {
    const c = read('CHANGELOG.md');
    const headings = [...c.matchAll(/^### \[([^\]]+)\](.*)$/gm)].map((m) => [m[1]!, m[2]!] as const);
    expect(headings[0]![0]).toBe('Unreleased');
    const [ver, rest] = headings[1]!;
    expect(ver).toBe(cv);
    expect(rest).toMatch(new RegExp(`^ — \\d{4}-\\d{2}-\\d{2} — Steward Console ${cv.replaceAll('.', '\\.')} and Steward ${v.replaceAll('.', '\\.')}: `));
    expect(c.slice(c.indexOf('### [Unreleased]') + 16, c.indexOf(`### [${cv}]`)).trim()).toBe('');
    expect(c).not.toMatch(/\(next release\)/);
    expect(c).not.toMatch(/^### \[[^\]]+\] — unreleased/m);
    for (const h of c.match(/^### (Added|Changed|Fixed|Removed) — Steward \d+\.\d+\.\d+/gm) ?? []) expect(h).toBeDefined();
    expect(c).toContain(`### Added — Steward ${v}: \`steward serve\` stage S6`);
  });

  it('the docs: the Console tag table\'s X.Y.Z row and serve\'s sample startup line', () => {
    expect(read('docs/console.md')).toContain(`| \`${cv}\` (\`X.Y.Z\`) | the release \`console-v${cv}\` | no |`);
    expect(read('docs/serve.md')).toContain(`# steward serve ${v}: listening on http://127.0.0.1:8787`);
  });
});
