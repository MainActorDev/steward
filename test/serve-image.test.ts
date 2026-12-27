/** The `steward serve` image (serve plan §12f, S6): `serve/Dockerfile` read statically (Docker can't build here; the
 *  serve-image workflow builds both platforms and smoke-tests the image on every pull request). Pins: the base by
 *  digest, the published tarball's own `dist/` (not tsx) on locked production dependencies, tini as PID 1 running the
 *  bin itself (never npm, npx or a shell: PR #83's finding), a non-root user, the config and data paths the docs name. */

import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { loadConfigEntry } from '../src/serve/config-entry.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8');

interface Instr { op: string; args: string; line: number }
/** Dockerfile instructions (comments dropped, `\` continuations joined), split into stages at each FROM */
function stages(text: string): Instr[][] {
  const out: Instr[][] = [];
  let buf = '';
  let start = 0;
  text.split('\n').forEach((raw, i) => {
    const line = raw.trimEnd();
    if (buf === '' && (line.trim() === '' || line.trim().startsWith('#'))) return;
    if (buf === '') start = i + 1;
    if (line.trim().startsWith('#')) return;
    if (line.endsWith('\\')) { buf += `${line.slice(0, -1)} `; return; }
    buf += line;
    const m = /^\s*([A-Za-z]+)\s+([\s\S]*)$/.exec(buf);
    buf = '';
    if (!m) return;
    const ins = { op: m[1]!.toUpperCase(), args: m[2]!.trim(), line: start };
    if (ins.op === 'FROM') out.push([ins]); else if (out.length > 0) out[out.length - 1]!.push(ins); else out.push([ins]);
  });
  return out;
}
const DOCKERFILE = read('serve/Dockerfile');
const all = stages(DOCKERFILE);
const fromStages = all.filter((s) => s[0]!.op === 'FROM');
const stage = (name: string): Instr[] => {
  const s = fromStages.find((st) => new RegExp(`\\sAS\\s+${name}$`, 'i').test(st[0]!.args));
  expect(s, `stage ${name}`).toBeDefined();
  return s!;
};
const runtime = fromStages[fromStages.length - 1]!;
const ops = (s: Instr[], op: string): Instr[] => s.filter((i) => i.op === op);
const execForm = (i: Instr | undefined): string[] => { expect(i).toBeDefined(); return JSON.parse(i!.args) as string[]; };
const pkg = JSON.parse(read('package.json')) as { packageManager: string; publishConfig: { bin: Record<string, string> } };

describe('serve/Dockerfile: bases', () => {
  it('three stages (pack, deps, runtime), every FROM the same literal node:<version>-bookworm-slim tag pinned by index digest', () => {
    expect(fromStages.map((s) => /\sAS\s+(\S+)$/i.exec(s[0]!.args)?.[1] ?? '(runtime)')).toEqual(['pack', 'deps', '(runtime)']);
    for (const s of fromStages) {
      // literal, so Dependabot's docker parser reads and bumps tag and digest together
      expect(s[0]!.args, `line ${s[0]!.line}`).toMatch(/^(--platform=\$BUILDPLATFORM\s+)?node:\d+\.\d+\.\d+-bookworm-slim@sha256:[0-9a-f]{64}(\s+AS\s+\w+)?$/);
    }
    expect(new Set(fromStages.map((s) => /node:\S+/.exec(s[0]!.args)![0])).size).toBe(1);
  });

  it('the same Node as the Console image (24.24.0), and the runtime is the slim variant', () => {
    const consoleNode = /^ARG NODE_VERSION=(\S+)$/m.exec(read('console/deploy/Dockerfile'))?.[1];
    expect(consoleNode).toBe('24.24.0');
    for (const s of fromStages) expect(/node:(\d+\.\d+\.\d+)-/.exec(s[0]!.args)?.[1]).toBe(consoleNode);
    expect(runtime[0]!.args).toMatch(/^node:[\d.]+-bookworm-slim@sha256:/);
  });
});

describe('serve/Dockerfile: what runs is the published package, on locked dependencies', () => {
  it('pack: on the build platform (tsc once, not under QEMU), frozen install with no scripts, pnpm pack → the tarball unpacked', () => {
    const s = stage('pack');
    expect(s[0]!.args).toMatch(/^--platform=\$BUILDPLATFORM /);
    const runs = ops(s, 'RUN').map((i) => i.args).join('\n');
    expect(runs).toContain(`npm install -g ${pkg.packageManager.replace('pnpm@', 'pnpm@')}`);
    expect(runs).toMatch(/pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev\/steward"/);
    expect(runs).toMatch(/pnpm pack --pack-destination \/out/);
    expect(runs).toMatch(/tar -xzf \/out\/\S+\.tgz -C \/pkg --strip-components=1/);
    expect(runs).toMatch(/process\.platform.*process\.arch.*> \/out\/build-platform/);
  });

  it('deps: the target platform, production dependencies from the lockfile, no install script run', () => {
    const s = stage('deps');
    expect(s[0]!.args).not.toMatch(/--platform/);
    const runs = ops(s, 'RUN').map((i) => i.args).join('\n');
    expect(runs).toMatch(/pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@mainactordev\/steward"/);
  });

  it('…which works because better-sqlite3 has no install script and ships the glibc binaries for both platforms', () => {
    // a future better-sqlite3 that builds or downloads its binary at install time would leave the image without one
    const dir = join(ROOT, 'node_modules', 'better-sqlite3');
    const bs = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { scripts?: Record<string, string>; gypfile?: boolean };
    for (const k of ['preinstall', 'install', 'postinstall']) expect(bs.scripts?.[k], k).toBeUndefined();
    expect(bs.gypfile).not.toBe(true);
    for (const p of ['linux-x64', 'linux-arm64']) expect(existsSync(join(dir, 'prebuilds', `${p}.node`)), p).toBe(true);
  });

  it('runtime: /app is the unpacked tarball (exports → dist) plus those node_modules; no tsx, no pnpm, no build tools', () => {
    const copies = ops(runtime, 'COPY').map((i) => i.args);
    expect(copies).toContain('--from=pack --chown=root:root /pkg/ /app/');
    expect(copies).toContain('--from=deps --chown=root:root /src/node_modules /app/node_modules');
    expect(copies).toContain('--from=pack --chown=root:root /out/build-platform /usr/local/share/steward-serve/build-platform');
    expect(copies.every((c) => c.startsWith('--from='))).toBe(true); // nothing from the context: only what was packed
    for (const i of all.flat()) expect(i.args, `line ${i.line}`).not.toMatch(/\btsx\b/);
    const runs = ops(runtime, 'RUN').map((i) => i.args).join('\n');
    expect(runs).not.toMatch(/pnpm|npm install|build-essential|python3/);
  });
});

describe('serve/Dockerfile: the process tree, the user, the paths', () => {
  it('ENTRYPOINT: tini (Debian package) as PID 1, then node on the bin the tarball names; exec form, no npm/npx/shell', () => {
    const ep = execForm(ops(runtime, 'ENTRYPOINT')[0]);
    expect(ep).toEqual(['/usr/bin/tini', '--', 'node', '/app/dist/bin/steward.js']);
    expect(`/app/${pkg.publishConfig.bin['steward']!.replace('./', '')}`).toBe(ep[3]);
    // no -g: tini signals serve only; serve drains, then closes its MCP stdio children itself
    expect(ep).not.toContain('-g');
    const runs = ops(runtime, 'RUN').map((i) => i.args).join('\n');
    expect(runs).toMatch(/apt-get install -y --no-install-recommends tini\b/);
    expect(runs).toMatch(/rm -rf \/var\/lib\/apt\/lists\/\*/);
  });

  it('CMD: serve the JSON config at /etc/steward/steward-serve.json; exec form; nothing in ENTRYPOINT/CMD runs a shell or a package manager', () => {
    expect(execForm(ops(runtime, 'CMD')[0])).toEqual(['serve', '--config', '/etc/steward/steward-serve.json']);
    for (const op of ['ENTRYPOINT', 'CMD']) {
      expect(ops(runtime, op), op).toHaveLength(1);
      const words = execForm(ops(runtime, op)[0]);
      for (const bad of ['npm', 'npx', 'pnpm', 'sh', 'bash', '-c', 'tsx']) expect(words, `${op} ${bad}`).not.toContain(bad);
    }
  });

  it('user node (uid 1000, the base image\'s non-root user); /data owned by it and the working directory; /etc/steward exists', () => {
    const users = ops(runtime, 'USER');
    expect(users.map((u) => u.args)).toEqual(['node']);
    // USER comes after every RUN (the RUNs need root for apt and the directories)
    const idx = runtime.indexOf(users[0]!);
    expect(runtime.slice(idx).some((i) => i.op === 'RUN')).toBe(false);
    const runs = ops(runtime, 'RUN').map((i) => i.args).join('\n');
    expect(runs).toMatch(/install -d -o node -g node -m 0700 \/data/);
    expect(runs).toMatch(/install -d -m 0755 \/etc\/steward \/app\/agents/);
    expect(ops(runtime, 'WORKDIR').at(-1)!.args).toBe('/data');
  });

  it('binds 0.0.0.0:8787 (auth required off loopback: no key baked in), no storage override, a /healthz health check, SIGTERM', () => {
    const env = ops(runtime, 'ENV').map((i) => i.args).join(' ');
    expect(env).toMatch(/STEWARD_SERVE_HOST=0\.0\.0\.0/);
    expect(env).toMatch(/STEWARD_SERVE_PORT=8787/);
    expect(env).toMatch(/NODE_ENV=production/);
    // STEWARD_SERVE_STORAGE would override the config's `storage`; a baked key would be one key for every container
    for (const v of ['STEWARD_SERVE_STORAGE', 'STEWARD_SERVE_KEY', 'STEWARD_SERVE_CONFIG', 'STEWARD_CONSOLE_KEY']) expect(env, v).not.toContain(v);
    expect(ops(runtime, 'EXPOSE').map((i) => i.args)).toEqual(['8787']);
    expect(ops(runtime, 'STOPSIGNAL').map((i) => i.args)).toEqual(['SIGTERM']);
    const hc = ops(runtime, 'HEALTHCHECK')[0]!.args;
    expect(hc).toMatch(/CMD \["node", "-e", ".*\/healthz.*"\]/);
  });
});

describe('serve/Dockerfile.dockerignore and Dependabot', () => {
  it('the context holds only what pnpm pack and the lockfile install read', () => {
    const lines = read('serve/Dockerfile.dockerignore').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
    expect(lines[0]).toBe('*');
    expect(lines.slice(1).sort()).toEqual([
      '!LICENSE', '!README.md', '!bin/steward-eval.ts', '!bin/steward-prices.ts', '!bin/steward.ts',
      '!console/server/package.json', '!console/web/package.json', '!demo/ui/package.json', '!grammars', '!package.json',
      '!pnpm-lock.yaml', '!pnpm-workspace.yaml', '!src', '!tsconfig.build.json', '!tsconfig.json',
    ].sort());
    // every file the tarball ships is in the context
    const files = (JSON.parse(read('package.json')) as { files: string[] }).files;
    for (const f of files.filter((x) => x !== 'dist/')) expect(lines, f).toContain(`!${f.replace(/\/$/, '')}`);
  });

  it('Dependabot watches /serve for the node base (tag and digest), majors ignored like the Console\'s', () => {
    const cfg = parse(read('.github/dependabot.yml')) as { updates: { 'package-ecosystem': string; directory: string; ignore?: { 'dependency-name': string; 'update-types'?: string[] }[] }[] };
    const u = cfg.updates.find((x) => x['package-ecosystem'] === 'docker' && x.directory === '/serve');
    expect(u).toBeDefined();
    expect(u!.ignore?.find((i) => i['dependency-name'] === 'node')?.['update-types']).toContain('version-update:semver-major');
  });
});

describe('serve/smoke.sh and its fixtures (run by serve-image.yml on every pull request and on the published digest)', () => {
  const smoke = read('serve/smoke.sh');

  it('expects exactly the Dockerfile\'s process tree: PID 1 = ENTRYPOINT + CMD as uid 1000 (node), one child = node on the bin', () => {
    const ep = execForm(ops(runtime, 'ENTRYPOINT')[0]);
    const cmd = execForm(ops(runtime, 'CMD')[0]);
    expect(smoke).toContain(`grep -qxF 'pid1 1000 ${[...ep, ...cmd].join(' ')}'`);
    expect(smoke).toContain(`grep -qxF 'child 1000 ${[...ep.slice(2), ...cmd].join(' ')}'`);
  });

  it('mounts the config, the data volume and the entry file at the paths the image and docs/serve.md name; stops with docker stop -t 45 (under a 90 s deadline)', () => {
    expect(smoke).toContain('-v "$CONFIG:/etc/steward/steward-serve.json:ro"');
    expect(smoke).toContain('-v "$v:/data"');
    expect(smoke).toContain('-v "$ENTRY:/app/agents/smoke.ts:ro"');
    expect(smoke).toContain('dk 90 stop -t 45 "$c"');
    for (const leg of ['1. no key', '2. the JSON config', '3. an entry file', '4. STEWARD_SERVE_DRAIN_MS=1000']) expect(smoke).toContain(leg);
  });

  it('the smoke config is a valid JSON config entry (a mock model, storage on the volume)', () => {
    const c = loadConfigEntry(join(ROOT, 'serve/smoke/steward-serve.json'), {}, ROOT);
    expect(Object.keys(c.def.agents)).toEqual(['echo']);
    expect(c.def.storage).toBe('sqlite:/data/serve.db');
  });
});

describe('the docs match the image (docs/serve.md "The image", README)', () => {
  const doc = read('docs/serve.md');
  const at = doc.indexOf('\n## The image\n');
  const section = at < 0 ? '' : doc.slice(at, doc.indexOf('\n## ', at + 5));

  it('docs/serve.md has "The image": the name, tags, attestation, the paths, the port, the user, and no latest', () => {
    expect(at, 'section').toBeGreaterThan(0);
    for (const s of ['ghcr.io/mainactordev/steward-serve', '/etc/steward/steward-serve.json', '/data', '8787', '/app/agents/', 'uid 1000', 'tini',
      'gh attestation verify oci://ghcr.io/mainactordev/steward-serve', 'edge', 'sha-', 'STEWARD_SERVE_KEY', 'sqlite:/data/serve.db',
      'SPDX SBOM per platform', '(index .SBOM "linux/amd64").SPDX']) expect(section, s).toContain(s);
    expect(section).not.toMatch(/steward-serve:latest/);
  });

  it('every stop grace it names is the drain default (30 s) plus at least 15 s, and docker\'s 10 s default is called out', () => {
    const drainS = Number(/STEWARD_SERVE_DRAIN_MS` \| `(\d+)`/.exec(doc)?.[1]) / 1000;
    expect(drainS).toBe(30);
    for (const re of [/--stop-timeout (\d+)/g, /docker stop -t (\d+)/g, /stop_grace_period: (\d+)s/g, /terminationGracePeriodSeconds: (\d+)/g]) {
      const found = [...section.matchAll(re)].map((m) => Number(m[1]));
      expect(found.length, String(re)).toBeGreaterThan(0);
      for (const n of found) expect(n, String(re)).toBeGreaterThanOrEqual(drainS + 15);
    }
    expect(section).toMatch(/10 s/);
  });

  it('the docker run and Compose examples mount the config read-only and the volume at /data, as the smoke test does', () => {
    expect(section).toContain(':/etc/steward/steward-serve.json:ro');
    expect(section).toMatch(/steward-serve-data:\/data/);
    expect(section).toMatch(/-v \S+:\/app\/agents\/\S+:ro/);
    expect(section).toContain('serve /app/agents/');
  });

  it('the section\'s JSON config is a valid config entry with its storage on the volume', () => {
    const json = /```json\n([\s\S]*?)\n```/.exec(section)?.[1];
    expect(json).toBeDefined();
    const dir = mkdtempSync(join(tmpdir(), 'serve-doc-'));
    try {
      writeFileSync(join(dir, 'steward-serve.json'), json!);
      const c = loadConfigEntry(join(dir, 'steward-serve.json'), { PROVIDER_KEY: 'x' }, dir);
      expect(Object.keys(c.def.agents)).toEqual(['support']);
      expect(c.def.storage).toBe('sqlite:/data/serve.db');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the README links the image section and its docs table names the image', () => {
    const readme = read('README.md');
    expect(readme).toContain('(docs/serve.md#the-image)');
    expect(readme).toMatch(/\| \[`docs\/serve\.md`\]\(docs\/serve\.md\) \| .*the image/);
  });
});

describe('serve/smoke.sh fails fast instead of hanging (S6 review L1)', () => {
  const smoke = read('serve/smoke.sh');
  const code = smoke.split('\n').filter((l) => !l.trimStart().startsWith('#'));

  it('every docker and node call goes through a timeout (dk <seconds> …, timeout … node)', () => {
    expect(smoke).toMatch(/^dk\(\) \{ local t=\$1; shift; timeout "\$t" docker "\$@"; \}$/m);
    for (const [i, l] of code.entries()) {
      // a docker command outside dk(): the word docker followed by a subcommand, not inside quotes of a message
      const bare = l.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
      if (/(^|[;&|({]\s*|\$\()\s*docker\s/.test(bare) && !/^dk\(\)/.test(l.trim())) throw new Error(`line ${i + 1}: docker without dk: ${l}`);
      if (/(^|[;&|({]\s*|\$\()\s*node\s/.test(bare)) throw new Error(`line ${i + 1}: node without timeout: ${l}`);
    }
  });

  it('an image that never exits without a key fails step 1 in seconds with "started without a key" (fake docker, run here)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'serve-smoke-hang-'));
    try {
      // a docker whose foreground `run` never returns (the image ignores the missing key); everything else succeeds
      // (its pid is recorded so the test can kill it; its fds are closed so a hung smoke.sh can't hold this test's pipes)
      writeFileSync(join(dir, 'docker'), `#!/bin/bash\nif [ "$1" = run ] && [ "$2" != -d ]; then echo $$ >> "${join(dir, 'pids')}"; exec sleep 300 </dev/null >/dev/null 2>&1; fi\nexit 0\n`, { mode: 0o755 });
      const t0 = Date.now();
      // the outer timeout bounds this test: 124 means smoke.sh hung
      const r = spawnSync('timeout', ['-k', '5', '25', 'bash', join(ROOT, 'serve/smoke.sh'), 'never-exits:local'], {
        env: { ...process.env, PATH: `${dir}:${process.env['PATH']}`, STEWARD_SMOKE_RUN_TIMEOUT: '2' }, encoding: 'utf8',
      });
      const secs = (Date.now() - t0) / 1000;
      try { for (const pid of readFileSync(join(dir, 'pids'), 'utf8').split('\n').filter(Boolean)) { try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ } } } catch { /* none */ }
      expect(r.status, 'smoke.sh hung (124)').not.toBe(124);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('SMOKE FAILED: started without a key (still running after 2 s)');
      expect(secs).toBeLessThan(30);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);
});
