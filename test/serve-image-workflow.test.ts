/** serve-image.yml (serve plan §12f, S6), pinned like console-image.yml: the same pinned actions and helper images,
 *  amd64 + arm64, `edge` + `sha-` on main, `X.Y.Z` + `X.Y` on the SDK tag `vX.Y.Z` (never `latest`), one build-provenance
 *  attestation, a verify job on the pushed digest (index, tags, attestation, serve/smoke.sh incl. the SIGTERM drain,
 *  each platform), pull requests build both platforms and smoke-test amd64 without pushing, a timeout on every job.
 *  The guard step's script runs here for real. No Docker: the workflow itself runs only on GitHub. */

import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8');

interface Step { id?: string; name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> }
interface Job { 'cache-mode'?: string; if?: string; needs?: string | string[]; 'runs-on': string; 'timeout-minutes'?: number; permissions?: Record<string, string>; outputs?: Record<string, string>; env?: Record<string, string>; steps: Step[] }
interface Workflow { on: Record<string, any>; permissions?: Record<string, string>; env?: Record<string, string>; concurrency?: { group: string; 'cancel-in-progress': unknown }; jobs: Record<string, Job> }
const wf = (f: string) => parse(read(`.github/workflows/${f}`)) as Workflow;
const W = wf('serve-image.yml');
const C = wf('console-image.yml');
const job = (n: string): Job => { const j = W.jobs[n]; expect(j, n).toBeDefined(); return j!; };
const named = (j: Job, re: RegExp): Step => { const s = j.steps.filter((x) => re.test(x.name ?? '')); expect(s, String(re)).toHaveLength(1); return s[0]!; };
const idx = (j: Job, s: Step) => j.steps.indexOf(s);
const uses = (j: Job, prefix: string): Step[] => j.steps.filter((s) => s.uses?.startsWith(`${prefix}@`));


/** S6 review M1 (the Ultralytics cache-poisoning pattern, Dec 2024): a job that can push, mint an OIDC token or write an
 *  attestation must not restore a GitHub Actions cache, since any job on main can write one. GitHub-enforced with
 *  `cache-mode: none` (docs: workflow syntax, cache-mode; zizmor's cache-poisoning audit), and no BuildKit cache. */
function cacheSafe(w: Workflow, privileged: string[], prOnly: string) {
  for (const [n, j] of Object.entries(w.jobs)) {
    const p = j.permissions ?? {};
    const writes = ['packages', 'id-token', 'attestations'].some((k) => p[k] === 'write');
    if (n === prOnly) { expect(writes, n).toBe(false); continue; }
    expect(j['cache-mode'], `${n}: cache-mode`).toBe('none');
    for (const s of j.steps) {
      expect(s.uses ?? '', `${n}: actions/cache`).not.toMatch(/^actions\/cache/);
      for (const k of ['cache-from', 'cache-to']) expect(s.with?.[k], `${n}: ${s.name ?? s.uses} ${k}`).toBeUndefined();
      if (s.uses?.startsWith('docker/build-push-action@')) expect(s.with?.['no-cache'], `${n}: no-cache`).toBe(true);
      if (s.uses?.startsWith('actions/setup-node@')) expect(s.with?.['package-manager-cache'], `${n}: setup-node cache`).toBe(false);
    }
  }
  for (const n of privileged) expect(Object.keys(w.jobs), n).toContain(n);
}

describe('serve-image.yml: no job that publishes restores a cache (S6 review M1)', () => {
  it('every job but the pull request build: cache-mode none, no BuildKit or setup-node cache; the PR build writes nothing', () => {
    cacheSafe(W, ['publish'], 'build');
  });
  it('the pull request build keeps its cache (its scope is the PR\'s merge ref; it holds no write permission)', () => {
    const b = W.jobs['build']!;
    expect(b.steps.filter((s) => s.with?.['cache-from'] === 'type=gha,scope=serve-image').length).toBeGreaterThan(0);
  });
});

describe('serve-image.yml: triggers and permissions', () => {
  it('main and vX.Y.Z tags publish (publish.yml\'s filter); pull requests build; the same paths; nothing else (no pull_request_target)', () => {
    expect(Object.keys(W.on).sort()).toEqual(['pull_request', 'push']);
    expect(W.on['push'].branches).toEqual(['main']);
    expect(W.on['push'].tags).toEqual(['v[0-9]+.[0-9]+.[0-9]+']);
    expect(W.on['push'].tags).toEqual(wf('publish.yml').on['push'].tags);
    expect(W.on['push'].paths).toEqual(W.on['pull_request'].paths);
  });

  it('the paths cover every input of the image (the dockerignore whitelist), serve/ and this workflow', () => {
    const paths = W.on['pull_request'].paths as string[];
    const covered = (f: string) => paths.some((p) => (p.endsWith('/**') ? f === p.slice(0, -3) || f.startsWith(p.slice(0, -2)) : p === f));
    const inputs = read('serve/Dockerfile.dockerignore').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('!')).map((l) => l.slice(1));
    expect(inputs.length).toBeGreaterThan(10);
    for (const f of [...inputs, 'serve/Dockerfile', 'serve/smoke.sh', '.github/workflows/serve-image.yml', 'console/deploy/image-check.py']) expect(covered(f), f).toBe(true);
  });

  it('least privilege: nothing at the top; only publish writes (packages, OIDC token, attestations); build and verify read', () => {
    expect(W.permissions).toEqual({});
    expect(job('build').permissions).toEqual({ contents: 'read' });
    expect(job('publish').permissions).toEqual({ contents: 'read', actions: 'read', packages: 'write', 'id-token': 'write', attestations: 'write' });
    expect(job('verify').permissions).toEqual({ contents: 'read', packages: 'read', attestations: 'read' });
    expect(Object.keys(W.jobs).sort()).toEqual(['build', 'publish', 'verify']);
  });

  it('every job has a timeout (a hung smoke test can\'t hold a runner for GitHub\'s 360 minutes)', () => {
    for (const [n, j] of Object.entries(W.jobs)) {
      expect(typeof j['timeout-minutes'], n).toBe('number');
      expect(j['timeout-minutes']!, n).toBeLessThanOrEqual(120);
    }
    expect(job('build')['timeout-minutes']).toBe(60);
    expect(job('publish')['timeout-minutes']).toBe(120); // may first wait up to 60 minutes for main's run
    expect(job('verify')['timeout-minutes']).toBe(30);
  });

  it('a publish is never cancelled half-way; a superseded pull request build is', () => {
    expect(W.concurrency?.group).toBe('serve-image-${{ github.ref }}');
    expect(W.concurrency?.['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}");
  });
});

describe('serve-image.yml: pins', () => {
  const SHA_LINE = /^\s*-?\s*uses:\s*([\w.-]+\/[\w./-]+)@([0-9a-f]{40}) # v\d+(\.\d+)*\s*$/;
  it('every action is pinned by commit with its version, the same commit console-image.yml uses', () => {
    const lines = read('.github/workflows/serve-image.yml').split('\n').filter((l) => /^\s*-?\s*uses:/.test(l));
    expect(lines.length).toBeGreaterThan(8);
    const consolePins = new Map(read('.github/workflows/console-image.yml').split('\n').map((l) => SHA_LINE.exec(l)).filter((m) => m !== null).map((m) => [m![1]!, m![2]!]));
    for (const l of lines) {
      const m = SHA_LINE.exec(l);
      expect(m, l).not.toBeNull();
      expect(consolePins.get(m![1]!), m![1]).toBe(m![2]);
    }
  });

  it('the image name, the two platforms, and the QEMU and BuildKit images (by digest) are the Console\'s', () => {
    expect(W.env!['IMAGE']).toBe('ghcr.io/mainactordev/steward-serve');
    expect(W.env!['PLATFORMS']).toBe('linux/amd64,linux/arm64');
    expect(W.env!['BINFMT_IMAGE']).toBe(C.env!['BINFMT_IMAGE']);
    expect(W.env!['BUILDKIT_IMAGE']).toBe(C.env!['BUILDKIT_IMAGE']);
  });
});

describe('serve-image.yml: pull requests build both platforms, smoke-test amd64, push nothing', () => {
  const b = job('build');
  it('runs only for pull requests', () => { expect(b.if).toBe("github.event_name == 'pull_request'"); });

  it('both platforms to an OCI layout (no push, no BuildKit provenance or SBOM), then the layout check with serve\'s marker', () => {
    const builds = uses(b, 'docker/build-push-action');
    expect(builds).toHaveLength(2);
    const all = builds[0]!.with!;
    expect(all).toMatchObject({ context: '.', file: 'serve/Dockerfile', platforms: '${{ env.PLATFORMS }}', push: false, provenance: false, sbom: false, outputs: 'type=oci,dest=${{ runner.temp }}/serve-image.tar', 'cache-from': 'type=gha,scope=serve-image', 'cache-to': 'type=gha,mode=max,scope=serve-image' });
    const check = named(b, /OCI layout|linux\/amd64 and linux\/arm64;/);
    expect(check.run).toContain('python3 console/deploy/image-check.py layout "$RUNNER_TEMP/serve-image.tar" --build-platform linux/x64 --marker usr/local/share/steward-serve/build-platform --what "dist/ (tsc)"');
    expect(idx(b, check)).toBeGreaterThan(idx(b, builds[0]!));
  });

  it('then amd64 loaded into Docker (from the cache) and serve/smoke.sh on it', () => {
    const [, load] = uses(b, 'docker/build-push-action');
    expect(load!.with).toMatchObject({ context: '.', file: 'serve/Dockerfile', platforms: 'linux/amd64', push: false, load: true, tags: 'steward-serve:local', provenance: false, sbom: false, 'cache-from': 'type=gha,scope=serve-image' });
    const smoke = named(b, /smoke/i);
    expect(smoke.run?.trim()).toBe('bash serve/smoke.sh steward-serve:local');
    expect(idx(b, smoke)).toBeGreaterThan(idx(b, load!));
    expect(b.steps.some((s) => s.uses?.startsWith('docker/login-action@'))).toBe(false);
  });
});

describe('serve-image.yml: publish (main and vX.Y.Z)', () => {
  const p = job('publish');
  it('only on a push to this repository', () => { expect(p.if).toBe("github.event_name == 'push' && github.repository == 'MainActorDev/steward'"); });

  it('tags: X.Y.Z and X.Y from vX.Y.Z, edge from main, sha-<full commit>; latest=false; a guard step rejects anything else', () => {
    const meta = uses(p, 'docker/metadata-action')[0]!;
    expect(meta.with!['flavor']).toBe('latest=false');
    expect(String(meta.with!['tags']).trim().split('\n').map((l) => l.trim())).toEqual([
      'type=match,pattern=^v(\\d+\\.\\d+\\.\\d+)$,group=1',
      'type=match,pattern=^v(\\d+\\.\\d+)\\.\\d+$,group=1',
      'type=edge,branch=main',
      'type=sha,format=long',
    ]);
    const full = /^v(\d+\.\d+\.\d+)$/;
    for (const t of ['v0.17.0', 'v1.2.3']) expect(full.test(t), t).toBe(true);
    for (const t of ['console-v0.9.0', 'v0.17.0-rc.1', 'v0.17', 'release-0.17.0']) expect(full.test(t), t).toBe(false);
    const guard = named(p, /never latest/);
    expect(guard.run).toContain('v=${GITHUB_REF_NAME#v}');
    expect(guard.run).toContain('grep -q \':latest$\'');
    expect(idx(p, guard)).toBeLessThan(idx(p, uses(p, 'docker/build-push-action')[0]!));
  });

  it('builds both platforms from serve/Dockerfile and pushes; one GitHub attestation of the pushed digest', () => {
    const build = uses(p, 'docker/build-push-action')[0]!;
    expect(build.id).toBe('build');
    expect(build.with).toMatchObject({ context: '.', file: 'serve/Dockerfile', platforms: '${{ env.PLATFORMS }}', push: true, provenance: false, sbom: false, tags: '${{ steps.meta.outputs.tags }}', labels: '${{ steps.meta.outputs.labels }}' });
    const att = uses(p, 'actions/attest-build-provenance')[0]!;
    expect(att.with).toEqual({ 'subject-name': '${{ env.IMAGE }}', 'subject-digest': '${{ steps.build.outputs.digest }}', 'push-to-registry': true, 'create-storage-record': false });
    expect(p.outputs).toEqual({ digest: '${{ steps.build.outputs.digest }}', tags: '${{ steps.meta.outputs.tags }}' });
    expect(String(uses(p, 'docker/metadata-action')[0]!.with!['labels'])).toContain('org.opencontainers.image.licenses=MIT');
  });

  it('a release waits for main\'s run of the same commit (both push sha-<commit>), before it builds', () => {
    const wait = named(p, /waits for main/);
    expect(wait.if).toBe("startsWith(github.ref, 'refs/tags/')");
    expect(wait.run).toContain('--workflow serve-image.yml --commit "$GITHUB_SHA" --event push');
    expect(idx(p, wait)).toBeLessThan(idx(p, uses(p, 'docker/build-push-action')[0]!));
  });

  describe('the release guard: the tag is vX.Y.Z and equals package.json and STEWARD_VERSION (its script, run here)', () => {
    const guard = named(p, /release tag/);
    const runGuard = (tag: string, pkgVersion: string, stewardVersion: string) => {
      const dir = mkdtempSync(join(tmpdir(), 'serve-guard-'));
      try {
        mkdirSync(join(dir, 'src'));
        writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@mainactordev/steward', version: pkgVersion }));
        writeFileSync(join(dir, 'src/version.ts'), `/** x */\nexport const STEWARD_VERSION = '${stewardVersion}';\n`);
        return spawnSync('bash', ['-e', '-o', 'pipefail', '-c', guard.run!], { cwd: dir, env: { ...process.env, TAG: tag }, encoding: 'utf8' });
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    it('runs on tags only, before the build', () => {
      expect(guard.if).toBe("startsWith(github.ref, 'refs/tags/')");
      expect(guard.env).toEqual({ TAG: '${{ github.ref_name }}' });
      expect(idx(p, guard)).toBeLessThan(idx(p, uses(p, 'docker/build-push-action')[0]!));
    });
    it('v0.17.0 with both at 0.17.0 → 0; a mismatch in either, a pre-release or a console tag → 1', () => {
      const ok = runGuard('v0.17.0', '0.17.0', '0.17.0');
      expect(ok.status, ok.stdout + ok.stderr).toBe(0);
      expect(ok.stdout).toContain('release 0.17.0');
      expect(runGuard('v0.17.0', '0.16.0', '0.17.0').status).toBe(1);
      expect(runGuard('v0.17.0', '0.17.0', '0.16.0').status).toBe(1);
      expect(runGuard('v0.17.0-rc.1', '0.17.0-rc.1', '0.17.0-rc.1').status).toBe(1);
      expect(runGuard('console-v0.9.0', '0.9.0', '0.9.0').status).toBe(1);
    });
    it('today\'s repo is at the version the next release tag must name', () => {
      const v = (JSON.parse(read('package.json')) as { version: string }).version;
      const r = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', guard.run!], { cwd: ROOT, env: { ...process.env, TAG: `v${v}` }, encoding: 'utf8' });
      expect(r.status, r.stdout + r.stderr).toBe(0);
    });
  });
});

describe('serve-image.yml: verify works on the pushed digest, never a tag', () => {
  const v = job('verify');
  it('needs publish and takes its digest and tags', () => {
    expect(v.needs).toBe('publish');
    expect(v.env).toEqual({ DIGEST: '${{ needs.publish.outputs.digest }}', TAGS: '${{ needs.publish.outputs.tags }}' });
  });

  it('index (exactly two platforms), every tag → this digest, gh attestation verify from this workflow and commit', () => {
    expect(named(v, /index holds/).run).toContain('docker buildx imagetools inspect --raw "$IMAGE@$DIGEST" | python3 console/deploy/image-check.py index -');
    expect(named(v, /Every pushed tag/).run).toContain('[ "$d" = "$DIGEST" ]');
    const att = named(v, /gh attestation verify/).run!;
    expect(att).toContain('--signer-workflow MainActorDev/steward/.github/workflows/serve-image.yml --source-digest "$GITHUB_SHA" --deny-self-hosted-runners');
    expect(att).toContain('--bundle-from-oci');
  });

  it('serve/smoke.sh on IMAGE@DIGEST with STEWARD_SMOKE_DIGEST (incl. docker stop → a clean drain), then each platform', () => {
    const pull = named(v, /Pull by digest/);
    expect(pull.run?.trim()).toBe('docker pull "$IMAGE@$DIGEST"');
    const smoke = named(v, /smoke test on the published digest/);
    expect(smoke.run?.trim()).toBe('bash serve/smoke.sh "$IMAGE@$DIGEST"');
    expect(smoke.env).toEqual({ STEWARD_SMOKE_DIGEST: '${{ needs.publish.outputs.digest }}' });
    const each = named(v, /Each platform/);
    // after the smoke test: a per-platform run replaces the local image for that digest
    expect(idx(v, each)).toBeGreaterThan(idx(v, smoke));
    expect(idx(v, smoke)).toBeGreaterThan(idx(v, pull));
    for (const s of ['linux/arm64 linux/amd64', '--entrypoint node', 'better-sqlite3', '/usr/local/share/steward-serve/build-platform', '"$arch node linux/x64 sqlite-ok"']) expect(each.run, s).toContain(s);
  });

  it('the per-platform probe is valid JavaScript that opens SQLite in memory (run here against the repo\'s better-sqlite3)', () => {
    const each = named(v, /Each platform/).run!;
    const js = /--entrypoint node "\$IMAGE@\$DIGEST" -e '([^']+)'/.exec(each)?.[1];
    expect(js).toBeDefined();
    const out = execFileSync(process.execPath, ['-e', js!.replace('/app/node_modules/better-sqlite3', join(ROOT, 'node_modules/better-sqlite3')).replace('/usr/local/share/steward-serve/build-platform', join(ROOT, 'package.json'))], { encoding: 'utf8' });
    expect(out).toMatch(/^(x64|arm64) \S+ .* sqlite-ok\n$/s);
    // and it says so when SQLite answers wrong (a module whose query returns 0)
    const dir = mkdtempSync(join(tmpdir(), 'serve-probe-'));
    try {
      writeFileSync(join(dir, 'bad.cjs'), 'module.exports = class { prepare() { return { get: () => ({ x: 0 }) }; } };\n');
      const bad = execFileSync(process.execPath, ['-e', js!.replace('/app/node_modules/better-sqlite3', join(dir, 'bad.cjs')).replace('/usr/local/share/steward-serve/build-platform', join(ROOT, 'package.json'))], { encoding: 'utf8' });
      expect(bad).toMatch(/ sqlite-bad\n$/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
