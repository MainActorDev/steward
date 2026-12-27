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
 *   5. runs the published bin on a plain-JS entry (`npm exec -- steward serve`), an erasable-TS entry (`npx
 *      @mainactordev/steward serve`, Node's own type stripping) and a full-TS entry (an enum, under `NODE_OPTIONS=--import
 *      tsx`): /healthz, one native run against a MockProvider, a run through the TS serve client (`node client.ts`),
 *      SIGTERM; and the full-TS entry without tsx is refused with SERVE_ENTRY_INVALID;
 *   6. starts the other published bins (`steward-eval`, `steward-prices`) to their usage line;
 *   7. runs README.md's quickstarts verbatim (S7 review M2): the blocks marked `<!-- smoke:… -->` are read from the README
 *      itself, so the two can't drift. The setup block runs as written in a fresh directory (only the install spec is the
 *      tarball), `node app.ts` must print the line the README shows, and the serve entry, its command and its curl run
 *      as written (the port from STEWARD_SERVE_PORT=0 instead of 8787, and the curl's host:port to match).
 *  Every consumer directory must be its own npm project before anything is installed into it (its own package.json,
 *  `npm prefix` = the directory): an install elsewhere would walk up into an ancestor project.
 *  Every child runs on the Node that runs this script (process.execPath, its npm and npx). Exit 0 = all passed.
 *
 *  Servers and shutdown (PR #83's CI hang): every server starts detached, as the leader of its own process group.
 *  `npx`/`npm exec` run the bin through `sh -c`; Debian and Ubuntu's dash forks that command (Debian patch 0004) where
 *  macOS' sh execs it, so on Linux a SIGTERM sent to npm reaches only sh, which dies, while the server lives on holding
 *  the output pipes. So the npm legs run with `scripts/package-smoke-sh` as npm's script shell (it forks like Debian's
 *  dash: macOS sees Linux's process tree) and are stopped the way a terminal's Ctrl-C or a supervisor's cgroup stop
 *  does it, by signalling the whole group; the documented production command (the bin itself) is signalled alone and
 *  must exit 0. Whatever happens, the script kills every group it started and exits after printing the summary. */

import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/** npm's script shell for the npm legs: forks the command like Debian/Ubuntu's dash (see the header) */
const SCRIPT_SHELL = fileURLToPath(new URL('./package-smoke-sh', import.meta.url));
/** every process group this script started (each server is the leader of its own group: `detached`) */
const groups = new Set<number>();
function killGroups(): void {
  for (const pgid of groups) { try { process.kill(-pgid, 'SIGKILL'); } catch { /* already gone */ } }
}
/** true when no process of the group is left (an orphaned server keeps its group alive) */
function groupGone(pgid: number): boolean {
  try { process.kill(-pgid, 0); return false; } catch (e) { return (e as { code?: unknown }).code === 'ESRCH'; }
}
interface Server { child: ChildProcess; out: () => string; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }> }
function startServer(cmd: string, args: string[], cwd: string, childEnv: NodeJS.ProcessEnv): Server {
  const child = spawn(cmd, args, { cwd, env: { npm_config_script_shell: SCRIPT_SHELL, ...childEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  if (child.pid !== undefined) groups.add(child.pid);
  let out = '';
  child.stdout?.on('data', (b: Buffer) => { out += b.toString(); });
  child.stderr?.on('data', (b: Buffer) => { out += b.toString(); });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((res) => { child.on('exit', (code, signal) => res({ code, signal })); });
  return { child, out: () => out, exited };
}
/** the server's base URL from its startup line, or undefined if it didn't start within 60 s */
async function listening(s: Server): Promise<string | undefined> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && s.child.exitCode === null && s.child.signalCode === null) {
    const base = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(s.out())?.[1];
    if (base !== undefined) return base;
    await new Promise((r) => setTimeout(r, 100));
  }
  return /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(s.out())?.[1];
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** SIGTERM to the server's whole process group (what Ctrl-C in a terminal or a supervisor's cgroup stop does): the server
 *  must drain and print `steward serve: stopped`, and nothing of the group may be left after 20 s */
async function stopGroup(s: Server, label: string): Promise<void> {
  const pgid = s.child.pid!;
  try { process.kill(-pgid, 'SIGTERM'); } catch { /* checked below */ }
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !groupGone(pgid)) await sleep(100);
  const gone = groupGone(pgid);
  if (!gone) { try { process.kill(-pgid, 'SIGKILL'); } catch { /* gone */ } }
  check(`${label}: SIGTERM to its process group drains the server ("steward serve: stopped") and leaves nothing running`, gone && /steward serve: stopped/.test(s.out()), gone ? (/steward serve: stopped[^\n]*/.exec(s.out())?.[0] ?? tail(s.out(), 160)) : 'processes left in the group after 20 s');
}
/** SIGTERM to the server process alone (a supervisor that signals its main pid): it must drain and exit 0 */
async function stopProcess(s: Server, label: string): Promise<void> {
  s.child.kill('SIGTERM');
  const r = await Promise.race([s.exited, sleep(20_000).then(() => 'timeout' as const)]);
  check(`${label}: SIGTERM to the server's own pid drains it and exits 0`, r !== 'timeout' && r.code === 0 && /steward serve: stopped/.test(s.out()), r === 'timeout' ? 'still running after 20 s' : `code ${String(r.code)} signal ${String(r.signal)}`);
}

// a watchdog: the script never outlives 12 minutes (CI's job timeout is the second net)
const watchdog = setTimeout(() => {
  process.stdout.write('FAIL smoke script: still running after 12 minutes; killing what it started\n');
  killGroups();
  process.exit(1);
}, 12 * 60_000);
watchdog.unref();
/** the end of a child's output, with the consumer's temp path shown as <work> (logs never carry a local path) */
const tail = (s: string | null | undefined, n = 600): string => (workDir ? (s ?? '').split(workDir).join('<work>') : (s ?? '')).trim().slice(-n);

const work = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'steward-pkg-smoke-'));
workDir = work;
// a project root of its own above every consumer dir: an install in a directory without a package.json (a README step
// missing) lands here, inside the temp dir, never in an ancestor such as the home directory (S7 review incident)
writeFileSync(join(work, 'package.json'), JSON.stringify({ name: 'steward-smoke-root', private: true }, null, 2));

/** the fenced block right after the README marker `<!-- smoke:<name> -->` (or `<!-- smoke:<name> note -->`) */
function readmeBlock(name: string): string {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const lines = readme.split('\n');
  const at = lines.findIndex((l) => l === `<!-- smoke:${name} -->` || (l.startsWith(`<!-- smoke:${name} `) && l.endsWith(' -->')));
  if (at < 0 || !/^```\w+$/.test(lines[at + 1] ?? '')) throw new Error(`README.md: no fenced block marked smoke:${name}`);
  const end = lines.indexOf('```', at + 2);
  if (end < 0) throw new Error(`README.md: the block marked smoke:${name} is not closed`);
  return lines.slice(at + 2, end).join('\n');
}

/** step 7: the README's quickstarts as a reader runs them */
async function readmeQuickstart(): Promise<void> {
  const setup = readmeBlock('setup').split('\n');
  const installs = setup.filter((l) => l === `npm install ${NAME}`);
  check('README setup block: one `npm install @mainactordev/steward`, after `npm init -y` and `npm pkg set type=module`', installs.length === 1
    && setup.indexOf('npm init -y') >= 0 && setup.indexOf('npm init -y') < setup.indexOf('npm pkg set type=module') && setup.indexOf('npm pkg set type=module') < setup.indexOf(installs[0] ?? ''), setup.join(' / '));
  const cd = /^mkdir (\S+) && cd \1$/.exec(setup[0] ?? '');
  if (!cd || installs.length !== 1) throw new Error('README setup block: unexpected shape');
  const dir = join(work, cd[1]!);
  // verbatim, except the install line: it first refuses a directory that isn't its own project, then installs the tarball
  const script = setup.map((l) => (l === installs[0]
    ? `p=$(npm prefix) && [ "$(cd "$p" && pwd -P)" = "$(pwd -P)" ] && [ -f package.json ] || { echo "smoke: not a project of its own: $(pwd -P)" >&2; exit 97; }\nnpm install --no-audit --no-fund --loglevel=error '${tarball}'`
    : l)).join('\n');
  const st = run('sh', ['-e', '-c', script], work, 600_000);
  check('README setup block, run as written in a fresh directory', st.status === 0, st.status === 0 ? undefined : tail(`${st.stdout}\n${st.stderr}`));
  if (st.status !== 0) return;
  ownProject(dir);
  const type = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { type?: string }).type;
  check('README setup: the project is ESM ("type": "module")', type === 'module', String(type));

  writeFileSync(join(dir, 'app.ts'), `${readmeBlock('app.ts')}\n`);
  const [runApp, expectLine] = readmeBlock('run-app').split('\n');
  const want = (expectLine ?? '').replace(/^# /, '');
  const noProvider: NodeJS.ProcessEnv = { ...env };
  delete noProvider['STEWARD_PROVIDER_BASE_URL'];
  const ra = spawnSync('sh', ['-c', runApp ?? ''], { cwd: dir, env: noProvider, encoding: 'utf8', timeout: 60_000 });
  check(`README: \`${runApp}\` prints \`${want}\``, ra.status === 0 && ra.stdout.trim() === want, ra.status === 0 ? ra.stdout.trim() : tail(ra.stderr));

  writeFileSync(join(dir, 'agents.ts'), `${readmeBlock('agents.ts')}\n`);
  // the README's TypeScript as a strict project would check it (the consumer app's TypeScript and @types/node)
  writeFileSync(join(work, 'app', 'tsconfig.readme.json'), JSON.stringify({ compilerOptions: { strict: true, target: 'ES2023', lib: ['ES2023', 'DOM'], types: ['node'], module: 'NodeNext', moduleResolution: 'NodeNext', noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true }, include: [join(dir, 'app.ts'), join(dir, 'agents.ts')] }, null, 2));
  const rtsc = run(process.execPath, [join(work, 'app', 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.readme.json'], join(work, 'app'));
  check('README: app.ts and agents.ts type-check (strict, skipLibCheck off)', rtsc.status === 0, rtsc.status === 0 ? undefined : tail(rtsc.stdout, 800));

  const serve = readmeBlock('serve').split('\n');
  check('README serve block: `export STEWARD_SERVE_KEY=$(openssl rand -hex 32)`, then `npx @mainactordev/steward serve ./agents.ts`',
    serve.length === 2 && serve[0] === 'export STEWARD_SERVE_KEY=$(openssl rand -hex 32)' && serve[1] === `npx ${NAME} serve ./agents.ts`, serve.join(' / '));
  // as written; one added line keeps the generated key for the curl below (the server never prints it)
  const srv = startServer('sh', ['-c', `${serve[0]}\nprintf %s "$STEWARD_SERVE_KEY" > .smoke-key\nexec ${serve[1]}`], dir, { ...noProvider, STEWARD_SERVE_PORT: '0' });
  const hostPort = (await listening(srv))?.replace('http://', '');
  check('README: the serve block starts steward serve', hostPort !== undefined, hostPort ?? tail(srv.out()));
  if (hostPort !== undefined) {
    const key = readFileSync(join(dir, '.smoke-key'), 'utf8');
    const curl = readmeBlock('run').replace('localhost:8787', hostPort);
    const c = spawnSync('sh', ['-c', curl], { cwd: dir, env: { ...noProvider, STEWARD_SERVE_KEY: key }, encoding: 'utf8', timeout: 60_000 });
    let body: { run?: { status?: string; answer?: string } } = {};
    try { body = JSON.parse(c.stdout) as typeof body; } catch { /* checked below */ }
    check('README: the curl runs the support agent (succeeded, the mock\'s answer)', c.status === 0 && body.run?.status === 'succeeded' && body.run.answer === 'Order 42 ships tomorrow.', tail(c.stdout || c.stderr, 200));
  }
  await stopGroup(srv, 'README: the serve block');

  // the README's production command (docs/serve.md, "Stopping"): the supervisor's argv, run as written without a shell;
  // a SIGTERM to its pid (what Docker, Kubernetes and a CI service send) must drain it and exit 0
  const prod = readmeBlock('serve-prod').split('\n').filter((l) => l !== '' && !l.startsWith('#'));
  const argv = (prod[0] ?? '').split(' ');
  check('README production block: one command, the bin itself (no npx, npm or shell syntax)', prod.length === 1 && argv[0] === './node_modules/.bin/steward' && !/[|&;<>()$`\\"']/.test(prod[0] ?? ''), prod.join(' / '));
  if (prod.length !== 1) return;
  const key = readFileSync(join(dir, '.smoke-key'), 'utf8');
  const p = startServer(argv[0]!, argv.slice(1), dir, { ...noProvider, STEWARD_SERVE_PORT: '0', STEWARD_SERVE_KEY: key });
  const pBase = await listening(p);
  check('README production block: starts steward serve', pBase !== undefined, pBase ?? tail(p.out()));
  if (pBase !== undefined) {
    const h = await fetch(`${pBase}/healthz`).then((r) => r.status, () => 0);
    check('README production block: GET /healthz answers 200', h === 200, String(h));
  }
  await stopProcess(p, 'README production block');
}

/** refuses to go on unless `dir` is its own npm project: its own package.json, and `npm prefix` resolves to it */
function ownProject(dir: string): void {
  const prefix = run(NPM, ['prefix'], dir).stdout.trim();
  const ok = existsSync(join(dir, 'package.json')) && realpathSync(prefix) === realpathSync(dir);
  check(`${dir === join(work, 'app') ? 'app' : basename(dir)}: its own package.json before any install (npm prefix is the directory itself)`, ok, ok ? undefined : `npm prefix ${tail(prefix)}`);
  if (!ok) throw new Error('refusing to install outside a consumer directory of its own');
}
process.stdout.write(`steward package smoke: ${basename(tarball)} on Node ${process.version} (npm ${run(NPM, ['-v'], work).stdout.trim()}) in ${work}\n`);
let failed = false;
try {
  // 1. the tarball's contents
  const list = run('tar', ['-tzf', tarball], work).stdout.split('\n').filter(Boolean).map((p) => p.replace(/^package\//, ''));
  // bin/*.ts: the published bins' sources, which their source maps name (S7 review L2); never steward-mcp
  const allowed = (p: string): boolean => /^(dist|src|grammars)\//.test(p) || ['README.md', 'LICENSE', 'package.json', 'bin/steward.ts', 'bin/steward-eval.ts', 'bin/steward-prices.ts'].includes(p);
  const stray = list.filter((p) => !allowed(p) || /\.test\.|(^|\/)(test|tests|__tests__|fixtures)\//.test(p));
  check('tarball: only dist/, src/, grammars/, the 3 published bins\' sources, README.md, LICENSE, package.json', list.length > 100 && stray.length === 0, stray.length ? stray.slice(0, 5).join(', ') : `${list.length} files`);
  const packed = JSON.parse(run('tar', ['-xzOf', tarball, 'package/package.json'], work).stdout) as {
    version: string; private?: boolean; exports: Record<string, string | { types: string; default: string }>; bin: Record<string, string>; main: string; types: string;
  };
  check('tarball manifest: the version, not private, exports and bins from publishConfig', packed.version === repoPkg.version && packed.private !== true
    && JSON.stringify(packed.exports) === JSON.stringify(repoPkg.publishConfig.exports) && JSON.stringify(packed.bin) === JSON.stringify(repoPkg.publishConfig.bin));
  const targets = [packed.main, packed.types, ...Object.values(packed.bin), ...Object.values(packed.exports).flatMap((v) => (typeof v === 'string' ? [v] : [v.types, v.default]))]
    .map((t) => t.replace(/^\.\//, ''));
  // S7 review L2: every source a shipped source map or declaration map names is in the tarball ("go to definition" and
  // stack traces land in TypeScript)
  const maps = list.filter((p) => p.endsWith('.map'));
  const unresolved = maps.flatMap((m) => {
    const map = JSON.parse(run('tar', ['-xzOf', tarball, `package/${m}`], work).stdout) as { sources: string[] };
    return map.sources.map((src) => join(dirname(m), src).replace(/\\/g, '/')).filter((src) => !list.includes(src));
  });
  check('tarball: every source its .js.map and .d.ts.map files name ships too', maps.length > 100 && unresolved.length === 0, unresolved.length ? [...new Set(unresolved)].join(', ') : `${maps.length} maps`);
  const missing = targets.filter((t) => !list.includes(t));
  check('tarball: every export, main, types and bin target is in it', missing.length === 0, missing.join(', ') || `${targets.length} targets`);

  // 2. a consumer project: the tarball installed as a copy, TypeScript and @types/node from the registry
  const app = join(work, 'app');
  run('mkdir', ['-p', app], work);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'steward-consumer', private: true, type: 'module' }, null, 2));
  ownProject(app);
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

  // never npx with the unscoped name `steward` (S7 review L1: it is an unrelated package on npm); inside the project the
  // bin also runs through `npm exec -- steward` (`--no`: never download)
  // npm legs (development: npx / npm exec) are stopped through their process group; the production leg runs the bin itself
  // (the supervisor's argv, docs/serve.md "Stopping") and must exit 0 on a SIGTERM to its own pid
  const legs: { entry: string; cmd: string; args: string[]; extra: Record<string, string>; direct: boolean }[] = [
    { entry: 'agents.js', cmd: NPM, args: ['exec', '--no', '--', 'steward', 'serve', 'agents.js'], extra: {}, direct: false },
    { entry: 'agents.ts', cmd: NPX, args: ['--no-install', NAME, 'serve', 'agents.ts'], extra: {}, direct: false },
    { entry: 'agents-enum.ts', cmd: NPX, args: ['--no-install', NAME, 'serve', 'agents-enum.ts'], extra: { NODE_OPTIONS: '--import tsx' }, direct: false },
    { entry: 'agents.js', cmd: join(app, 'node_modules', '.bin', 'steward'), args: ['serve', 'agents.js'], extra: {}, direct: true },
  ];
  for (const { entry, cmd, args, extra, direct } of legs) {
    const key = 'k'.repeat(40);
    const label = `${extra['NODE_OPTIONS'] ? `NODE_OPTIONS='${extra['NODE_OPTIONS']}' ` : ''}${direct ? 'node_modules/.bin/steward' : basename(cmd)} ${args.join(' ')}`;
    const srv = startServer(cmd, args, app, { ...env, ...extra, STEWARD_SERVE_PORT: '0', STEWARD_SERVE_KEY: key, STEWARD_SERVE_STORAGE: `sqlite:${join(app, `${entry}${direct ? '.direct' : ''}.db`)}` });
    const base = await listening(srv);
    check(`${label}: starts (the published bin)`, base !== undefined, base ?? tail(srv.out()));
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
    if (direct) await stopProcess(srv, label); else await stopGroup(srv, label);
    if (srv.out().includes(key)) check(`${label}: the key never printed`, false);
  }

  // the full-TS entry without a TS loader: refused at startup with the entry code (Node's type stripping can't run an enum)
  const noTsx = run(NPX, ['--no-install', NAME, 'serve', 'agents-enum.ts'], app, 60_000);
  check(`npx ${NAME} serve agents-enum.ts without tsx: refused with SERVE_ENTRY_INVALID (non-erasable TypeScript)`, noTsx.status !== 0 && /SERVE_ENTRY_INVALID/.test(noTsx.stderr), `exit ${String(noTsx.status)}: ${tail(noTsx.stderr, 200)}`);

  // N1: in a project WITHOUT the SDK, CI's npx would otherwise install the bare name from the registry and run it; with
  // `--no` it refuses (E404 while the name is free, "npx canceled due to missing packages" once someone owns it) and
  // installs nothing
  const bare = join(work, 'no-sdk');
  run('mkdir', ['-p', bare], work);
  writeFileSync(join(bare, 'package.json'), JSON.stringify({ name: 'no-sdk', private: true }, null, 2));
  ownProject(bare);
  const cache = join(work, 'npx-cache');
  const ns = spawnSync(NPX, ['--no', '--', 'steward-eval', 'post', 'eval-results.json'], { cwd: bare, env: { ...env, CI: 'true', npm_config_cache: cache }, encoding: 'utf8', timeout: 60_000, input: '' });
  const nsText = `${ns.stdout}\n${ns.stderr}`;
  const npxInstalled = spawnSync('find', [join(cache, '_npx'), '-name', 'package.json'], { encoding: 'utf8' }).stdout.trim();
  check('CI=true npx --no -- steward-eval in a project without the SDK: refused, nothing downloaded or run', ns.status !== 0 && /E404|npx canceled due to missing packages/.test(nsText) && !/usage: steward-eval/.test(nsText) && npxInstalled === '' && !existsSync(join(bare, 'node_modules')), `exit ${String(ns.status)}: ${tail(nsText, 160)}`);

  // 7. README.md's quickstarts, verbatim
  await readmeQuickstart();

  // 6. the other published bins start (their usage line, no module resolution failure)
  // the documented form (docs/console.md, the Console's CI snippet; S7 review N1): `npx --no -- <bin>` runs the project's
  // own bin and never downloads one
  for (const bin of ['steward-eval', 'steward-prices']) {
    const b = run(NPX, ['--no', '--', bin], app, 60_000);
    const text = `${b.stdout}\n${b.stderr}`;
    check(`npx --no -- ${bin}: starts and prints its usage`, b.status !== null && b.status !== 0 && /usage/i.test(text) && !/ERR_MODULE_NOT_FOUND|Cannot find (module|package)|ERR_UNKNOWN_FILE_EXTENSION/.test(text), `exit ${String(b.status)}: ${tail(text, 160)}`);
  }
} catch (e) {
  check('smoke script', false, e instanceof Error ? `${e.name}: ${e.message}` : String(e));
} finally {
  // never leave a server behind (an orphan holds our output pipes and the event loop open: PR #83's 40-minute hang)
  killGroups();
  failed = results.some((r) => !r.ok);
  if (!keep) { try { rmSync(work, { recursive: true, force: true }); } catch { /* best effort */ } }
  // exit once the summary is written, whatever handles are still open
  process.stdout.write(`\n${results.filter((r) => r.ok).length}/${results.length} passed on Node ${process.version}${keep ? ` (kept: ${work})` : ''}\n`, () => process.exit(failed ? 1 : 0));
}
