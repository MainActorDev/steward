/** The release's version pins agree (the release commit of SDK 0.17.0 and Console 0.9.0, serve plan S6): package.json,
 *  STEWARD_VERSION, both Console packages, the README badges, the CHANGELOG's release heading, the docs' version lines.
 *  A release that bumps one place and not another fails here, before a tag's guard (publish.yml, serve-image.yml,
 *  console-image.yml) refuses it on GitHub. */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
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

  it('the CHANGELOG: an empty [Unreleased], then the SDK\'s release [X.Y.Z] and the Console\'s [X.Y.Z], same date (S6 review L3)', () => {
    const c = read('CHANGELOG.md');
    const headings = [...c.matchAll(/^### \[([^\]]+)\](.*)$/gm)].map((m) => [m[1]!, m[2]!] as const);
    expect(headings[0]![0]).toBe('Unreleased');
    const [sdk, sdkRest] = headings[1]!;
    const [con, conRest] = headings[2]!;
    expect(sdk).toBe(v);
    expect(sdkRest).toMatch(new RegExp(`^ — (\\d{4}-\\d{2}-\\d{2}) — Steward ${v.replaceAll('.', '\\.')}: `));
    expect(con).toBe(cv);
    expect(conRest).toMatch(new RegExp(`^ — (\\d{4}-\\d{2}-\\d{2}) — Steward Console ${cv.replaceAll('.', '\\.')}: `));
    expect(/\d{4}-\d{2}-\d{2}/.exec(sdkRest)![0]).toBe(/\d{4}-\d{2}-\d{2}/.exec(conRest)![0]);
    expect(c.slice(c.indexOf('### [Unreleased]') + 16, c.indexOf(`### [${v}]`)).trim()).toBe('');
    // the SDK's sections sit under its heading, the Console's under the Console's
    const sdkPart = c.slice(c.indexOf(`### [${v}]`), c.indexOf(`### [${cv}]`));
    const conPart = c.slice(c.indexOf(`### [${cv}]`), c.indexOf('\n### [', c.indexOf(`### [${cv}]`) + 5));
    expect(sdkPart).toContain(`### Added — Steward ${v}: \`steward serve\` stage S6`);
    expect(sdkPart).not.toMatch(/^### \w+ — Console /m);
    expect(conPart).toMatch(/^### Added — Console \d/m);
    expect(conPart).not.toMatch(/^### \w+ — Steward \d/m);
    expect(c).not.toMatch(/\(next release\)/);
    expect(c).not.toMatch(/^### \[[^\]]+\] — unreleased/m);
  });

  it('no two release headings share a label: the old SDK history is [SDK X.Y.Z], the Console\'s [X.Y.Z] (S6 review L3)', () => {
    const c = read('CHANGELOG.md');
    const labels = [...c.matchAll(/^#{2,3} \[([^\]]+)\]/gm)].map((m) => m[1]!).filter((l) => l !== 'Unreleased');
    const dup = labels.filter((l, i) => labels.indexOf(l) !== i);
    expect(dup).toEqual([]);
    for (const l of ['SDK 0.8.0', 'SDK 0.7.0', 'SDK 0.5.0', 'SDK 0.5.0-rc']) expect(labels, l).toContain(l);
    // the file has never had compare links; none were added (S6 review L3: only if it had them)
    expect(c).not.toMatch(/^\[[^\]]+\]: https:/m);
  });

  it('the docs: the Console tag table\'s X.Y.Z row and serve\'s sample startup line', () => {
    expect(read('docs/console.md')).toContain(`| \`${cv}\` (\`X.Y.Z\`) | the release \`console-v${cv}\` | no |`);
    expect(read('docs/serve.md')).toContain(`# steward serve ${v}: listening on http://127.0.0.1:8787`);
  });
});

describe('docs/releasing.md: the owner\'s release checklist matches the workflows', () => {
  const doc = read('docs/releasing.md');
  const at = doc.indexOf('\n## Cutting a release');
  const section = at < 0 ? '' : doc.slice(at, doc.indexOf('\n## ', at + 5) < 0 ? undefined : doc.indexOf('\n## ', at + 5));
  const on = (f: string) => (parse(read(`.github/workflows/${f}`)) as { on: { push: { tags?: string[] } } }).on.push.tags;

  it('what each push triggers: console-v* → console-image; v* → publish and serve-image (as the workflows say)', () => {
    expect(at, 'section').toBeGreaterThan(0);
    expect(on('console-image.yml')).toEqual(['console-v*']);
    expect(on('publish.yml')).toEqual(['v[0-9]+.[0-9]+.[0-9]+']);
    expect(on('serve-image.yml')).toEqual(['v[0-9]+.[0-9]+.[0-9]+']);
    expect(section).toMatch(/\| tag `console-vX\.Y\.Z` \| `console-image` \|/);
    expect(section).toMatch(/\| tag `vX\.Y\.Z` \| `publish`, `serve-image` \|/);
    expect(section).toMatch(/\| merge to `main` \| `check`, `console-image`, `serve-image` \|/);
  });

  it('the order: main\'s runs green, then the Console tag, then the SDK tag on the same commit; the two approvals', () => {
    const iMain = section.indexOf('gh run list --branch main');
    const iConsole = section.indexOf(`git tag -a console-v${cv}`);
    const iSdk = section.indexOf(`git tag -a v${v}`);
    expect(iMain).toBeGreaterThan(0);
    expect(iConsole).toBeGreaterThan(iMain);
    expect(iSdk).toBeGreaterThan(iConsole);
    for (const s of ['Review deployments', 'Approve and deploy', 'Staged Packages', 'SHASUM', 'the same day']) expect(section, s).toContain(s);
  });

  it('the serve image\'s first publish: make the package public; then check both images and npm as a user', () => {
    expect(section).toContain('https://github.com/orgs/MainActorDev/packages/container/steward-serve/settings');
    expect(section).toContain(`gh attestation verify oci://ghcr.io/mainactordev/steward-serve:${v} -R MainActorDev/steward`);
    expect(section).toContain(`gh attestation verify oci://ghcr.io/mainactordev/steward-console:${cv} -R MainActorDev/steward`);
    expect(section).toContain('npm view @mainactordev/steward dist-tags');
  });

  it('S6 review M2: the serve image is tagged only after verify on both platforms and the owner\'s approval, after npm\'s', () => {
    // one-time: the serve-image environment with required reviewers, limited to v* tags
    expect(section).toMatch(/`serve-image` environment[^]*Required reviewers[^]*`v\*`/);
    expect(section).toMatch(/\| tag `vX\.Y\.Z` \| `publish`, `serve-image` \| [^|]*by digest[^|]*amd64 and arm64[^|]*`serve-image`[^|]*\|/);
    const iNpmStage = section.indexOf('Staged Packages');
    const iImage = section.indexOf('**Review deployments** → tick `serve-image`');
    expect(iImage).toBeGreaterThan(iNpmStage);
    expect(section).toContain('npm has not released');
    expect(section).not.toContain('waits for main\'s `serve-image` run');
  });

  it('rollback: a rejected npm stage → reject the serve-image deployment too; the digest stays untagged', () => {
    expect(section).toMatch(/\*\*npm, before you approve:\*\*[^]*reject the `serve-image` deployment too[^]*untagged/);
    expect(section).toMatch(/image tag is out but npm/);
  });

  it('GitHub Releases: the Console\'s not Latest, the SDK\'s Latest; rollback for each part', () => {
    expect(section).toContain(`gh release create console-v${cv} --verify-tag --latest=false`);
    expect(section).toContain(`gh release create v${v} --verify-tag --latest`);
    for (const s of ['migrate --down-to 0010', 'npm stage reject', 'npm deprecate', '72 hours', `steward-serve:${v.replace(/\.\d+$/, '')}`]) expect(section, s).toContain(s);
  });
});
