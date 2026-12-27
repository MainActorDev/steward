/** The image workflow and its neighbours, pinned (phase-3 plan §12, D4, D5, P21; break round §12.4): every third-party
 *  action pinned by commit with its version in a comment; the publish triggers; least-privilege permissions per job;
 *  exactly linux/amd64 + linux/arm64; no `latest` tag; one provenance attestation for the pushed digest; verify and the
 *  Compose smoke test on that digest; pull requests build both platforms without pushing; the nightly A2 run;
 *  console/deploy/image-check.py on real-shaped inputs. No Docker: the workflow itself runs only on GitHub. */

import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WF = join(ROOT, '.github/workflows');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');

interface Step { id?: string; name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown>; env?: Record<string, string> }
interface Job { 'cache-mode'?: string; if?: string; needs?: string | string[]; permissions?: Record<string, string>; outputs?: Record<string, string>; env?: Record<string, string>; steps: Step[] }
interface Workflow { on: Record<string, any>; permissions?: Record<string, string>; env?: Record<string, string>; concurrency?: unknown; jobs: Record<string, Job> }
const wf = (f: string) => parse(read(`.github/workflows/${f}`)) as Workflow;
const usesOf = (j: Job, prefix: string) => j.steps.filter((s) => s.uses?.startsWith(`${prefix}@`));
const one = (j: Job, prefix: string) => { const s = usesOf(j, prefix); expect(s, prefix).toHaveLength(1); return s[0]!; };

const SHA_LINE = /^\s*-?\s*uses:\s*([\w.-]+\/[\w./-]+)@([0-9a-f]{40}) # v\d+(\.\d+)*\s*$/;

describe('action pins (every workflow)', () => {
  const files = readdirSync(WF).filter((f) => f.endsWith('.yml'));
  const usesLines = files.flatMap((f) => read(`.github/workflows/${f}`).split('\n').map((line, i) => ({ f, line, n: i + 1 })).filter((x) => /^\s*-?\s*uses:/.test(x.line)));

  it('every uses: outside actions/* and pnpm/* is a 40-hex commit with "# v<version>" (§12.4)', () => {
    expect(usesLines.length).toBeGreaterThan(10);
    for (const { f, line, n } of usesLines) {
      if (/uses:\s*(actions|pnpm)\//.test(line)) continue;
      expect(line, `${f}:${n}`).toMatch(SHA_LINE);
    }
  });

  it('console-image.yml and console-a2.yml pin every action, GitHub\'s own included; one commit per action across all workflows', () => {
    for (const f of ['console-image.yml', 'console-a2.yml']) {
      const lines = usesLines.filter((x) => x.f === f);
      expect(lines.length, f).toBeGreaterThan(3);
      for (const { line, n } of lines) expect(line, `${f}:${n}`).toMatch(SHA_LINE);
    }
    const byRepo = new Map<string, Set<string>>();
    for (const { line } of usesLines) {
      const m = SHA_LINE.exec(line);
      if (m) byRepo.set(m[1]!, (byRepo.get(m[1]!) ?? new Set()).add(m[2]!));
    }
    for (const [repo, shas] of byRepo) expect([...shas], repo).toHaveLength(1);
    // the six actions of §12.2-3 are among them
    for (const a of ['docker/setup-qemu-action', 'docker/setup-buildx-action', 'docker/login-action', 'docker/metadata-action', 'docker/build-push-action', 'actions/attest-build-provenance']) expect(byRepo.has(a), a).toBe(true);
  });

  it('the QEMU and BuildKit images the docker actions start are pinned by digest', () => {
    const env = wf('console-image.yml').env!;
    expect(env['BINFMT_IMAGE']).toMatch(/^docker\.io\/tonistiigi\/binfmt:qemu-v[\d.]+@sha256:[0-9a-f]{64}$/);
    expect(env['BUILDKIT_IMAGE']).toMatch(/^moby\/buildkit:v[\d.]+@sha256:[0-9a-f]{64}$/);
    const w = wf('console-image.yml');
    for (const [name, j] of Object.entries(w.jobs)) {
      for (const s of usesOf(j, 'docker/setup-qemu-action')) expect(s.with, name).toEqual({ image: '${{ env.BINFMT_IMAGE }}', platforms: 'arm64' });
      for (const s of usesOf(j, 'docker/setup-buildx-action')) expect(s.with, name).toEqual({ 'driver-opts': 'image=${{ env.BUILDKIT_IMAGE }}' });
    }
  });
});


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

describe('console-image.yml: no job that publishes restores a cache (S6 review M1)', () => {
  it('publish and verify: cache-mode none, no BuildKit cache, no-cache builds; the pull request build writes nothing', () => {
    cacheSafe(wf('console-image.yml'), ['publish', 'verify'], 'build');
  });
});

describe('console-image.yml', () => {
  const w = wf('console-image.yml');
  const { build, publish, verify } = w.jobs as Record<'build' | 'publish' | 'verify', Job>;

  it('triggers: main and console-v* tags publish; pull requests build; nothing else (no pull_request_target)', () => {
    expect(Object.keys(w.on).sort()).toEqual(['pull_request', 'push']);
    expect(w.on['push'].branches).toEqual(['main']);
    expect(w.on['push'].tags).toEqual(['console-v*']);
    for (const p of ['console/**', 'src/**', 'package.json', 'pnpm-lock.yaml', '.github/workflows/console-image.yml']) {
      expect(w.on['push'].paths, p).toContain(p);
      expect(w.on['pull_request'].paths, p).toContain(p);
    }
    expect(w.on['pull_request'].paths).toEqual(w.on['push'].paths);
    expect(Object.keys(w.jobs).sort()).toEqual(['build', 'publish', 'verify']);
    expect(build!.if).toBe("github.event_name == 'pull_request'");
    expect(publish!.if).toBe("github.event_name == 'push' && github.repository == 'MainActorDev/steward'");
    expect(verify!.needs).toBe('publish');
  });

  it('least privilege: nothing at the top; only publish writes (packages, OIDC token, attestations); verify reads', () => {
    expect(w.permissions).toEqual({});
    expect(build!.permissions).toEqual({ contents: 'read' });
    // actions: read lets a release's run see main's run of the same commit (the wait below)
    expect(publish!.permissions).toEqual({ contents: 'read', actions: 'read', packages: 'write', 'id-token': 'write', attestations: 'write' });
    expect(verify!.permissions).toEqual({ contents: 'read', packages: 'read', attestations: 'read' });
    for (const [name, j] of Object.entries(w.jobs)) {
      if (name !== 'publish') expect(Object.values(j.permissions ?? {}), name).not.toContain('write');
      for (const s of usesOf(j, 'actions/checkout')) expect(s.with?.['persist-credentials'], name).toBe(false);
    }
  });

  it('D5: every build is exactly linux/amd64 + linux/arm64, BuildKit provenance and SBOM off (one attestation, P21)', () => {
    expect(w.env!['PLATFORMS']).toBe('linux/amd64,linux/arm64');
    expect(w.env!['IMAGE']).toBe('ghcr.io/mainactordev/steward-console');
    for (const j of [build!, publish!]) {
      const b = one(j, 'docker/build-push-action');
      expect(b.with).toMatchObject({ context: '.', file: 'console/deploy/Dockerfile', platforms: '${{ env.PLATFORMS }}', provenance: false, sbom: false });
    }
  });

  it('pull requests push nothing and check the OCI layout (both platforms, web app built once on the runner)', () => {
    const b = one(build!, 'docker/build-push-action');
    expect(b.with!['push']).toBe(false);
    expect(b.with!['outputs']).toBe('type=oci,dest=${{ runner.temp }}/console-image.tar');
    expect(build!.steps.some((s) => s.uses?.startsWith('docker/login-action@'))).toBe(false);
    expect(build!.steps.map((s) => s.run ?? '').join('\n')).toContain('python3 console/deploy/image-check.py layout "$RUNNER_TEMP/console-image.tar" --build-platform linux/x64');
  });

  it('D4: tags are X.Y.Z and X.Y from console-vX.Y.Z, edge from main, sha-<full commit>; latest=false; a guard step rejects anything else', () => {
    const meta = one(publish!, 'docker/metadata-action');
    expect(meta.id).toBe('meta');
    expect(meta.with!['images']).toBe('${{ env.IMAGE }}');
    expect(meta.with!['flavor']).toBe('latest=false');
    expect(String(meta.with!['tags']).trim().split('\n').map((l) => l.trim())).toEqual([
      'type=match,pattern=^console-v(\\d+\\.\\d+\\.\\d+)$,group=1',
      'type=match,pattern=^console-v(\\d+\\.\\d+)\\.\\d+$,group=1',
      'type=edge,branch=main',
      'type=sha,format=long',
    ]);
    expect(JSON.stringify(publish)).not.toMatch(/value=latest|latest=(true|auto)/);
    const labels = String(meta.with!['labels']);
    expect(labels).toContain('org.opencontainers.image.licenses=MIT');
    const i = publish!.steps.indexOf(meta);
    const guard = publish!.steps[i + 1]!;
    expect(guard.env).toEqual({ TAGS: '${{ steps.meta.outputs.tags }}' });
    expect(guard.run).toContain("grep -q ':latest$'");
    expect(guard.run).toContain('want=("$IMAGE:sha-$GITHUB_SHA")');
    expect(guard.run).toContain('want+=("$IMAGE:edge")');
    expect(guard.run).toContain('want+=("$IMAGE:$v" "$IMAGE:${v%.*}")');
    const b = one(publish!, 'docker/build-push-action');
    expect(publish!.steps.indexOf(b)).toBeGreaterThan(i + 1);
    expect(b.with).toMatchObject({ push: true, tags: '${{ steps.meta.outputs.tags }}', labels: '${{ steps.meta.outputs.labels }}' });
  });

  it('a release tag must equal both Console packages\' version (checked before anything is built)', () => {
    const s = publish!.steps.find((x) => x.name?.startsWith('A release tag'))!;
    expect(s.if).toBe("startsWith(github.ref, 'refs/tags/')");
    expect(s.run).toContain('^console-v([0-9]+\\.[0-9]+\\.[0-9]+)$');
    expect(s.run).toContain('console/server/package.json console/web/package.json');
    expect(publish!.steps.indexOf(s)).toBeLessThan(publish!.steps.indexOf(one(publish!, 'docker/build-push-action')));
  });

  it('a release waits for main\'s run of the same commit to finish before it builds (both push sha-<commit>)', () => {
    const s = publish!.steps.find((x) => x.name?.startsWith('A release waits'))!;
    expect(s.if).toBe("startsWith(github.ref, 'refs/tags/')");
    expect(s.env).toEqual({ GH_TOKEN: '${{ github.token }}' });
    expect(s.run).toContain('gh run list -R "$GITHUB_REPOSITORY" --workflow console-image.yml --commit "$GITHUB_SHA" --event push');
    expect(s.run).toContain('select(.headBranch == "main" and .status != "completed")');
    expect(s.run).toMatch(/exit 1\s*$/);
    expect(publish!.steps.indexOf(s)).toBeLessThan(publish!.steps.indexOf(one(publish!, 'docker/build-push-action')));
  });

  it('GHCR login with the job token; one build-provenance attestation of the pushed digest, pushed to the registry', () => {
    expect(one(publish!, 'docker/login-action').with).toEqual({ registry: 'ghcr.io', username: '${{ github.actor }}', password: '${{ secrets.GITHUB_TOKEN }}' });
    const b = one(publish!, 'docker/build-push-action');
    expect(b.id).toBe('build');
    const a = one(publish!, 'actions/attest-build-provenance');
    expect(publish!.steps.indexOf(a)).toBeGreaterThan(publish!.steps.indexOf(b));
    expect(a.with).toEqual({ 'subject-name': '${{ env.IMAGE }}', 'subject-digest': '${{ steps.build.outputs.digest }}', 'push-to-registry': true, 'create-storage-record': false });
    expect(publish!.outputs).toEqual({ digest: '${{ steps.build.outputs.digest }}', tags: '${{ steps.meta.outputs.tags }}' });
    expect(JSON.stringify(w.jobs).match(/attest-build-provenance@/g)).toHaveLength(1);
  });

  it('verify works on the pushed digest, never a tag: platforms, tags → digest, gh attestation verify, the smoke test, each platform', () => {
    expect(verify!.env).toEqual({ DIGEST: '${{ needs.publish.outputs.digest }}', TAGS: '${{ needs.publish.outputs.tags }}' });
    const runs = verify!.steps.map((s) => s.run ?? '').join('\n');
    expect(runs).toContain('^sha256:[0-9a-f]{64}$');
    expect(runs).toContain('docker buildx imagetools inspect --raw "$IMAGE@$DIGEST" | python3 console/deploy/image-check.py index -');
    expect(runs).toMatch(/gh attestation verify "oci:\/\/\$IMAGE@\$DIGEST" -R MainActorDev\/steward \\\n\s+--signer-workflow MainActorDev\/steward\/\.github\/workflows\/console-image\.yml --source-digest "\$GITHUB_SHA"/);
    expect(runs).toContain('gh attestation verify "oci://$IMAGE@$DIGEST" -R MainActorDev/steward --bundle-from-oci');
    expect(runs).toContain('[ "$d" = "$DIGEST" ]');
    const smoke = verify!.steps.find((s) => s.run === 'bash console/deploy/smoke.sh')!;
    expect(smoke.env).toEqual({ STEWARD_CONSOLE_IMAGE: '${{ env.IMAGE }}@${{ needs.publish.outputs.digest }}', STEWARD_SMOKE_DIGEST: '${{ needs.publish.outputs.digest }}' });
    const pull = verify!.steps.find((s) => s.run?.startsWith('docker pull'))!;
    expect(pull.run).toBe('docker pull "$IMAGE@$DIGEST"');
    expect(verify!.steps.indexOf(pull)).toBeLessThan(verify!.steps.indexOf(smoke));
    const each = verify!.steps.at(-1)!;
    // the per-platform runs come after the smoke test: an arm64 pull before it would replace the image it runs
    expect(verify!.steps.indexOf(each)).toBeGreaterThan(verify!.steps.indexOf(smoke));
    for (const s of verify!.steps.slice(0, verify!.steps.indexOf(smoke))) expect(s.run ?? '', s.name).not.toContain('--platform');
    expect(each.run).toContain('for p in linux/arm64 linux/amd64; do');
    expect(each.run).toContain('"$IMAGE@$DIGEST"');
    expect(each.run).toContain('"$arch steward linux/x64"');
    expect(each.run).toContain('pg_dump (PostgreSQL) 17');
    // no step of verify runs or pulls a tag
    expect(runs).not.toMatch(/\$IMAGE:/);
  });

  it('a publish is never cancelled half-way; a superseded pull request build is', () => {
    expect(w.concurrency).toEqual({ group: 'console-image-${{ github.ref }}', 'cancel-in-progress': "${{ github.event_name == 'pull_request' }}" });
  });
});

describe('the pull request smoke test and the nightly A2', () => {
  it('check.yml console job: builds steward-console:local and smoke-tests it through STEWARD_CONSOLE_IMAGE', () => {
    const c = wf('check.yml').jobs['console']!;
    expect(c.steps.find((s) => s.name === 'Build the Console image')!.run).toBe('docker build -f console/deploy/Dockerfile -t steward-console:local .');
    expect(c.steps.find((s) => s.name === 'Compose smoke test')).toMatchObject({ run: 'bash console/deploy/smoke.sh', env: { STEWARD_CONSOLE_IMAGE: 'steward-console:local' } });
  });

  it('S4 (steward serve plan §12d, §17): check.yml runs the 0.9.0 → 0.8.1 rollback after compat-060, on this build\'s image', () => {
    const steps = wf('check.yml').jobs['console']!.steps;
    const names = steps.map((s) => s.name);
    const c = steps.find((s) => s.name === 'Console 0.8.1 rollback (refusal, down-migration)')!;
    expect(c).toMatchObject({ run: 'bash console/deploy/compat-081.sh', env: { STEWARD_TEST_PG: '${{ steps.postgres.outputs.connection-uri }}', STEWARD_CONSOLE_IMAGE: 'steward-console:local' } });
    expect(names.indexOf(c.name)).toBe(names.indexOf('Console 0.6.0 rollback (refusal, down-migration)') + 1);
    const s = read('console/deploy/compat-081.sh');
    expect(s).toContain('OLD_IMAGE=${STEWARD_CONSOLE_OLD_IMAGE:-ghcr.io/mainactordev/steward-console:0.8.1}');
    expect(s).toContain('steward-console migrate --down-to 0010 --dump-to');
    // 0.8.1 stops at 0010; this build reaches 0011 or later; the audit row names the reverted migrations and the
    // serve keys whose limits it dropped; usage.serve_key_id and serve_key_alerts are gone, the rows stay
    for (const want of ['= 10 ] || fail "0.8.1 did not stop at 0010"', '[ "$LATEST_ID" -ge 11 ]', 'DB_NEWER_THAN_CODE', "detail->'droppedKeyLimits'",
      "column_name = 'serve_key_id'", "to_regclass('serve_key_alerts')", 'serves_earlier_data "$RUN2"']) expect(s, want).toContain(want);
  });

  it('smoke.sh needs the image under test and, given STEWARD_SMOKE_DIGEST, proves the console runs that digest', () => {
    const s = read('console/deploy/smoke.sh');
    expect(s).toContain(': "${STEWARD_CONSOLE_IMAGE:?');
    expect(s).toContain(`ran=$(docker inspect -f '{{.Config.Image}}' "$cid")`);
    expect(s).toContain('[ "$ran" = "$STEWARD_CONSOLE_IMAGE" ]');
    expect(s).toContain('*@"$STEWARD_SMOKE_DIGEST") ;;');
    expect(s).toContain('grep -qxF "$repo@$STEWARD_SMOKE_DIGEST"');
    expect(s).toContain('docker compose up -d --no-build');
  });

  it('console-a2.yml: nightly 03:17 UTC and on demand, read-only, the small seed with limits × 2, results uploaded', () => {
    const a = wf('console-a2.yml');
    expect(a.on).toEqual({ schedule: [{ cron: '17 3 * * *' }], workflow_dispatch: null });
    expect(a.permissions).toEqual({});
    const j = a.jobs['a2']!;
    expect(j.permissions).toEqual({ contents: 'read' });
    const run = j.steps.find((s) => s.run?.includes('bench:a2'))!;
    expect(run.run).toMatch(/--seed small --slack 2(?![\d.])/);
    expect(run.env).toEqual({ STEWARD_BENCH_PG: '${{ steps.postgres.outputs.connection-uri }}' });
    expect(one(j, 'actions/upload-artifact').if).toBe('always()');
  });

  it('release: both Console packages carry the version compose.yml pins', () => {
    const v = (f: string) => (JSON.parse(read(f)) as { version: string }).version;
    expect(v('console/server/package.json')).toBe('0.9.0');
    expect(v('console/web/package.json')).toBe(v('console/server/package.json'));
    expect(read('console/deploy/compose.yml')).toContain(`image: \${STEWARD_CONSOLE_IMAGE:-ghcr.io/mainactordev/steward-console:${v('console/server/package.json')}}`);
  });
});

describe('console/deploy/image-check.py', () => {
  const run = (args: string[], stdin?: string) => new Promise<{ code: number; out: string; err: string }>((resolve) => {
    const p = execFile('python3', [join(ROOT, 'console/deploy/image-check.py'), ...args], (e, out, err) => resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out, err }));
    if (stdin !== undefined) p.stdin!.end(stdin);
  });
  const entry = (platform: string) => { const [os, architecture, variant] = platform.split('/'); return { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: `sha256:${'a'.repeat(64)}`, size: 1, platform: { os, architecture, ...(variant ? { variant } : {}) } }; };
  const index = (...ps: string[]) => JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.index.v1+json', manifests: ps.map(entry) });

  it('index: amd64 + arm64 (arm64/v8 too) passes; a missing arm64, an unknown/unknown or an extra platform fails', async () => {
    expect((await run(['index', '-'], index('linux/amd64', 'linux/arm64'))).code).toBe(0);
    expect((await run(['index', '-'], index('linux/amd64', 'linux/arm64/v8'))).code).toBe(0);
    const miss = await run(['index', '-'], index('linux/amd64'));
    expect(miss.code).toBe(1);
    expect(miss.err).toContain('missing platforms: linux/arm64');
    const unk = await run(['index', '-'], index('linux/amd64', 'linux/arm64', 'unknown/unknown'));
    expect(unk.code).toBe(1);
    expect(unk.err).toContain('unexpected platforms: unknown/unknown');
    expect((await run(['index', '-'], index('linux/amd64', 'linux/arm64', 'linux/arm/v7'))).code).toBe(1);
    expect((await run(['index', '-'], JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.manifest.v1+json', layers: [] }))).code).toBe(1);
  });

  it('layout: both images carry the runner\'s build platform → 0; an arm64 web build (no --platform=$BUILDPLATFORM) or a missing marker → 1', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-oci-'));
    const layout = async (spec: { platform: string; marker: string | null }[]) => {
      const f = join(dir, `${Math.random().toString(36).slice(2)}.tar`);
      await new Promise<void>((res, rej) => execFile('python3', [join(ROOT, 'console/server/test/fixtures/oci-layout.py'), f, JSON.stringify(spec)], (e) => (e ? rej(e) : res())));
      return run(['layout', f, '--build-platform', 'linux/x64']);
    };
    try {
      const ok = await layout([{ platform: 'linux/amd64', marker: 'linux/x64' }, { platform: 'linux/arm64', marker: 'linux/x64' }]);
      expect(ok.code, ok.err).toBe(0);
      expect(ok.out).toContain('linux/arm64: /app/console/web/build-platform = linux/x64');
      const emulated = await layout([{ platform: 'linux/amd64', marker: 'linux/x64' }, { platform: 'linux/arm64', marker: 'linux/arm64' }]);
      expect(emulated.code).toBe(1);
      expect(emulated.err).toContain('linux/arm64: the web app was built on linux/arm64');
      expect((await layout([{ platform: 'linux/amd64', marker: 'linux/x64' }, { platform: 'linux/arm64', marker: null }])).code).toBe(1);
      expect((await layout([{ platform: 'linux/amd64', marker: 'linux/x64' }])).code).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('index --sbom (serve-image.yml, S6 review L2): one SBOM attestation manifest per platform, each referencing it', async () => {
    const plat = (platform: string, d: string) => { const [os, architecture] = platform.split('/'); return { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: `sha256:${d.repeat(64)}`, size: 1, platform: { os, architecture } }; };
    const att = (ref: string, d: string) => ({ mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: `sha256:${d.repeat(64)}`, size: 1, platform: { os: 'unknown', architecture: 'unknown' }, annotations: { 'vnd.docker.reference.digest': `sha256:${ref.repeat(64)}`, 'vnd.docker.reference.type': 'attestation-manifest' } });
    const idx = (...m: unknown[]) => JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.index.v1+json', manifests: m });
    const full = idx(plat('linux/amd64', 'a'), plat('linux/arm64', 'b'), att('a', 'c'), att('b', 'd'));
    const ok = await run(['index', '-', '--sbom'], full);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain('linux/arm64: SBOM attestation');
    // without --sbom the Console's rule stands: no unknown/unknown
    expect((await run(['index', '-'], full)).code).toBe(1);
    const missing = await run(['index', '-', '--sbom'], idx(plat('linux/amd64', 'a'), plat('linux/arm64', 'b'), att('a', 'c')));
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('linux/arm64: no SBOM attestation');
    expect((await run(['index', '-', '--sbom'], idx(plat('linux/amd64', 'a'), plat('linux/arm64', 'b'), att('a', 'c'), att('e', 'd')))).code).toBe(1);
    expect((await run(['index', '-', '--sbom'], idx(plat('linux/amd64', 'a'), plat('linux/arm64', 'b')))).code).toBe(1);
  });

  it('layout --sbom-packages (S6 review L2): every platform\'s SPDX SBOM lists the packages; a missing one or SBOM → 1', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-oci-'));
    const SERVE = 'usr/local/share/steward-serve/build-platform';
    const layout = async (spec: { platform: string; marker: string | null; path?: string; sbom?: string[] }[]) => {
      const f = join(dir, `${Math.random().toString(36).slice(2)}.tar`);
      await new Promise<void>((res, rej) => execFile('python3', [join(ROOT, 'console/server/test/fixtures/oci-layout.py'), f, JSON.stringify(spec)], (e) => (e ? rej(e) : res())));
      return run(['layout', f, '--build-platform', 'linux/x64', '--marker', SERVE, '--what', 'dist/ (tsc)', '--sbom-packages', 'better-sqlite3,tini']);
    };
    const both = ['better-sqlite3', 'tini', 'fastify'];
    try {
      const ok = await layout([{ platform: 'linux/amd64', marker: 'linux/x64', path: SERVE, sbom: both }, { platform: 'linux/arm64', marker: 'linux/x64', path: SERVE, sbom: both }]);
      expect(ok.code, ok.err).toBe(0);
      expect(ok.out).toContain('linux/arm64: SBOM lists better-sqlite3, tini');
      const noTini = await layout([{ platform: 'linux/amd64', marker: 'linux/x64', path: SERVE, sbom: both }, { platform: 'linux/arm64', marker: 'linux/x64', path: SERVE, sbom: ['better-sqlite3'] }]);
      expect(noTini.code).toBe(1);
      expect(noTini.err).toContain('linux/arm64: the SBOM does not list tini');
      expect((await layout([{ platform: 'linux/amd64', marker: 'linux/x64', path: SERVE, sbom: both }, { platform: 'linux/arm64', marker: 'linux/x64', path: SERVE }])).code).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('layout --marker/--what (serve-image.yml, serve plan S6): the serve image\'s dist/ marker; the Console\'s path doesn\'t count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'steward-oci-'));
    const SERVE = 'usr/local/share/steward-serve/build-platform';
    const layout = async (spec: { platform: string; marker: string | null; path?: string }[]) => {
      const f = join(dir, `${Math.random().toString(36).slice(2)}.tar`);
      await new Promise<void>((res, rej) => execFile('python3', [join(ROOT, 'console/server/test/fixtures/oci-layout.py'), f, JSON.stringify(spec)], (e) => (e ? rej(e) : res())));
      return run(['layout', f, '--build-platform', 'linux/x64', '--marker', SERVE, '--what', 'dist/ (tsc)']);
    };
    try {
      const ok = await layout([{ platform: 'linux/amd64', marker: 'linux/x64', path: SERVE }, { platform: 'linux/arm64', marker: 'linux/x64', path: SERVE }]);
      expect(ok.code, ok.err).toBe(0);
      expect(ok.out).toContain(`linux/arm64: /${SERVE} = linux/x64`);
      const emulated = await layout([{ platform: 'linux/amd64', marker: 'linux/x64', path: SERVE }, { platform: 'linux/arm64', marker: 'linux/arm64', path: SERVE }]);
      expect(emulated.code).toBe(1);
      expect(emulated.err).toContain('linux/arm64: dist/ (tsc) was built on linux/arm64');
      // the Console's marker in the serve image is not the serve marker
      expect((await layout([{ platform: 'linux/amd64', marker: 'linux/x64' }, { platform: 'linux/arm64', marker: 'linux/x64' }])).code).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
