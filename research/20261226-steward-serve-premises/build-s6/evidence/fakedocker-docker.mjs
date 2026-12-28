#!/usr/bin/env node
// scratch: a fake `docker` for serve/smoke.sh's control flow on macOS (no Docker pulls here). It runs the emulated image
// layout ($S/img) as host processes, mapping the container paths the smoke test uses. It does NOT test the image.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, openSync } from 'node:fs';
const S = '<scratch>';
const F = `${S}/fake`; mkdirSync(`${F}/state`, { recursive: true });
const APP = `${S}/img/app`;
const [cmd, ...a] = process.argv.slice(2);
const st = (n) => `${F}/state/${n}.json`;
const load = (n) => JSON.parse(readFileSync(st(n), 'utf8'));
const save = (n, o) => writeFileSync(st(n), JSON.stringify(o));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function parseRun(args) {
  const o = { env: {}, mounts: [], detach: false, name: '', port: '8787', rest: [] };
  let i = 0;
  for (; i < args.length; i++) {
    const x = args[i];
    if (x === '-d') o.detach = true;
    else if (x === '--name') o.name = args[++i];
    else if (x === '-p') o.port = args[++i].split(':')[1];
    else if (x === '-e') { const [k, ...v] = args[++i].split('='); o.env[k] = v.join('='); }
    else if (x === '-v') o.mounts.push(args[++i]);
    else if (x === '--rm') { /* */ } else break;
  }
  o.image = args[i]; o.rest = args.slice(i + 1);
  return o;
}
function launch(o) {
  const vol = o.mounts.find((m) => m.split(':')[1] === '/data')?.split(':')[0];
  const data = vol ? `${F}/vol-${vol}` : `${F}/layer-${o.name}`; mkdirSync(data, { recursive: true });
  const map = (p) => p.replace('/data/', `${data}/`);
  let args = o.rest.length ? o.rest : ['serve', '--config', '/etc/steward/steward-serve.json'];
  for (const m of o.mounts) {
    const [src, dst] = m.split(':');
    if (dst === '/etc/steward/steward-serve.json') {
      const c = `${data}/.etc-steward-serve.json`; writeFileSync(c, readFileSync(src, 'utf8').replaceAll('/data/', `${data}/`));
      args = args.map((x) => (x === dst ? c : x));
    } else if (dst.startsWith('/app/agents/')) {
      copyFileSync(src, `${APP}/agents/${dst.slice('/app/agents/'.length)}`);
      args = args.map((x) => (x === dst ? `${APP}${dst.slice(4)}` : x));
    }
  }
  args = args.map((x) => (x === '/etc/steward/steward-serve.json' ? `${data}/.missing-config.json` : x));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', STEWARD_SERVE_HOST: '0.0.0.0', STEWARD_SERVE_PORT: o.port, ...o.env };
  return { argv: [process.execPath, `${APP}/dist/bin/steward.js`, ...args.map(map)], env, cwd: data, shown: o.rest.length ? o.rest : ['serve', '--config', '/etc/steward/steward-serve.json'] };
}
// a tiny init: forwards SIGTERM to the server, writes its exit code (what tini does in the image)
const INIT = `const {spawn}=require('node:child_process');const fs=require('node:fs');const [ef,...argv]=process.argv.slice(1);
const c=spawn(argv[0],argv.slice(1),{stdio:'inherit'});process.on('SIGTERM',()=>c.kill('SIGTERM'));
c.on('exit',(code,sig)=>{const n=code??(128+({SIGTERM:15,SIGKILL:9}[sig]||1));fs.writeFileSync(ef,String(n));process.exit(n)});`;
function startDetached(name, o) {
  const l = launch(o);
  const log = `${F}/${name}.log`; const fd = openSync(log, 'a');
  rmSync(`${F}/${name}.exit`, { force: true });
  const c = spawn(process.execPath, ['-e', INIT, `${F}/${name}.exit`, ...l.argv], { cwd: l.cwd, env: l.env, detached: true, stdio: ['ignore', fd, fd] });
  c.unref();
  save(name, { o, pid: c.pid, shown: l.shown });
}

switch (cmd) {
  case 'rm': for (const n of a.filter((x) => x !== '-f')) { if (existsSync(st(n))) { const s = load(n); if (s.pid && alive(s.pid)) process.kill(s.pid, 'SIGKILL'); rmSync(st(n)); } } break;
  case 'volume': if (a[0] === 'rm') for (const v of a.slice(1).filter((x) => x !== '-f')) rmSync(`${F}/vol-${v}`, { recursive: true, force: true }); else console.log(a[1]); break;
  case 'run': {
    const o = parseRun(a);
    if (o.detach) { startDetached(o.name, o); console.log('fakeid'); break; }
    const l = launch(o);
    const r = spawnSync(l.argv[0], l.argv.slice(1), { cwd: l.cwd, env: l.env, encoding: 'utf8', timeout: 30_000 });
    writeFileSync(`${F}/${o.name}.log`, r.stdout + r.stderr); save(o.name, { o, pid: 0, shown: l.shown });
    process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status ?? 1);
  }
  case 'start': startDetached(a[0], load(a[0]).o); console.log(a[0]); break;
  case 'stop': {
    const n = a[a.length - 1]; const t = Number(a[a.indexOf('-t') + 1] ?? 10); const s = load(n);
    if (alive(s.pid)) process.kill(s.pid, 'SIGTERM');
    const end = Date.now() + t * 1000;
    while (alive(s.pid) && Date.now() < end) spawnSync('sleep', ['0.1']);
    if (alive(s.pid)) { process.kill(s.pid, 'SIGKILL'); writeFileSync(`${F}/${n}.exit`, '137'); }
    console.log(n); break;
  }
  case 'inspect': {
    const f = a[a.indexOf('-f') + 1]; const n = a[a.length - 1];
    if (f.includes('ExitCode')) console.log(readFileSync(`${F}/${n}.exit`, 'utf8').trim());
    else if (f.includes('OOMKilled')) console.log('false');
    else console.log('sha256:fake'); break;
  }
  case 'logs': process.stdout.write(readFileSync(`${F}/${a[a.length - 1]}.log`, 'utf8')); break;
  case 'exec': { // only the process-tree probe: report what was launched (the image's real /proc is checked in CI)
    const s = load(a[0]); const shown = s.shown.join(' ');
    console.log(`pid1 1000 /usr/bin/tini -- node /app/dist/bin/steward.js ${shown}`); console.log(`child 1000 node /app/dist/bin/steward.js ${shown}`); break;
  }
  default: console.error(`fake docker: ${cmd} not faked`); process.exit(1);
}
