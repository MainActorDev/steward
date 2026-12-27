/** steward serve S7 — prove the packed SDK works the way an npm user gets it (no workspace links, no tsx).
 *
 *    pnpm pack --pack-destination <dir>          # applies publishConfig: exports, bin, main, types → dist/
 *    node scripts/package-smoke.ts <dir>/mainactordev-steward-<version>.tgz
 *
 *  In a throwaway consumer project (under the OS temp dir, i.e. $TMPDIR) it:
 *   1. checks the tarball holds only what ships (dist/, src/, grammars/, README, LICENSE, package.json) and every
 *      export and bin target;
 *   2. `npm install`s the tarball (a copy, as from the registry) plus TypeScript, @types/node and tsx;
 *   3. imports every subpath as ESM from plain `node` (`package-smoke-imports.mjs`), checks an unexported path is
 *      refused, and parses with the vendored swift grammar and the grammar pack (files found at run time);
 *   4. type-checks a strict TS consumer against the built .d.ts (skipLibCheck off), with NodeNext and with bundler
 *      resolution;
 *   5. runs the published bin on a plain-JS entry (`npx steward serve`), an erasable-TS entry (`npx @mainactordev/steward
 *      serve`, Node's own type stripping) and a full-TS entry (an enum, under `NODE_OPTIONS=--import tsx`): /healthz, one
 *      native run against a MockProvider, a run through the TS serve client (`node client.ts`), SIGTERM; and the full-TS
 *      entry without tsx is refused with SERVE_ENTRY_INVALID;
 *   6. starts the other published bins (`steward-eval`, `steward-prices`) to their usage line.
 *  Every child runs on the Node that runs this script (process.execPath, its npm and npx). Exit 0 = all passed. */

import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const NAME = '@mainactordev/steward';
const tarball = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !tarball.endsWith('.tgz')) {
  process.stderr.write('usage: node scripts/package-smoke.ts <packed .tgz>\n');
  process.exit(2);
}
const keep = process.argv.includes('--keep');
const repoPkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string; exports: Record<string, string>; devDependencies: Record<string, string>;
  publishConfig: { exports: Record<string, string | { types: string; default: string }>; bin: Record<string, string> };
};
const binDir = dirname(process.execPath);
const NPM = join(binDir, 'npm');
const NPX = join(binDir, 'npx');
const env = { ...process.env, PATH: `${binDir}:${process.env['PATH'] ?? ''}`, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' };

const results: { step: string; ok: boolean; detail?: string }[] = [];
function check(step: string, ok: boolean, detail?: string): void {
  results.push({ step, ok, ...(detail !== undefined ? { detail } : {}) });
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${step}${detail !== undefined ? ` — ${detail}` : ''}\n`);
}
function run(cmd: string, args: string[], cwd: string, timeoutMs = 240_000): SpawnSyncReturns<string> {
  return spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
}
let workDir = '';
/** the end of a child's output, with the consumer's temp path shown as <work> (logs never carry a local path) */
const tail = (s: string | null | undefined, n = 600): string => (workDir ? (s ?? '').split(workDir).join('<work>') : (s ?? '')).trim().slice(-n);

const work = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'steward-pkg-smoke-'));
workDir = work;
process.stdout.write(`steward package smoke: ${basename(tarball)} on Node ${process.version} (npm ${run(NPM, ['-v'], work).stdout.trim()}) in ${work}\n`);
let failed = false;
try {
  // 1. the tarball's contents
  const list = run('tar', ['-tzf', tarball], work).stdout.split('\n').filter(Boolean).map((p) => p.replace(/^package\//, ''));
  const allowed = (p: string): boolean => /^(dist|src|grammars)\//.test(p) || ['README.md', 'LICENSE', 'package.json'].includes(p);
  const stray = list.filter((p) => !allowed(p) || /\.test\.|(^|\/)(test|tests|__tests__|fixtures)\//.test(p));
  check('tarball: only dist/, src/, grammars/, README.md, LICENSE, package.json', list.length > 100 && stray.length === 0, stray.length ? stray.slice(0, 5).join(', ') : `${list.length} files`);
  const packed = JSON.parse(run('tar', ['-xzOf', tarball, 'package/package.json'], work).stdout) as {
    version: string; private?: boolean; exports: Record<string, string | { types: string; default: string }>; bin: Record<string, string>; main: string; types: string;
  };
  check('tarball manifest: the version, not private, exports and bins from publishConfig', packed.version === repoPkg.version && packed.private !== true
    && JSON.stringify(packed.exports) === JSON.stringify(repoPkg.publishConfig.exports) && JSON.stringify(packed.bin) === JSON.stringify(repoPkg.publishConfig.bin));
  const targets = [packed.main, packed.types, ...Object.values(packed.bin), ...Object.values(packed.exports).flatMap((v) => (typeof v === 'string' ? [v] : [v.types, v.default]))]
    .map((t) => t.replace(/^\.\//, ''));
  const missing = targets.filter((t) => !list.includes(t));
  check('tarball: every export, main, types and bin target is in it', missing.length === 0, missing.join(', ') || `${targets.length} targets`);

  // 2. a consumer project: the tarball installed as a copy, TypeScript and @types/node from the registry
  const app = join(work, 'app');
  run('mkdir', ['-p', app], work);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'steward-consumer', private: true, type: 'module' }, null, 2));
  const inst = run(NPM, ['install', '--no-audit', '--no-fund', '--loglevel=error', tarball, `typescript@${repoPkg.devDependencies['typescript']}`, `@types/node@${repoPkg.devDependencies['@types/node']}`, `tsx@${repoPkg.devDependencies['tsx']}`], app, 600_000);
  check('npm install <tarball> typescript @types/node tsx', inst.status === 0, inst.status === 0 ? undefined : tail(inst.stderr));
  const installed = join(app, 'node_modules', '@mainactordev', 'steward');
  const lsl = run('ls', ['-ld', installed], app).stdout;
  check('the package is a copy in node_modules (no link)', !lsl.startsWith('l') && lsl.length > 0);

  // 3. every subpath as ESM from plain node; an unexported file is refused
  const subpaths = Object.keys(repoPkg.exports).map((k) => (k === '.' ? NAME : `${NAME}/${k.slice(2)}`));
  copyFileSync(new URL('./package-smoke-imports.mjs', import.meta.url), join(app, 'imports.mjs'));
  const imp = run(process.execPath, ['imports.mjs', JSON.stringify(subpaths)], app);
  let impOut: { out: Record<string, number>; refused: string; version: string; typeOnly: string[]; grammar: { swiftFile: boolean; swift: string[]; ts: string[] } } | undefined;
  try { impOut = JSON.parse(imp.stdout) as typeof impOut; } catch { impOut = undefined; }
  const empty = impOut ? Object.entries(impOut.out).filter(([s, n]) => n === 0 && !impOut!.typeOnly.includes(s)).map(([s]) => s) : subpaths;
  check(`ESM import of all ${subpaths.length} subpaths from plain node`, imp.status === 0 && !!impOut && empty.length === 0 && Object.keys(impOut.out).length === subpaths.length,
    imp.status === 0 ? (empty.length ? `no exports: ${empty.join(', ')}` : `type-only: ${impOut?.typeOnly.join(', ') || 'none'}`) : tail(imp.stderr));
  check('an unexported path (…/src/index.ts) is refused: ERR_PACKAGE_PATH_NOT_EXPORTED', impOut?.refused === 'ERR_PACKAGE_PATH_NOT_EXPORTED', impOut?.refused);
  check('./package.json is exported and carries the version', impOut?.version === repoPkg.version);
  const g = impOut?.grammar;
  check('tree-sitter from the installed package: the vendored swift grammar (package root) and the pack\'s TS grammar parse',
    g?.swiftFile === true && ['Box', 'hello'].every((n) => g.swift.includes(n)) && ['greet', 'Shelf'].every((n) => g.ts.includes(n)), JSON.stringify(g));

  // 4. a strict TypeScript consumer against the built .d.ts (skipLibCheck off: our declarations are checked too)
  const nsImports = subpaths.map((s, i) => `import * as m${i} from '${s}';`).join('\n');
  writeFileSync(join(app, 'consumer.ts'), `${nsImports}
import { defineServe, MockProvider, runLoop, ToolRegistry, type ServeDefinition, type LoopResult } from '${NAME}';
import { serveClient, ServeApiError } from '${NAME}/serve/client';
export const all = [${subpaths.map((_, i) => `m${i}`).join(', ')}];
const tools = new ToolRegistry();
export const def: ServeDefinition = defineServe({ provider: new MockProvider([{ kind: 'assistant', content: 'pong' }]), tools, agents: { support: { systemPrompt: 'p', model: 'mock-model' } } });
export async function once(): Promise<LoopResult> { return runLoop('You answer pong.', 'ping', { provider: new MockProvider([{ kind: 'assistant', content: 'pong' }]), tools: [] }); }
export async function call(baseUrl: string): Promise<string | undefined> {
  try { return (await serveClient({ baseUrl }).createRun({ agent: 'support', input: 'ping', mode: 'wait' })).run.status; }
  catch (e) { if (e instanceof ServeApiError) return e.code; throw e; }
}
`);
  const strict = { strict: true, target: 'ES2023', lib: ['ES2023', 'DOM'], types: ['node'], noEmit: true, skipLibCheck: false };
  writeFileSync(join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...strict, module: 'NodeNext', moduleResolution: 'NodeNext' }, include: ['consumer.ts', 'client.ts', 'agents.ts'] }, null, 2));
  writeFileSync(join(app, 'tsconfig.bundler.json'), JSON.stringify({ compilerOptions: { ...strict, module: 'Preserve', moduleResolution: 'Bundler' }, include: ['consumer.ts', 'client.ts', 'agents.ts'] }, null, 2));

  // 5. steward serve from the published bin: a plain-JS entry and an erasable-TS entry, no tsx
  const entryBody = (from: string) => `import { defineServe, MockProvider } from '${from}';
export default defineServe({
  provider: new MockProvider([{ kind: 'assistant', content: 'pong' }]),
  agents: { support: { systemPrompt: 'You answer pong.', model: 'mock-model', description: 'Says pong.' } },
});
`;
  writeFileSync(join(app, 'agents.js'), entryBody(NAME));
  // erasable TypeScript only (a type annotation, `satisfies`, `import type`): Node strips types for files outside node_modules
  writeFileSync(join(app, 'agents.ts'), `import { defineServe, MockProvider, type ServeDefinition } from '${NAME}';
const def: ServeDefinition = defineServe({
  provider: new MockProvider([{ kind: 'assistant', content: 'pong' }]),
  agents: { support: { systemPrompt: 'You answer pong.', model: 'mock-model', description: 'Says pong.' } },
});
export default def;
`);
  // full TypeScript (an enum is not erasable): only under a TS loader
  writeFileSync(join(app, 'agents-enum.ts'), `import { defineServe, MockProvider } from '${NAME}';
enum Tone { Plain = 'You answer pong.' }
export default defineServe({
  provider: new MockProvider([{ kind: 'assistant', content: 'pong' }]),
  agents: { support: { systemPrompt: Tone.Plain, model: 'mock-model' } },
});
`);
  writeFileSync(join(app, 'client.ts'), `import { serveClient } from '${NAME}/serve/client';
const steward = serveClient({ baseUrl: process.argv[2] ?? '', apiKey: process.env['STEWARD_SERVE_KEY'] ?? '' });
const agents = await steward.listAgents();
const { run, httpStatus } = await steward.createRun({ agent: 'support', input: 'ping from the client', mode: 'wait' });
console.log(JSON.stringify({ agents: agents.map((a) => a.name), status: run.status, httpStatus }));
`);
  for (const [label, cfg] of [['NodeNext', 'tsconfig.json'], ['Bundler', 'tsconfig.bundler.json']] as const) {
    const tsc = run(process.execPath, [join(app, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', cfg], app);
    check(`strict TS consumer type-checks against the built .d.ts (${label}, skipLibCheck off)`, tsc.status === 0, tsc.status === 0 ? undefined : tail(tsc.stdout, 1500));
  }

  const legs: { entry: string; bin: string; extra: Record<string, string> }[] = [
    { entry: 'agents.js', bin: 'steward', extra: {} },
    { entry: 'agents.ts', bin: NAME, extra: {} },
    { entry: 'agents-enum.ts', bin: NAME, extra: { NODE_OPTIONS: '--import tsx' } },
  ];
  for (const { entry, bin, extra } of legs) {
    const key = 'k'.repeat(40);
    const child = spawn(NPX, ['--no-install', bin, 'serve', entry], {
      cwd: app,
      env: { ...env, ...extra, STEWARD_SERVE_PORT: '0', STEWARD_SERVE_KEY: key, STEWARD_SERVE_STORAGE: `sqlite:${join(app, `${entry}.db`)}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (b: Buffer) => { out += b.toString(); });
    child.stderr.on('data', (b: Buffer) => { err += b.toString(); });
    const exited = new Promise<number | null>((res) => { child.on('exit', (code) => res(code)); });
    const deadline = Date.now() + 60_000;
    let base: string | undefined;
    while (Date.now() < deadline && base === undefined && child.exitCode === null) {
      base = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(out)?.[1];
      if (base === undefined) await new Promise((r) => setTimeout(r, 100));
    }
    check(`${extra['NODE_OPTIONS'] ? `NODE_OPTIONS='${extra['NODE_OPTIONS']}' ` : ''}npx ${bin} serve ${entry}: starts (the published bin)`, base !== undefined, base ?? tail(err || out));
    if (base !== undefined) {
      const health = await fetch(`${base}/healthz`).then((r) => r.status, () => 0);
      check(`${entry}: GET /healthz answers 200`, health === 200, String(health));
      const res = await fetch(`${base}/v1/runs`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'support', input: 'ping', mode: 'wait' }) });
      const body = await res.text();
      let r: { run?: { status?: string; output?: unknown } } = {};
      try { r = JSON.parse(body) as typeof r; } catch { /* checked below */ }
      check(`${entry}: POST /v1/runs (mode wait) succeeds with the mock's answer`, res.status === 200 && r.run?.status === 'succeeded' && body.includes('pong'), `${res.status} ${tail(body, 200)}`);
      const cl = spawnSync(process.execPath, ['client.ts', base], { cwd: app, env: { ...env, STEWARD_SERVE_KEY: key }, encoding: 'utf8', timeout: 60_000 });
      let c: { agents?: string[]; status?: string; httpStatus?: number } = {};
      try { c = JSON.parse(cl.stdout) as typeof c; } catch { /* checked below */ }
      check(`${entry}: the TS serve client (node client.ts) lists the agent and runs it`, cl.status === 0 && c.status === 'succeeded' && c.httpStatus === 200 && (c.agents ?? []).includes('support'), cl.status === 0 ? cl.stdout.trim() : tail(cl.stderr));
    }
    child.kill('SIGTERM');
    const code = await Promise.race([exited, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 20_000))]);
    if (code === 'timeout') child.kill('SIGKILL');
    check(`${entry}: SIGTERM stops it cleanly (exit 0)`, code === 0, String(code));
    if (/key|k{40}/i.test(out + err) && (out + err).includes(key)) check(`${entry}: the key never printed`, false);
  }

  // the full-TS entry without a TS loader: refused at startup with the entry code (Node's type stripping can't run an enum)
  const noTsx = run(NPX, ['--no-install', 'steward', 'serve', 'agents-enum.ts'], app, 60_000);
  check('npx steward serve agents-enum.ts without tsx: refused with SERVE_ENTRY_INVALID (non-erasable TypeScript)', noTsx.status !== 0 && /SERVE_ENTRY_INVALID/.test(noTsx.stderr), `exit ${String(noTsx.status)}: ${tail(noTsx.stderr, 200)}`);

  // 6. the other published bins start (their usage line, no module resolution failure)
  for (const bin of ['steward-eval', 'steward-prices']) {
    const b = run(NPX, ['--no-install', bin], app, 60_000);
    const text = `${b.stdout}\n${b.stderr}`;
    check(`npx ${bin}: starts and prints its usage`, b.status !== null && b.status !== 0 && /usage/i.test(text) && !/ERR_MODULE_NOT_FOUND|Cannot find (module|package)|ERR_UNKNOWN_FILE_EXTENSION/.test(text), `exit ${String(b.status)}: ${tail(text, 160)}`);
  }
} catch (e) {
  check('smoke script', false, e instanceof Error ? `${e.name}: ${e.message}` : String(e));
} finally {
  failed = results.some((r) => !r.ok);
  process.stdout.write(`\n${results.filter((r) => r.ok).length}/${results.length} passed on Node ${process.version}${keep ? ` (kept: ${work})` : ''}\n`);
  if (!keep) rmSync(work, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
