// p4 — the CI command's exit codes and retry behaviour, run as real child processes against a node:http stub of the
// 8.2 route (answers modelled on §6.3; the 404 body is the released 0.5.0 catch-all captured by p3). Also: does a
// large --json answer survive a pipe with process.exit() vs process.exitCode?
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./p4-cli-proto.mjs', import.meta.url));
const out = (...a) => console.log(...a);
out(`node ${process.version}`);
const dir = mkdtempSync(join(tmpdir(), 'p8p4-'));
const results = join(dir, 'r.json'), empty = join(dir, 'e.json'), broken = join(dir, 'b.json');
writeFileSync(results, JSON.stringify({ runKey: 'rk-1', suite: 'smoke', cases: [{ id: 'c1', pass: true }] }));
writeFileSync(empty, JSON.stringify({ runKey: 'rk-2', suite: 'smoke', cases: [] }));
writeFileSync(broken, '{"runKey": ');

let mode = 'pass'; const seen = [];
const srv = createServer((req, res) => {
  let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    seen.push(JSON.parse(b).runKey);
    const send = (s, o, h = {}) => { res.writeHead(s, { 'content-type': s >= 400 ? 'application/problem+json' : 'application/json', ...h }); res.end(JSON.stringify(o)); };
    if (mode === 'pass') return send(201, { id: 'r1', verdict: 'pass', reasons: [] });
    if (mode === 'fail') return send(201, { id: 'r1', verdict: 'fail', reasons: ['pass rate 0.82 < 0.90', '3 cases newly failing vs prod (v7) run r0'] });
    if (mode === 'none') return send(201, { id: 'r1', verdict: 'none', reasons: [] });
    if (mode === 'released404') return send(404, { type: 'about:blank', title: 'Not Found', status: 404, code: 'NOT_FOUND', detail: 'no route POST /v1/evals', requestId: 'x' });
    if (mode === '503then') { if (seen.length < 3) return send(503, { code: 'DB_BUSY' }, { 'retry-after': '1' }); return send(200, { id: 'r1', verdict: 'pass', replayed: true, reasons: [] }); }
    if (mode === '503always') return send(503, { code: 'DB_BUSY' }, { 'retry-after': '0' });
    if (mode === 'mismatch') return send(422, { code: 'EVAL_RUN_MISMATCH' });
    if (mode === 'key') return send(401, { code: 'KEY_INVALID' });
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${srv.address().port}`;

function run(args, env = {}) {
  return new Promise((res) => {
    const ch = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let so = 0, se = ''; ch.stdout.on('data', (d) => (so += d.length)); ch.stderr.on('data', (d) => (se += d));
    ch.on('close', (code) => res({ code, stdoutBytes: so, stderr: se.trim() }));
  });
}
out('\nexit codes (one real child process each):');
for (const [label, m, args] of [
  ['gate passed', 'pass', [URL_, results]], ['gate failed', 'fail', [URL_, results]], ['no gate on the suite', 'none', [URL_, results]],
  ['released 0.5.0 (catch-all 404)', 'released404', [URL_, results]], ['503 twice then ok (retry)', '503then', [URL_, results]],
  ['503 on every attempt', '503always', [URL_, results]], ['503 every attempt + --allow-unreachable', '503always', [URL_, results, '--allow-unreachable']],
  ['Console unreachable (closed port)', 'pass', ['http://127.0.0.1:9', results]], ['unreachable + --allow-unreachable', 'pass', ['http://127.0.0.1:9', results, '--allow-unreachable']],
  ['same runKey, other body (422)', 'mismatch', [URL_, results]], ['revoked key (401)', 'key', [URL_, results]],
  ['released 404 + --allow-unreachable (must NOT pass)', 'released404', [URL_, results, '--allow-unreachable']],
  ['results file has no cases', 'pass', [URL_, empty]], ['results file unreadable', 'pass', [URL_, broken]],
]) {
  mode = m; seen.length = 0;
  const r = await run(args);
  const keys = [...new Set(seen)];
  out(`  ${label.padEnd(50)} exit ${r.code} | attempts ${seen.length}, runKeys ${JSON.stringify(keys)} | ${r.stderr}`);
}
out('\na 4 MiB --json answer to a pipe, gate failed:');
mode = 'fail';
for (const style of ['exitCode', 'exit']) {
  const r = await run([URL_, results, '--json'], { PAD_BYTES: String(4 * 1048576), EXIT_STYLE: style });
  out(`  ${style === 'exit' ? 'process.exit(1) right after write (break)' : 'process.exitCode = 1 (planned)'}: exit ${r.code}, stdout bytes read ${r.stdoutBytes} (expected > ${4 * 1048576})`);
}
srv.close();
