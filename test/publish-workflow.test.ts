/** steward serve S7 (plan OQ3 (a)): the npm release path. `publish.yml` publishes the packed SDK from a release tag
 *  `vX.Y.Z` with npm provenance and nothing else can start it; `check.yml`'s `package` job builds, packs and runs the
 *  consumer smoke test on every pull request (Node 24.12.0, the declared minimum, and 24.24.0). Nothing here runs a
 *  workflow: it pins their shape. Action pins (SHA + `# vX`, one commit per action across all workflows) are checked
 *  by `console/server/test/workflows.test.ts`. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

interface Step { name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, string>; if?: string }
interface Job { 'runs-on': string; if?: string; environment?: string | { name: string }; permissions?: Record<string, string>; strategy?: { matrix: Record<string, unknown>; 'fail-fast'?: boolean }; steps: Step[] }
interface Workflow { on: Record<string, unknown>; permissions?: Record<string, string>; concurrency?: { group: string; 'cancel-in-progress': boolean }; jobs: Record<string, Job> }

const read = (f: string): string => readFileSync(fileURLToPath(new URL(`../.github/workflows/${f}`, import.meta.url)), 'utf8');
const publishText = read('publish.yml');
const publish = parse(publishText) as Workflow;
const check = parse(read('check.yml')) as Workflow;
const SHA = /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/;

describe('publish.yml', () => {
  it('starts only on a release tag vX.Y.Z: no pull request, branch, schedule or manual run', () => {
    expect(publish.on).toEqual({ push: { tags: ['v[0-9]+.[0-9]+.[0-9]+'] } });
    expect(Object.keys(publish.jobs)).toEqual(['publish']);
    expect(publish.jobs['publish']!.if).toBe("startsWith(github.ref, 'refs/tags/v')");
  });

  it('least privilege: nothing at the top; the job reads the repo and mints the OIDC token npm provenance needs', () => {
    expect(publish.permissions).toEqual({});
    expect(publish.jobs['publish']!.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
    expect(publish.jobs['publish']!.environment).toBe('npm');
  });

  it('a publish is never cancelled half-way', () => {
    expect(publish.concurrency).toEqual({ group: 'publish-${{ github.ref }}', 'cancel-in-progress': false });
  });

  it('every action is pinned by commit, GitHub\'s own included; checkout keeps no credentials', () => {
    const uses = publish.jobs['publish']!.steps.flatMap((s) => (s.uses ? [s.uses] : []));
    expect(uses.length).toBe(3);
    for (const u of uses) expect(u).toMatch(SHA);
    expect(publishText.split('\n').filter((l) => /^\s*-?\s*uses:/.test(l)).every((l) => /# v\d/.test(l))).toBe(true);
    const co = publish.jobs['publish']!.steps.find((s) => s.uses?.startsWith('actions/checkout@'));
    expect(co?.with).toMatchObject({ 'persist-credentials': false, 'fetch-depth': 0 });
  });

  it('the order: guard → install → pack → the consumer smoke test → npm publish --provenance --access public of that tarball', () => {
    const steps = publish.jobs['publish']!.steps;
    const at = (re: RegExp): number => steps.findIndex((s) => re.test(s.run ?? ''));
    const guard = at(/BASH_REMATCH/);
    const install = at(/pnpm install --frozen-lockfile/);
    const pack = at(/pnpm pack --pack-destination/);
    const smoke = at(/node scripts\/package-smoke\.ts/);
    const pub = at(/npm publish/);
    expect([guard, install, pack, smoke, pub].every((i) => i >= 0)).toBe(true);
    expect(guard).toBeLessThan(install);
    expect(install).toBeLessThan(pack);
    expect(pack).toBeLessThan(smoke);
    expect(smoke).toBeLessThan(pub);
    expect(steps[pub]!.run!.trim()).toBe('npm publish "$RUNNER_TEMP/pkg/mainactordev-steward-$VERSION.tgz" --provenance --access public');
    expect(steps[smoke]!.run!.trim()).toBe('node scripts/package-smoke.ts "$RUNNER_TEMP/pkg/mainactordev-steward-$VERSION.tgz"');
    // the token reaches only the publish step (empty once npm trusted publishing is set up: npm then uses OIDC)
    expect(steps[pub]!.env).toEqual({ NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}' });
    expect(steps.filter((s) => JSON.stringify(s).includes('secrets.')).length).toBe(1);
    // npm publish runs on the declared minimum Node (its npm ≥ 11.5.1 does trusted publishing), against the registry
    const node = steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
    expect(node?.with).toMatchObject({ 'node-version': '24.12.0', 'registry-url': 'https://registry.npmjs.org' });
  });

  it('the guard: the tag is exactly vX.Y.Z, equals package.json and STEWARD_VERSION, and its commit is on main', () => {
    const guard = publish.jobs['publish']!.steps.find((s) => /BASH_REMATCH/.test(s.run ?? ''))!.run!;
    expect(guard).toContain('set -euo pipefail');
    expect(guard).toContain('[[ "$GITHUB_REF_NAME" =~ ^v([0-9]+\\.[0-9]+\\.[0-9]+)$ ]]');
    expect(guard).toContain("node -p 'require(\"./package.json\").version'");
    expect(guard).toContain('src/version.ts');
    expect(guard).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
    expect(guard).toContain('echo "VERSION=$v" >> "$GITHUB_ENV"');
  });
});

describe('check.yml: the package job on every pull request', () => {
  it('builds, packs and runs the consumer smoke test on Node 24.12.0 and 24.24.0; never publishes; no OIDC token', () => {
    const job = check.jobs['package']!;
    expect(job.strategy).toEqual({ 'fail-fast': false, matrix: { node: ['24.12.0', '24.24.0'] } });
    const runs = job.steps.map((s) => s.run ?? '').join('\n');
    expect(runs).toContain('pnpm install --frozen-lockfile');
    expect(runs).toContain('pnpm pack --pack-destination "$RUNNER_TEMP/pkg"');
    expect(runs).toContain('node scripts/package-smoke.ts "$RUNNER_TEMP"/pkg/mainactordev-steward-*.tgz');
    const node = job.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
    expect(node?.with?.['node-version']).toBe('${{ matrix.node }}');
    expect(JSON.stringify(check)).not.toMatch(/npm publish|id-token/);
    expect(check.on).toEqual({ push: { branches: ['main'] }, pull_request: null });
  });
});

describe('pnpm is pinned exactly (S7 review L3)', () => {
  it('package.json packageManager is pnpm@10.34.10 (the Console image\'s pnpm), and every pnpm/action-setup reads it: no version: of its own', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as { packageManager?: string };
    expect(pkg.packageManager).toBe('pnpm@10.34.10');
    expect(readFileSync(fileURLToPath(new URL('../console/deploy/Dockerfile', import.meta.url)), 'utf8')).toContain('npm install -g pnpm@10.34.10');
    const dir = fileURLToPath(new URL('../.github/workflows/', import.meta.url));
    let setups = 0;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.yml'))) {
      const wf = parse(read(f)) as Workflow;
      for (const job of Object.values(wf.jobs)) for (const step of job.steps) {
        if (!step.uses?.startsWith('pnpm/action-setup@')) continue;
        setups += 1;
        expect(step.with?.['version'], `${f}: pnpm/action-setup sets its own version`).toBeUndefined();
      }
    }
    expect(setups).toBeGreaterThanOrEqual(6);
  });
});
