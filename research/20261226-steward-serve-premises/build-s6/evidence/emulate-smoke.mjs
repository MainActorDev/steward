// scratch: serve/smoke.sh's legs without Docker, on the emulated image layout ($S/img: app = /app, data-* = /data)
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const S = '<scratch>';
const W = '<worktree>';
const BIN = `${S}/img/app/dist/bin/steward.js`;
const key = randomBytes(32).toString('hex');
const PORT = '18787';
const base = `http://127.0.0.1:${PORT}`;
let fails = 0;
const ok = (c, what, d = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${what}${!c ? ` ${d}` : ''}`); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
copyFileSync(`${W}/serve/smoke/agents.ts`, `${S}/img/app/agents/smoke.ts`);
const conf = (dir) => { const p = `${dir}/steward-serve.json`; writeFileSync(p, readFileSync(`${W}/serve/smoke/steward-serve.json`, 'utf8').replace('sqlite:/data/serve.db', `sqlite:${dir}/serve.db`)); return p; };
function start(args, env, dir) {
  const c = spawn(process.execPath, [BIN, ...args], { cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', STEWARD_SERVE_HOST: '0.0.0.0', STEWARD_SERVE_PORT: PORT, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { out += b; });
  const exited = new Promise((r) => c.on('exit', (code, signal) => r({ code, signal })));
  return { c, out: () => out, exited };
}
const checks = (...a) => { const r = spawnSync(process.execPath, [`${W}/serve/smoke-checks.mjs`, ...a], { env: { ...process.env, SMOKE_BASE: base, SMOKE_KEY: key }, encoding: 'utf8' }); process.stdout.write(r.stdout.replace(/^/gm, '    ')); if (r.status !== 0) { fails++; console.log(`FAIL smoke-checks ${a.join(' ')}: ${r.stderr}`); } return r.stdout; };
async function stop(s, what, maxMs) {
  const t0 = Date.now(); s.c.kill('SIGTERM');
  const r = await Promise.race([s.exited, sleep(45_000).then(() => 'timeout')]);
  const ms = Date.now() - t0;
  ok(r !== 'timeout' && r.code === 0 && /steward serve: stopped/.test(s.out()) && ms < maxMs, `${what}: SIGTERM → exit 0, "stopped", in ${ms} ms (< ${maxMs})`, JSON.stringify(r));
  return ms;
}
const fresh = (n) => { const d = `${S}/img/data-${n}`; rmSync(d, { recursive: true, force: true }); mkdirSync(d); return d; };

// leg A: the config
{
  const d = fresh('a'); const cfg = conf(d);
  const nokey = start(['serve', '--config', cfg], {}, d); const r0 = await nokey.exited;
  ok(r0.code !== 0 && /SERVE_OPEN_BIND/.test(nokey.out()), 'no key: refuses to start (SERVE_OPEN_BIND)', nokey.out());
  let s = start(['serve', '--config', cfg], { STEWARD_SERVE_KEY: key }, d);
  checks('ready'); const id = /run-id (\S+)/.exec(checks('basic', 'echo', 'mock:fast'))?.[1];
  await stop(s, 'config', 45_000);
  s = start(['serve', '--config', cfg], { STEWARD_SERVE_KEY: key }, d);
  checks('ready'); checks('run', id, 'succeeded');
  await stop(s, 'config after restart', 45_000);
}
// leg B: the entry file, a 4 s model call in flight at SIGTERM: the drain lets it finish
{
  const d = fresh('b');
  let s = start(['serve', '/app/agents/smoke.ts'.replace('/app', `${S}/img/app`)], { STEWARD_SERVE_KEY: key, SMOKE_MODEL_DELAY_MS: '4000' }, d);
  checks('ready'); const id = /run-id (\S+)/.exec(checks('background', 'slow'))?.[1];
  await sleep(1000);
  const ms = await stop(s, 'entry, run in flight', 45_000);
  ok(ms >= 2500, `the stop waited for the running run (${ms} ms ≥ 2500)`);
  s = start(['serve', `${S}/img/app/agents/smoke.ts`], { STEWARD_SERVE_KEY: key }, d);
  checks('ready'); checks('run', id, 'succeeded');
  await stop(s, 'entry after restart', 45_000);
}
// leg C: drain 1 s, a 30 s model call: the run is stopped and stored `interrupted` (OQ2)
{
  const d = fresh('c');
  let s = start(['serve', `${S}/img/app/agents/smoke.ts`], { STEWARD_SERVE_KEY: key, SMOKE_MODEL_DELAY_MS: '30000', STEWARD_SERVE_DRAIN_MS: '1000' }, d);
  checks('ready'); const id = /run-id (\S+)/.exec(checks('background', 'slow'))?.[1];
  await sleep(500);
  await stop(s, 'entry, drain 1 s', 15_000);
  s = start(['serve', `${S}/img/app/agents/smoke.ts`], { STEWARD_SERVE_KEY: key }, d);
  checks('ready'); checks('run', id, 'interrupted');
  await stop(s, 'entry after restart (interrupted)', 45_000);
  console.log((s.out().match(/^.*(interrupt|recover|resum).*$/gim) ?? []).join('\n'));
}
console.log(fails === 0 ? 'ALL OK' : `${fails} FAILED`);
process.exit(fails ? 1 : 0);
