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
interface Job { 'cache-mode'?: string; environment?: string; strategy?: { 'fail-fast'?: boolean; matrix: { include: Record<string, string>[] } }; if?: string; needs?: string | string[]; 'runs-on': string; 'timeout-minutes'?: number; permissions?: Record<string, string>; outputs?: Record<string, string>; env?: Record<string, string>; steps: Step[] }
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

  it('least privilege: nothing at the top; only publish mints a token or writes attestations; the tag jobs write packages only', () => {
    expect(W.permissions).toEqual({});
    expect(job('build').permissions).toEqual({ contents: 'read' });
    expect(job('publish').permissions).toEqual({ contents: 'read', packages: 'write', 'id-token': 'write', attestations: 'write' });
    expect(job('verify').permissions).toEqual({ contents: 'read', packages: 'read', attestations: 'read' });
    expect(job('tag-main').permissions).toEqual({ contents: 'read', packages: 'write' });
    expect(job('release').permissions).toEqual({ contents: 'read', packages: 'write' });
    expect(Object.keys(W.jobs).sort()).toEqual(['build', 'publish', 'release', 'tag-main', 'verify']);
  });

  it('every job has a timeout (a hung smoke test can\'t hold a runner for GitHub\'s 360 minutes)', () => {
    for (const [n, j] of Object.entries(W.jobs)) {
      expect(typeof j['timeout-minutes'], n).toBe('number');
      expect(j['timeout-minutes']!, n).toBeLessThanOrEqual(120);
    }
    expect(job('build')['timeout-minutes']).toBe(60);
    expect(job('publish')['timeout-minutes']).toBe(60);
    expect(job('verify')['timeout-minutes']).toBe(30);
    expect(job('tag-main')['timeout-minutes']).toBe(10);
    expect(job('release')['timeout-minutes']).toBe(10);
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
    expect(all).toMatchObject({ context: '.', file: 'serve/Dockerfile', platforms: '${{ env.PLATFORMS }}', push: false, provenance: false, outputs: 'type=oci,dest=${{ runner.temp }}/serve-image.tar', 'cache-from': 'type=gha,scope=serve-image', 'cache-to': 'type=gha,mode=max,scope=serve-image' });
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

describe('serve-image.yml: publish (main and vX.Y.Z) pushes by digest only (S6 review M2)', () => {
  const p = job('publish');
  it('only on a push to this repository', () => { expect(p.if).toBe("github.event_name == 'push' && github.repository == 'MainActorDev/steward'"); });

  it('tags computed for later: X.Y.Z and X.Y from vX.Y.Z; edge and sha-<commit> from main only; latest=false; a guard step', () => {
    const meta = uses(p, 'docker/metadata-action')[0]!;
    expect(meta.with!['flavor']).toBe('latest=false');
    expect(String(meta.with!['tags']).trim().split('\n').map((l) => l.trim())).toEqual([
      'type=match,pattern=^v(\\d+\\.\\d+\\.\\d+)$,group=1',
      'type=match,pattern=^v(\\d+\\.\\d+)\\.\\d+$,group=1',
      'type=edge,branch=main',
      "type=sha,format=long,enable=${{ github.ref == 'refs/heads/main' }}",
    ]);
    const full = /^v(\d+\.\d+\.\d+)$/;
    for (const t of ['v0.17.0', 'v1.2.3']) expect(full.test(t), t).toBe(true);
    for (const t of ['console-v0.9.0', 'v0.17.0-rc.1', 'v0.17', 'release-0.17.0']) expect(full.test(t), t).toBe(false);
    const guard = named(p, /never latest/);
    expect(guard.run).toContain('want=("$IMAGE:edge" "$IMAGE:sha-$GITHUB_SHA")');
    expect(guard.run).toContain('want=("$IMAGE:$v" "$IMAGE:${v%.*}")');
    expect(guard.run).toContain('grep -q \':latest$\'');
    expect(idx(p, guard)).toBeLessThan(idx(p, uses(p, 'docker/build-push-action')[0]!));
  });

  it('builds both platforms and pushes by digest only: no tags, no push: true (docker/build-push-action\'s push-by-digest recipe)', () => {
    const build = uses(p, 'docker/build-push-action')[0]!;
    expect(build.id).toBe('build');
    expect(build.with).toMatchObject({ context: '.', file: 'serve/Dockerfile', platforms: '${{ env.PLATFORMS }}', provenance: false, labels: '${{ steps.meta.outputs.labels }}' });
    expect(build.with!['outputs']).toBe('type=image,name=${{ env.IMAGE }},push-by-digest=true,name-canonical=true,push=true');
    expect(build.with!['tags']).toBeUndefined();
    expect(build.with!['push']).toBeUndefined();
    // nothing else in publish pushes a tag
    for (const st of p.steps) expect(st.run ?? '', st.name).not.toMatch(/imagetools create|docker push|docker tag/);
    const att = uses(p, 'actions/attest-build-provenance')[0]!;
    expect(att.with).toEqual({ 'subject-name': '${{ env.IMAGE }}', 'subject-digest': '${{ steps.build.outputs.digest }}', 'push-to-registry': true, 'create-storage-record': false });
    expect(p.outputs).toEqual({ digest: '${{ steps.build.outputs.digest }}', tags: '${{ steps.meta.outputs.tags }}' });
    expect(String(uses(p, 'docker/metadata-action')[0]!.with!['labels'])).toContain('org.opencontainers.image.licenses=MIT');
  });

  it('no wait for main\'s run any more: only main sets sha-<commit>, so a tag run can\'t move it', () => {
    expect(p.steps.some((st) => /waits for main/.test(st.name ?? ''))).toBe(false);
    expect(p.permissions!['actions']).toBeUndefined();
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

describe('serve-image.yml: verify, on the untagged digest, on both platforms\' own runners (S6 review M2)', () => {
  const v = job('verify');
  it('needs publish; a matrix of amd64 on ubuntu-latest and arm64 on ubuntu-24.04-arm (native, no QEMU); fail-fast off', () => {
    expect(v.needs).toBe('publish');
    expect(v.env).toEqual({ DIGEST: '${{ needs.publish.outputs.digest }}' });
    expect(v['runs-on']).toBe('${{ matrix.runner }}');
    expect(v.strategy?.['fail-fast']).toBe(false);
    expect(v.strategy?.matrix.include).toEqual([
      { platform: 'linux/amd64', runner: 'ubuntu-latest', arch: 'x64' },
      { platform: 'linux/arm64', runner: 'ubuntu-24.04-arm', arch: 'arm64' },
    ]);
    expect(uses(v, 'docker/setup-qemu-action')).toHaveLength(0);
  });

  it('index (exactly two platforms), gh attestation verify from this workflow and commit; no tag is read', () => {
    expect(named(v, /index holds/).run).toContain('docker buildx imagetools inspect --raw "$IMAGE@$DIGEST" | python3 console/deploy/image-check.py index -');
    const att = named(v, /gh attestation verify/).run!;
    expect(att).toContain('--signer-workflow MainActorDev/steward/.github/workflows/serve-image.yml --source-digest "$GITHUB_SHA" --deny-self-hosted-runners');
    expect(att).toContain('--bundle-from-oci');
    for (const st of v.steps) expect(st.run ?? '', st.name).not.toMatch(/\$TAGS|imagetools create/);
  });

  it('pull by digest for this platform, serve/smoke.sh on it (the drain included), then the native probe', () => {
    const pull = named(v, /Pull by digest/);
    expect(pull.run?.trim()).toBe('docker pull --platform "${{ matrix.platform }}" "$IMAGE@$DIGEST"');
    const smoke = named(v, /smoke test on the published digest/);
    expect(smoke.run?.trim()).toBe('bash serve/smoke.sh "$IMAGE@$DIGEST"');
    expect(smoke.env).toEqual({ STEWARD_SMOKE_DIGEST: '${{ needs.publish.outputs.digest }}' });
    const each = named(v, /Starts as node/);
    expect(idx(v, smoke)).toBeGreaterThan(idx(v, pull));
    expect(idx(v, each)).toBeGreaterThan(idx(v, smoke));
    expect(each.env).toEqual({ ARCH: '${{ matrix.arch }}', PLATFORM: '${{ matrix.platform }}' });
    for (const x of ['--platform "$PLATFORM"', '--entrypoint node', 'better-sqlite3', '/usr/local/share/steward-serve/build-platform', '"$ARCH node linux/x64 sqlite-ok"']) expect(each.run, x).toContain(x);
  });

  it('the per-platform probe is valid JavaScript that opens SQLite in memory (run here against the repo\'s better-sqlite3)', () => {
    const each = named(v, /Starts as node/).run!;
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

describe('serve-image.yml: an SBOM per platform, inside the attested index (S6 review L2)', () => {
  const GEN = 'docker/buildkit-syft-scanner:1.13.0@sha256:a190379321cf51fba8c284a1834555b55e7bf58d577d574db23370461defc430';
  const builds = Object.values(W.jobs).flatMap((j) => uses(j, 'docker/build-push-action'));

  it('the PR layout build and the publish build attest an SPDX SBOM (BuildKit\'s Syft scanner pinned by digest); no BuildKit provenance', () => {
    expect(builds.length).toBe(3);
    const attesting = builds.filter((b) => b.with!['load'] !== true);
    expect(attesting.length).toBe(2);
    // the amd64 build loaded for the PR smoke test goes to the Docker image store, which keeps no attestations
    expect(builds.find((b) => b.with!['load'] === true)!.with!['sbom']).toBe(false);
    for (const b of attesting) {
      expect(b.with!['attests'], b.name).toBe(`type=sbom,generator=${GEN}`);
      expect(b.with!['sbom'], b.name).toBeUndefined();
      expect(b.with!['provenance'], b.name).toBe(false);
    }
  });

  it('the pull request layout check requires both platforms\' SBOMs to list better-sqlite3 and tini', () => {
    const check = named(job('build'), /OCI layout|linux\/amd64 and linux\/arm64;/);
    expect(check.run).toContain('--sbom-packages better-sqlite3,tini');
  });

  it('verify: the index carries one SBOM attestation per platform, and this platform\'s SBOM lists better-sqlite3 and tini', () => {
    const v = job('verify');
    expect(named(v, /index holds/).run).toContain('python3 console/deploy/image-check.py index - --sbom');
    const sb = named(v, /SBOM \(SPDX\) lists/);
    expect(sb.run).toContain(`docker buildx imagetools inspect "$IMAGE@$DIGEST" --format "{{ json (index .SBOM \\"$PLATFORM\\").SPDX }}"`);
    expect(sb.run).toContain('better-sqlite3');
    expect(sb.run).toContain('tini');
    expect(idx(v, sb)).toBeLessThan(idx(v, named(v, /Pull by digest/)));
  });

  it('the SBOM check\'s jq program passes an SPDX document with both packages and fails one without (run here)', () => {
    const sb = named(job('verify'), /SBOM \(SPDX\) lists/).run!;
    const prog = /jq -e '([^']+)'/.exec(sb)?.[1];
    expect(prog).toBeDefined();
    const jq = (doc: unknown) => spawnSync('jq', ['-e', prog!], { input: JSON.stringify(doc), encoding: 'utf8' }).status;
    expect(jq({ packages: [{ name: 'tini' }, { name: 'better-sqlite3' }, { name: 'zod' }] })).toBe(0);
    expect(jq({ packages: [{ name: 'better-sqlite3' }] })).not.toBe(0);
    expect(jq({ packages: [] })).not.toBe(0);
    expect(jq(null)).not.toBe(0);
  });
});

describe('serve-image.yml: tags only after both platforms passed (S6 review M2)', () => {
  const tm = job('tag-main');
  const rel = job('release');
  const tagStep = (j: Job) => named(j, /Point the tags at the verified digest/);

  it('tag-main (main) and release (vX.Y.Z) need publish and verify; release waits in the serve-image environment', () => {
    for (const j of [tm, rel]) {
      expect(j.needs).toEqual(['publish', 'verify']);
      expect(j.env).toEqual({ DIGEST: '${{ needs.publish.outputs.digest }}', TAGS: '${{ needs.publish.outputs.tags }}' });
    }
    expect(tm.if).toBe("github.ref == 'refs/heads/main'");
    expect(rel.if).toBe("startsWith(github.ref, 'refs/tags/')");
    expect(rel.environment).toBe('serve-image');
    expect(tm.environment).toBeUndefined();
  });

  it('the only steps in the workflow that set a tag are these two, the same script', () => {
    const setters = Object.entries(W.jobs).flatMap(([n, j]) => j.steps.filter((st) => /imagetools create/.test(st.run ?? '')).map(() => n));
    expect(setters.sort()).toEqual(['release', 'tag-main']);
    expect(tagStep(rel).run).toBe(tagStep(tm).run);
  });

  const runTag = (tags: string, inspectDigest: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'serve-tag-'));
    try {
      writeFileSync(join(dir, 'docker'), `#!/bin/bash\necho "$*" >> "${join(dir, 'calls')}"\ncase "$3" in inspect) echo '{"digest":"${inspectDigest}"}';; esac\n`, { mode: 0o755 });
      const summary = join(dir, 'summary');
      const r = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', tagStep(tm).run!], { env: { ...process.env, PATH: `${dir}:${process.env['PATH']}`, IMAGE: 'ghcr.io/mainactordev/steward-serve', DIGEST: `sha256:${'a'.repeat(64)}`, TAGS: tags, GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8' });
      let calls = '';
      try { calls = readFileSync(join(dir, 'calls'), 'utf8'); } catch { /* none */ }
      return { status: r.status, out: r.stdout + r.stderr, calls };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  it('the tag script (run here with a fake docker): one carbon copy with every tag, then each tag must resolve to the digest', () => {
    const d = `sha256:${'a'.repeat(64)}`;
    const ok = runTag('ghcr.io/mainactordev/steward-serve:0.17.0\nghcr.io/mainactordev/steward-serve:0.17', d);
    expect(ok.status, ok.out).toBe(0);
    expect(ok.calls.split('\n')[0]).toBe(`buildx imagetools create -t ghcr.io/mainactordev/steward-serve:0.17.0 -t ghcr.io/mainactordev/steward-serve:0.17 ghcr.io/mainactordev/steward-serve@${d}`);
    expect(runTag('ghcr.io/mainactordev/steward-serve:0.17.0', `sha256:${'b'.repeat(64)}`).status).toBe(1);
    expect(runTag('', d).status).toBe(1);
  });

  const npmCheck = () => named(rel, /npm has released/);
  const runNpm = (ref: string, npmScript: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'serve-npm-'));
    try {
      writeFileSync(join(dir, 'npm'), `#!/bin/bash\n${npmScript}\n`, { mode: 0o755 });
      return spawnSync('bash', ['-e', '-o', 'pipefail', '-c', npmCheck().run!], { env: { ...process.env, PATH: `${dir}:${process.env['PATH']}`, GITHUB_REF_NAME: ref }, encoding: 'utf8' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  it('release refuses to tag until npm has released the same version, failing closed (its script, run with a fake npm)', () => {
    expect(idx(rel, npmCheck())).toBeLessThan(idx(rel, tagStep(rel)));
    expect(runNpm('v0.17.0', 'echo 0.17.0').status).toBe(0);
    expect(runNpm('v0.17.0', 'true').status).toBe(1); // a version npm doesn't have: empty output
    expect(runNpm('v0.17.0', 'echo 0.16.0').status).toBe(1);
    expect(runNpm('v0.17.0', 'echo "npm error code E404" >&2; exit 1').status).toBe(1);
    expect(runNpm('v0.17.0', 'echo "npm error code ECONNREFUSED" >&2; exit 1').status).toBe(1);
  });
});
