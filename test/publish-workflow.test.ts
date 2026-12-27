/** steward serve S7 (plan OQ3 (a)): the npm release path. `publish.yml` publishes the packed SDK from a release tag
 *  `vX.Y.Z` with npm provenance and nothing else can start it; `check.yml`'s `package` job builds, packs and runs the
 *  consumer smoke test on every pull request (Node 24.12.0, the declared minimum, and 24.24.0). Nothing here runs a
 *  workflow: it pins their shape. Action pins (SHA + `# vX`, one commit per action across all workflows) are checked
 *  by `console/server/test/workflows.test.ts`. */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

interface Step { id?: string; name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, string>; if?: string }
interface Job { 'timeout-minutes'?: number; 'runs-on': string; if?: string; environment?: string | { name: string }; permissions?: Record<string, string>; strategy?: { matrix: Record<string, unknown>; 'fail-fast'?: boolean }; steps: Step[] }
interface Workflow { on: Record<string, unknown>; permissions?: Record<string, string>; concurrency?: { group: string; 'cancel-in-progress': boolean }; jobs: Record<string, Job> }

const read = (f: string): string => readFileSync(fileURLToPath(new URL(`../.github/workflows/${f}`, import.meta.url)), 'utf8');
const publishText = read('publish.yml');
const publish = parse(publishText) as Workflow;
const check = parse(read('check.yml')) as Workflow;
/** run a workflow step's script under bash with a stand-in `npm` on PATH that prints `stdout` and exits `code`, the way
 *  the real npm 11 answers `npm view … --json` (an error is a JSON object `{"error":{"code":"E404",…}}` on stdout, exit 1;
 *  captured from npm 11.21.3: E404 for a missing package, ECONNREFUSED for an unreachable registry) */
function runStep(script: string, env: Record<string, string>, npm: { stdout: string; code: number }): { code: number; out: string; output: string; npmArgs: string } {
  const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'step-'));
  try {
    writeFileSync(join(dir, 'npm.out'), npm.stdout);
    writeFileSync(join(dir, 'npm'), `#!/bin/sh\necho "$*" >> '${dir}/npm.args'\ncat '${dir}/npm.out'\nexit ${npm.code}\n`, { mode: 0o755 });
    writeFileSync(join(dir, 'gh-output'), '');
    const r = spawnSync('bash', ['-c', script], { env: { PATH: `${dir}:${process.env['PATH'] ?? ''}`, GITHUB_OUTPUT: join(dir, 'gh-output'), ...env }, encoding: 'utf8' });
    const args = (() => { try { return readFileSync(join(dir, 'npm.args'), 'utf8'); } catch { return ''; } })();
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`, output: readFileSync(join(dir, 'gh-output'), 'utf8'), npmArgs: args };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const npmError = (code: string): { stdout: string; code: number } => ({ stdout: JSON.stringify({ error: { code, summary: `${code} summary`, detail: '' } }, null, 2), code: 1 });
const npmOk = (json: string): { stdout: string; code: number } => ({ stdout: json, code: 0 });

const SHA = /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/;

describe('publish.yml', () => {
  const jobs = publish.jobs;
  it('starts only on a release tag vX.Y.Z: no pull request, branch, schedule or manual run', () => {
    expect(publish.on).toEqual({ push: { tags: ['v[0-9]+.[0-9]+.[0-9]+'] } });
    expect(Object.keys(jobs)).toEqual(['build', 'smoke-minimum', 'publish']);
    expect(jobs['build']!.if).toBe("startsWith(github.ref, 'refs/tags/v')");
  });

  it('S7 review H1: only the publish job can mint the OIDC token; it needs both build jobs, runs in the npm environment', () => {
    expect(publish.permissions).toEqual({});
    expect(jobs['build']!.permissions).toEqual({ contents: 'read' });
    expect(jobs['smoke-minimum']!.permissions).toEqual({ contents: 'read' });
    expect(jobs['publish']!.permissions).toEqual({ 'id-token': 'write' });
    expect(Object.entries(jobs).filter(([, j]) => JSON.stringify(j.permissions ?? {}).includes('id-token')).map(([n]) => n)).toEqual(['publish']);
    expect(jobs['build']!.environment).toBeUndefined();
    expect(jobs['smoke-minimum']!.environment).toBeUndefined();
    expect(jobs['publish']!.environment).toBe('npm');
    expect((jobs['publish'] as Job & { needs?: string[] }).needs).toEqual(['build', 'smoke-minimum']);
  });

  it('S7 review H1: no step of the id-token job checks out, installs or runs project code: it downloads the tarball, verifies it, sets up Node and stages that file', () => {
    const steps = jobs['publish']!.steps;
    expect(steps.flatMap((s) => (s.uses ? [s.uses.split('@')[0]] : []))).toEqual(['actions/download-artifact', 'actions/setup-node']);
    const runs = steps.flatMap((s) => (s.run ? [s.run] : []));
    // what the steps execute (an `echo` only prints: the summary names the approve commands for the maintainer)
    const executed = runs.map((r) => r.split('\n').filter((l) => !/^\s*(echo|\{|\}|#)/.test(l)).join('\n'));
    for (const r of executed) {
      expect(r, r).not.toMatch(/\b(pnpm|yarn|corepack|npx|bun|node)\b|npm (install|i|ci|exec|run|run-script|test|pack|rebuild|explore)\b|scripts\/|\.\/[a-z]/);
      for (const cmd of r.match(/\bnpm [a-z]+(?: [a-z]+)?/g) ?? []) expect(['npm view', 'npm stage publish'], r).toContain(cmd);
    }
    const stage = runs.filter((r) => /npm stage publish/.test(r));
    expect(stage).toHaveLength(2);
    for (const r of stage) expect(r.trim()).toBe('npm stage publish "$RUNNER_TEMP/pkg/mainactordev-steward-$VERSION.tgz" --provenance --access public --ignore-scripts --tag "$DIST_TAG"');
    // the tarball is the build job's: its sha256 (a job output, stored apart from the artifact) checked before anything else
    const verify = steps.findIndex((s) => /sha256sum -c/.test(s.run ?? ''));
    expect(verify).toBe(1);
    expect(steps[verify]!.env).toMatchObject({ SHA256: '${{ needs.build.outputs.sha256 }}', VERSION: '${{ needs.build.outputs.version }}' });
    expect(steps[verify]!.run).toContain('echo "$SHA256  $f" | sha256sum -c -');
    expect(publish.jobs['publish']!.steps.some((s) => s.uses?.startsWith('actions/checkout@'))).toBe(false);
  });

  it('S7 review H2: stages on Node 24.24.0 (npm 11.21.3: npm stage needs >= 11.15.0, OIDC >= 11.5.1), no package-manager cache in release jobs', () => {
    const node = jobs['publish']!.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
    expect(node?.with).toEqual({ 'node-version': '24.24.0', 'registry-url': 'https://registry.npmjs.org', 'package-manager-cache': false });
    const b = jobs['build']!.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
    expect(b?.with).toEqual({ 'node-version': '24.24.0', 'package-manager-cache': false });
    const m = jobs['smoke-minimum']!.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
    expect(m?.with).toEqual({ 'node-version': '24.12.0', 'package-manager-cache': false });
  });

  it('S7 review M1: the token path is explicit: only when the npm environment\'s NPM_BOOTSTRAP variable is true, only for a package not on npm yet, and the run says which path it took', () => {
    const steps = jobs['publish']!.steps;
    const trusted = steps.find((s) => s.name === 'Stage on npm (trusted publishing, OIDC)')!;
    const boot = steps.find((s) => s.name === 'Stage on npm (bootstrap: stage-only token, first publish only)')!;
    expect(trusted.if).toBe("vars.NPM_BOOTSTRAP != 'true'");
    expect(trusted.env).toEqual({ DIST_TAG: '${{ steps.disttag.outputs.tag }}' });
    expect(boot.if).toBe("vars.NPM_BOOTSTRAP == 'true'");
    expect(boot.env).toEqual({ NODE_AUTH_TOKEN: '${{ secrets.NPM_TOKEN }}', DIST_TAG: '${{ steps.disttag.outputs.tag }}' });
    // the token reaches that one step; nothing else names a secret
    expect(Object.values(jobs).flatMap((j) => j.steps).filter((s) => JSON.stringify(s).includes('secrets.')).map((s) => s.name)).toEqual([boot.name]);
    const mode = steps.find((s) => s.name === 'npm auth mode')!;
    expect(mode.env).toEqual({ BOOTSTRAP: '${{ vars.NPM_BOOTSTRAP }}' });
    expect(mode.run).toContain('::notice::npm auth: trusted publishing (OIDC)');
    expect(mode.run).toContain('::notice::npm auth: bootstrap token (stage-only granular token)');
    // a bootstrap run refuses when the package already exists (then trusted publishing must be used)
    expect(mode.run).toContain('npm view @mainactordev/steward versions --json');
    // the step's own script against a stand-in npm answering as the registry would
    const mode$ = (bootstrap: string, npm: { stdout: string; code: number }) => runStep(mode.run!, { BOOTSTRAP: bootstrap }, npm);
    expect(mode$('', npmOk('["0.17.0"]'))).toMatchObject({ code: 0, out: expect.stringContaining('npm auth: trusted publishing (OIDC)') });
    expect(mode$('true', npmError('E404'))).toMatchObject({ code: 0, out: expect.stringContaining('npm auth: bootstrap token') });
    // staging a new package publishes a public placeholder 0.0.0-stage (npm docs): a retry after a rejected stage is still a bootstrap
    expect(mode$('true', npmOk('"0.0.0-stage"'))).toMatchObject({ code: 0, out: expect.stringContaining('npm auth: bootstrap token') });
    expect(mode$('true', npmOk('["0.0.0-stage"]')).code).toBe(0);
    expect(mode$('true', npmOk('["0.0.0-stage", "0.17.0"]'))).toMatchObject({ code: 1, out: expect.stringContaining('already on npm') });
    expect(mode$('true', npmOk('"0.17.0"')).code).toBe(1);
    const order = ['npm auth mode', trusted.name, boot.name].map((n) => steps.findIndex((s) => s.name === n));
    expect(order[0]).toBeLessThan(order[1]!);
    expect(order[0]).toBeLessThan(order[2]!);
  });

  it('S7 review N2: the bootstrap check fails closed: only npm\'s E404 means "not on npm"; any other registry error stops the run before the token is used', () => {
    const mode = jobs['publish']!.steps.find((s) => s.name === 'npm auth mode')!;
    const boot = (npm: { stdout: string; code: number }) => runStep(mode.run!, { BOOTSTRAP: 'true' }, npm);
    expect(boot(npmError('E404'))).toMatchObject({ code: 0, out: expect.stringContaining('npm auth: bootstrap token') });
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', 'E500', 'E503', 'E429', 'E401', 'E403']) {
      const r = boot(npmError(code));
      expect(r.code, code).toBe(1);
      expect(r.out, code).toContain(`::error::npm view @mainactordev/steward failed (${code})`);
      expect(r.out, code).not.toContain('npm auth: bootstrap token');
    }
    // no JSON at all (npm crashed): still closed
    expect(boot({ stdout: '', code: 1 })).toMatchObject({ code: 1, out: expect.stringContaining('::error::npm view @mainactordev/steward failed (unknown)') });
    // the trusted path never asks the registry
    expect(runStep(mode.run!, { BOOTSTRAP: '' }, npmError('ECONNREFUSED'))).toMatchObject({ code: 0, npmArgs: '' });
  });

  it('S7 review N3: a version below npm\'s current latest (a backport) is staged with the dist-tag latest-<line> (npm\'s own latest-6 convention), never moving latest back', () => {
    const steps = jobs['publish']!.steps;
    const tagStep = steps.find((s) => s.name === 'npm dist-tag')!;
    expect(tagStep.id).toBe('disttag');
    const tag = (version: string, npm: { stdout: string; code: number }) => runStep(tagStep.run!, { VERSION: version }, npm);
    const cases: [string, { stdout: string; code: number }, string][] = [
      ['0.17.0', npmError('E404'), 'latest'],            // the first publish
      ['0.17.0', npmOk('"0.0.0-stage"'), 'latest'],      // only the staging placeholder so far
      ['0.18.0', npmOk('"0.17.0"'), 'latest'],
      ['0.17.0', npmOk('"0.17.0"'), 'latest'],           // the same version: npm refuses the duplicate itself
      ['0.17.1', npmOk('"0.18.0"'), 'latest-0.17'],      // pre-1.0 the minor is the release line
      ['0.9.10', npmOk('"0.10.0"'), 'latest-0.9'],       // numeric, not string, comparison
      ['1.9.4', npmOk('"2.3.0"'), 'latest-1'],
      ['2.2.9', npmOk('"2.3.0"'), 'latest-2'],
      ['2.3.0', npmOk('"2.2.10"'), 'latest'],
    ];
    for (const [version, npm, want] of cases) {
      const r = tag(version, npm);
      expect(r.code, `${version} vs ${npm.stdout}`).toBe(0);
      expect(r.output, `${version} vs ${npm.stdout}`).toBe(`tag=${want}\n`);
      expect(r.out).toContain(`::notice::npm dist-tag: ${want}`);
      expect(r.npmArgs.trim()).toBe('view @mainactordev/steward dist-tags.latest --json');
    }
    // fail closed on a registry error (a wrong tag would move latest back)
    for (const code of ['ECONNREFUSED', 'E500']) expect(tag('0.17.1', npmError(code))).toMatchObject({ code: 1, out: expect.stringContaining(`::error::npm view @mainactordev/steward dist-tags.latest failed (${code})`) });
    // npm refuses dist-tags that parse as semver ranges and advises tags not starting with a digit or "v" (npm-dist-tag docs)
    for (const [, , want] of cases) expect(want).toMatch(/^latest(-\d+(\.\d+)?)?$/);
    // both stage steps pass it; it runs after the auth mode and before them
    for (const n of ['Stage on npm (trusted publishing, OIDC)', 'Stage on npm (bootstrap: stage-only token, first publish only)']) {
      const st = steps.find((s) => s.name === n)!;
      expect(st.run!.trim()).toBe('npm stage publish "$RUNNER_TEMP/pkg/mainactordev-steward-$VERSION.tgz" --provenance --access public --ignore-scripts --tag "$DIST_TAG"');
      expect(st.env?.['DIST_TAG']).toBe('${{ steps.disttag.outputs.tag }}');
      expect(steps.indexOf(st)).toBeGreaterThan(steps.indexOf(tagStep));
    }
    expect(steps.indexOf(tagStep)).toBeGreaterThan(steps.findIndex((s) => s.name === 'npm auth mode'));
  });

  it('the run summary names what the maintainer approves: the version and the tarball\'s sha1 (npm\'s SHASUM) and sha256', () => {
    const steps = jobs['publish']!.steps;
    const last = steps[steps.length - 1]!;
    expect(last.name).toBe('Next — a maintainer approves with 2FA');
    expect(last.run).toContain('sha1sum "$f"');
    expect(last.run).toContain('echo "- SHASUM (sha1): $(sha1sum "$f" | cut -d\' \' -f1)"');
    expect(last.run).toContain('echo "- sha256: $(sha256sum "$f" | cut -d\' \' -f1)"');
    expect(last.run).toContain('>> "$GITHUB_STEP_SUMMARY"');
    expect(last.run).toContain('echo "- dist-tag: $DIST_TAG"');
    expect(last.env).toEqual({ DIST_TAG: '${{ steps.disttag.outputs.tag }}' });
  });

  it('a publish is never cancelled half-way', () => {
    expect(publish.concurrency).toEqual({ group: 'publish-${{ github.ref }}', 'cancel-in-progress': false });
  });

  it('every action is pinned by commit, GitHub\'s own included; checkouts keep no credentials', () => {
    const steps = Object.values(jobs).flatMap((j) => j.steps);
    const uses = steps.flatMap((s) => (s.uses ? [s.uses] : []));
    expect(uses.length).toBe(9);
    for (const u of uses) expect(u).toMatch(SHA);
    expect(publishText.split('\n').filter((l) => /^\s*-?\s*uses:/.test(l)).every((l) => /# v\d/.test(l))).toBe(true);
    for (const co of steps.filter((s) => s.uses?.startsWith('actions/checkout@'))) expect(co.with).toMatchObject({ 'persist-credentials': false });
  });

  it('build: guard → install → typecheck → pack (+ sha256) → the consumer smoke test → upload the tarball and its sha256', () => {
    const steps = jobs['build']!.steps;
    const at = (re: RegExp): number => steps.findIndex((s) => re.test(s.run ?? '') || re.test(s.uses ?? ''));
    const order = [/BASH_REMATCH/, /pnpm install --frozen-lockfile/, /pnpm run typecheck/, /pnpm pack --pack-destination/, /node scripts\/package-smoke\.ts/, /actions\/upload-artifact@/].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const pack = steps[order[3]!]!;
    expect(pack.id).toBe('pack');
    expect(pack.run).toContain('sha256sum "$f"');
    expect(pack.run).toContain('echo "sha256=$sha" >> "$GITHUB_OUTPUT"');
    const up = steps[order[5]!]!;
    expect(up.with).toEqual({ name: 'npm-package', path: '${{ runner.temp }}/pkg/', 'if-no-files-found': 'error', 'retention-days': 7 });
    expect((jobs['build'] as Job & { outputs?: Record<string, string> }).outputs).toEqual({ version: '${{ steps.guard.outputs.version }}', sha256: '${{ steps.pack.outputs.sha256 }}' });
  });

  it('smoke-minimum: the same tarball (sha256 checked) through the smoke test on Node 24.12.0, the declared minimum; no project install', () => {
    const steps = jobs['smoke-minimum']!.steps;
    const runs = steps.map((s) => s.run ?? '').join('\n');
    expect(runs).toContain('sha256sum -c -');
    expect(runs).toContain('node scripts/package-smoke.ts "$RUNNER_TEMP/pkg/mainactordev-steward-$VERSION.tgz"');
    expect(runs).not.toMatch(/pnpm install|npm ci/);
    expect(steps.some((s) => s.uses?.startsWith('actions/download-artifact@'))).toBe(true);
  });

  it('the guard: the tag is exactly vX.Y.Z, equals package.json and STEWARD_VERSION, and its commit is on main', () => {
    const guard = jobs['build']!.steps.find((s) => /BASH_REMATCH/.test(s.run ?? ''))!;
    expect(guard.id).toBe('guard');
    const g = guard.run!;
    expect(g).toContain('set -euo pipefail');
    expect(g).toContain('[[ "$GITHUB_REF_NAME" =~ ^v([0-9]+\\.[0-9]+\\.[0-9]+)$ ]]');
    expect(g).toContain("node -p 'require(\"./package.json\").version'");
    expect(g).toContain('src/version.ts');
    expect(g).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
    expect(g).toContain('echo "version=$v" >> "$GITHUB_OUTPUT"');
  });
});

describe('PR #83: no job that runs the package smoke test can hang CI', () => {
  // the smoke test hung for 40 minutes on Linux (an orphaned server held its pipes); GitHub's default job timeout is 360
  it('timeout-minutes 15 on check.yml\'s package job and publish.yml\'s build and smoke-minimum; 10 on publish', () => {
    expect(check.jobs['package']!['timeout-minutes']).toBe(15);
    expect(publish.jobs['build']!['timeout-minutes']).toBe(15);
    expect(publish.jobs['smoke-minimum']!['timeout-minutes']).toBe(15);
    expect(publish.jobs['publish']!['timeout-minutes']).toBe(10);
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
