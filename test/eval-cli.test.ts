import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, junitXml, worstExit, xmlText, type ExitCode } from '../src/console/eval-cli.ts';
import type { EvalRunBody } from '../src/console/evals.ts';

/** Console phase 8, stage 8.1: the `steward-eval` CLI (Done-when 5, 6, 7, 8, 13, 14), driven through the real bin
 *  with `execFile` against a fake Console on port 0. */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(ROOT, 'bin', 'steward-eval.ts');
const KEY = 'stw_k7654321_' + 'Q'.repeat(40);

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
/** replies per suite (by the posted body's suite), each a queue; the last reply repeats */
let routes: Record<string, Reply[]> = {};
let hits: Record<string, number> = {};
let posted: Array<{ suite: string; raw: string; auth: string }> = [];
let server: Server;
let URL_BASE = '';
let dir = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'steward-eval-cli-'));
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let suite = '';
      try { suite = (JSON.parse(raw) as { suite: string }).suite; } catch { /* keep '' */ }
      posted.push({ suite, raw, auth: String(req.headers.authorization) });
      const q = routes[suite] ?? [{ status: 500 }];
      const n = hits[suite] ?? 0;
      hits[suite] = n + 1;
      const r = q[Math.min(n, q.length - 1)]!;
      res.writeHead(r.status, { 'content-type': 'application/json', ...(r.headers ?? {}) });
      res.end(r.body === undefined ? '' : JSON.stringify(r.body));
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  URL_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((ok) => { server.close(() => ok()); });
  rmSync(dir, { recursive: true, force: true });
});

const answer = (suite: string, verdict: 'pass' | 'fail' | 'none', extra: Record<string, unknown> = {}) => ({
  id: `run-${suite}`, suite, verdict, reasons: verdict === 'fail' ? ['pass rate 50% is below the minimum 90%', '1 case fails that passed on the baseline'] : [],
  passRate: 0.5, cases: 2, passed: 1, scoreMeans: {}, baseline: null, url: `${URL_BASE}/p/demo/evals/${suite}/runs/run-${suite}`, replayed: false, ...extra,
});

const run = (suite: string, cases: EvalRunBody['cases'] = [{ id: 'c1', pass: true }, { id: 'c2', pass: false, metric: 'exact match', detail: 'model said <b>&"\u0001bad\u001f' }]): EvalRunBody =>
  ({ runKey: `rk-${suite}-0001`, suite, agent: { id: 'support-agent', version: '7' }, cases });

function resultsFile(runs: EvalRunBody[] | unknown, name = `r-${Math.random().toString(36).slice(2)}.json`): string {
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(Array.isArray(runs) ? { stewardEvalResults: 1, runs } : runs));
  return p;
}

interface Run { code: number; stdout: string; stderr: string }
function cli(args: string[], env: Record<string, string> = {}, extraNodeArgs: string[] = []): Promise<Run> {
  const base: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', STEWARD_CONSOLE_URL: URL_BASE, STEWARD_CONSOLE_KEY: KEY };
  return new Promise((resolve) => {
    execFile(process.execPath, ['--import', 'tsx', ...extraNodeArgs, BIN, ...args], { cwd: ROOT, env: { ...base, ...env }, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (err, stdout, stderr) => {
      const code = err === null ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function reset(r: Record<string, Reply[]>): void { routes = r; hits = {}; posted = []; }
const noLeak = (r: Run) => {
  for (const s of [r.stdout, r.stderr]) {
    expect(s).not.toContain(KEY);
    expect(s).not.toContain(URL_BASE.replace('http://', ''));
    expect(s).not.toContain('model said');
  }
};

describe('worst exit order and XML text (unit)', () => {
  it('orders 4 > 3 > 2 > 1 > 5 > 0', () => {
    const cases: Array<[ExitCode[], ExitCode]> = [
      [[], 0], [[0, 5], 5], [[5, 1], 1], [[1, 2], 2], [[2, 1], 2], [[2, 3], 3], [[3, 4], 4], [[4, 0, 1, 2, 3, 5], 4], [[1, 0], 1],
    ];
    for (const [codes, want] of cases) expect(worstExit(codes)).toBe(want);
  });
  it('escapes XML specials and drops characters illegal in XML 1.0', () => {
    expect(xmlText('a<b>&"\'\u0000\u0001\u0008\u000b\u001f\t\n\r\ufffe\ud800z\u{1F600}')).toBe('a&lt;b&gt;&amp;&quot;&apos;\t\n\rz\u{1F600}');
  });
  it('JUnit: one testsuite per suite, failures with message and detail, none mode drops detail', () => {
    const body = { ...run('a'), cases: [{ id: 'c1', pass: true, traceId: 'a'.repeat(32), runId: 'b'.repeat(16) }, { id: 'c2', pass: false, metric: 'm<', detail: 'd&' }] };
    const x = junitXml([{ suite: 'a', body, exit: EXIT.GATE_FAILED }], 'full');
    expect(x).toContain('<testsuite name="a" tests="2" failures="1"');
    expect(x).toContain(`<property name="steward.traceId" value="${'a'.repeat(32)}"/>`);
    expect(x).toContain('<failure message="m&lt;">d&amp;</failure>');
    expect(junitXml([{ suite: 'a', body, exit: EXIT.GATE_FAILED }], 'none')).toContain('<failure message="m&lt;"/>');
  });
});

describe('steward-eval post through the bin (execFile)', () => {
  it('pass → 0; the post carries the key only as a bearer header; no URL or key in any output', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'pass') }] });
    const r = await cli(['post', resultsFile([run('a')])]);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain('a: gate passed');
    expect(r.stderr).toContain('failing cases: c2');
    expect(posted[0]!.auth).toBe(`Bearer ${KEY}`);
    noLeak(r);
  });

  it('gate failed → 1 with reasons; annotations only under GITHUB_ACTIONS=true', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'fail') }] });
    const off = await cli(['post', resultsFile([run('a')])]);
    expect(off.code).toBe(1);
    expect(off.stderr).toContain('gate FAILED');
    expect(off.stderr).toContain('pass rate 50% is below the minimum 90%');
    expect(off.stdout).not.toContain('::error');
    const on = await cli(['post', resultsFile([run('a')])], { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: 'c'.repeat(40) });
    expect(on.code).toBe(1);
    const ann = on.stdout.split('\n').filter((l) => l.startsWith('::error'));
    expect(ann).toEqual([
      "::error title=Eval gate failed::a: pass rate 50%25 is below the minimum 90%25", // GitHub's command escaping: % → %25
      '::error title=Eval gate failed::a: 1 case fails that passed on the baseline',
    ]);
    // the CI env filled git
    expect(JSON.parse(posted.at(-1)!.raw).git).toEqual({ sha: 'c'.repeat(40), ref: 'refs/heads/main' });
    noLeak(on);
  });

  it('no gate → 0', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'none') }] });
    const r = await cli(['post', resultsFile([run('a')])]);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain('no gate set');
  });

  it('Console 0.5.0 (catch-all 404) → 2, also with --allow-unreachable and the env switch (D20)', async () => {
    reset({ a: [{ status: 404, body: { code: 'NOT_FOUND', detail: 'no route POST /v1/evals' } }] });
    const f = resultsFile([run('a')]);
    for (const [args, env] of [[[], {}], [['--allow-unreachable'], {}], [[], { STEWARD_EVAL_ALLOW_UNREACHABLE: '1' }]] as Array<[string[], Record<string, string>]>) {
      const r = await cli(['post', f, ...args], env);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain('EVALS_UNSUPPORTED');
    }
    expect(hits.a).toBe(3); // never retried
  });

  it('503 on every attempt → 2 after 4 attempts; --allow-unreachable or STEWARD_EVAL_ALLOW_UNREACHABLE=1 → 0', async () => {
    reset({ a: [{ status: 503, headers: { 'retry-after': '0' } }] });
    const f = resultsFile([run('a')]);
    const r = await cli(['post', f]);
    expect(r.code).toBe(2);
    expect(hits.a).toBe(4);
    expect(new Set(posted.map((p) => p.raw)).size).toBe(1); // same bytes, same runKey
    expect((await cli(['post', f, '--allow-unreachable'])).code).toBe(0);
    const viaEnv = await cli(['post', f], { STEWARD_EVAL_ALLOW_UNREACHABLE: '1' });
    expect(viaEnv.code).toBe(0);
    expect(viaEnv.stderr).toContain('WARNING no verdict (UNREACHABLE)');
    noLeak(viaEnv);
  });

  it('422 mismatch → 2, not retried; a closed Console → 2', async () => {
    reset({ a: [{ status: 422, body: { code: 'EVAL_RUN_MISMATCH' } }] });
    const r = await cli(['post', resultsFile([run('a')])]);
    expect(r.code).toBe(2);
    expect(hits.a).toBe(1);
    const closed = await cli(['post', resultsFile([run('a')])], { STEWARD_CONSOLE_URL: 'http://127.0.0.1:9' });
    expect(closed.code).toBe(2);
    expect(closed.stderr).toContain('UNREACHABLE');
    expect(closed.stderr).not.toContain('127.0.0.1:9');
  }, 60_000);

  it('several suites: the worst code wins (fail + no verdict → 2; fail + no cases → 1)', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'fail') }], b: [{ status: 404, body: { code: 'NOT_FOUND' } }], c: [{ status: 201, body: answer('c', 'pass') }] });
    expect((await cli(['post', resultsFile([run('a'), run('b')])])).code).toBe(2);
    reset({ a: [{ status: 201, body: answer('a', 'fail') }] });
    const r = await cli(['post', resultsFile([run('a'), { ...run('e'), cases: [] }])]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('no cases');
    expect(posted.map((p) => p.suite)).toEqual(['a']);
  });

  it('usage errors → 4 and nothing posted: unreadable file, bad JSON, duplicate ids, bad args, bad URL (no value echoed), no key', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'pass') }] });
    expect((await cli(['post', join(dir, 'missing.json')])).code).toBe(4);
    expect((await cli(['post', resultsFile({ hello: 1 })])).code).toBe(4);
    const dup = await cli(['post', resultsFile([run('a', [{ id: 'x', pass: true }, { id: 'x', pass: false }])])]);
    expect(dup.code).toBe(4);
    expect(dup.stderr).toContain('unique');
    expect((await cli(['post'])).code).toBe(4);
    expect((await cli(['post', resultsFile([run('a')]), '--bogus'])).code).toBe(4);
    expect((await cli(['post', resultsFile([run('a')]), '--junit-detail', 'some'])).code).toBe(4);
    const badUrl = await cli(['post', resultsFile([run('a')])], { STEWARD_CONSOLE_URL: 'not a url secret-host' });
    expect(badUrl.code).toBe(4);
    expect(badUrl.stderr).toContain('invalid STEWARD_CONSOLE_URL');
    expect(badUrl.stderr).not.toContain('secret-host');
    const noKey = await cli(['post', resultsFile([run('a')])], { STEWARD_CONSOLE_KEY: '' });
    expect(noKey.code).toBe(4);
    expect(noKey.stderr).toContain('set STEWARD_CONSOLE_KEY');
    const keyEnv = await cli(['post', resultsFile([run('a')]), '--key-env', 'MY_EVAL_KEY'], { MY_EVAL_KEY: KEY, STEWARD_CONSOLE_KEY: '' });
    expect(keyEnv.code).toBe(0);
    expect(posted.length).toBe(1);
  });

  it('a results file with no runs → 5', async () => {
    reset({});
    expect((await cli(['post', resultsFile([])])).code).toBe(5);
    expect(posted).toHaveLength(0);
  });

  it('an uncaught error → 3 (INTERNAL_ERROR), never 1', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'fail') }] });
    const pre = join(dir, 'crash.mjs');
    writeFileSync(pre, "const o = Buffer.from; Buffer.from = function (...a) { if (typeof a[0] === 'string' && a[0].startsWith('{\"runKey\"')) throw new RangeError('boom ' + a[0]); return o.apply(Buffer, a); };\n");
    const r = await cli(['post', resultsFile([run('a')])], {}, ['--import', pre]);
    expect(r.code).toBe(3);
    expect(r.stderr).toContain('INTERNAL_ERROR (RangeError)');
    expect(r.stderr).not.toContain('boom');
  });

  it('--json - and --junit: a 4 MiB answer completes under a pipe; JSON on stdout has no url; file has it; JUnit is clean XML', async () => {
    const big = Object.fromEntries(Array.from({ length: 160_000 }, (_, i) => [`score-${String(i).padStart(7, '0')}`, 0.123456789]));
    reset({ a: [{ status: 201, body: answer('a', 'fail', { scoreMeans: big }) }] });
    const junit = join(dir, 'junit.xml');
    const r = await cli(['post', resultsFile([run('a')]), '--json', '-', '--junit', junit]);
    expect(r.code).toBe(1);
    expect(Buffer.byteLength(r.stdout)).toBeGreaterThan(4 * 1024 * 1024);
    const doc = JSON.parse(r.stdout) as { exitCode: number; runs: Array<{ answer: Record<string, unknown>; local: { failing: string[] } }> };
    expect(doc.exitCode).toBe(1);
    expect(doc.runs[0]!.answer.url).toBeUndefined();
    expect(doc.runs[0]!.local.failing).toEqual(['c2']);
    const xml = readFileSync(junit, 'utf8');
    // eslint-disable-next-line no-control-regex
    expect(xml).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    expect(xml).toContain('<failure message="exact match">model said &lt;b&gt;&amp;&quot;bad</failure>');
    const jf = join(dir, 'out.json');
    reset({ a: [{ status: 201, body: answer('a', 'pass') }] });
    expect((await cli(['post', resultsFile([run('a')]), '--json', jf])).code).toBe(0);
    expect((JSON.parse(readFileSync(jf, 'utf8')) as { runs: Array<{ answer: { url: string } }> }).runs[0]!.answer.url).toContain('/p/demo/evals/a/');
  }, 60_000);

  it('JUnit and --json come from the fitted, redacted body', async () => {
    const secret = 'sk-' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4';
    reset({ a: [{ status: 201, body: answer('a', 'fail') }] });
    const junit = join(dir, 'junit-red.xml');
    const r = await cli(['post', resultsFile([run('a', [{ id: 'c1', pass: true, detail: 'passing text' }, { id: 'c2', pass: false, metric: 'm', detail: `quoted ${secret}` }])]), '--junit', junit, '--json', '-']);
    expect(r.code).toBe(1);
    const xml = readFileSync(junit, 'utf8');
    expect(xml).not.toContain(secret);
    expect(xml).toContain('[REDACTED:');
    expect(xml).not.toContain('passing text');
    expect(r.stdout).not.toContain(secret);
    expect(posted[0]!.raw).not.toContain(secret);
  });
});

describe('code review (8.1) through the bin', () => {
  it('R8 an asynchronous uncaught error → 3 (INTERNAL_ERROR), never 1', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'pass') }] });
    const pre = join(dir, 'async-crash.mjs');
    writeFileSync(pre, "setTimeout(() => { throw new TypeError('async boom secret'); }, 500);\n");
    const r = await cli(['post', resultsFile([run('a')])], {}, ['--import', pre]);
    expect(r.code).toBe(3);
    expect(r.stderr).toContain('INTERNAL_ERROR (TypeError)');
    expect(r.stderr).not.toContain('async boom');
    const pre2 = join(dir, 'async-reject.mjs');
    writeFileSync(pre2, "setTimeout(() => { Promise.reject(new RangeError('rejected secret')); }, 500);\n");
    const r2 = await cli(['post', resultsFile([run('a')])], {}, ['--import', pre2]);
    expect(r2.code).toBe(3);
    expect(r2.stderr).not.toContain('rejected secret');
  });

  it('R9 a run refused for its suite name never prints that name (stderr or --json)', async () => {
    reset({});
    const secret = 'sk-' + 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
    const r = await cli(['post', resultsFile([{ ...run('a'), suite: secret }]), '--json', '-']);
    expect(r.code).toBe(4);
    expect(r.stderr + r.stdout).not.toContain(secret);
    expect(r.stderr).toContain('runs[0]');
    expect(posted).toHaveLength(0);
  });

  it('R10 null parts in the results file → 4 (not an internal error)', async () => {
    reset({});
    for (const bad of [{ ...run('a'), git: null }, { ...run('a'), cases: [null] }, { ...run('a'), agent: null }]) {
      const r = await cli(['post', resultsFile([bad])]);
      expect(r.code).toBe(4);
    }
    expect(posted).toHaveLength(0);
  });

  it('R11 the no-agent warning comes before the post (D26)', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'pass') }] });
    const { agent: _a, ...noAgent } = run('a');
    const r = await cli(['post', resultsFile([noAgent])]);
    expect(r.code).toBe(0);
    const w = r.stderr.indexOf('carry no agent');
    expect(w).toBeGreaterThanOrEqual(0);
    expect(w).toBeLessThan(r.stderr.indexOf('gate passed'));
  });

  it('R12 server text cannot forge a workflow command or a log line (CR/LF and controls stripped)', async () => {
    reset({ a: [{ status: 201, body: answer('a', 'fail', { reasons: ['real reason\n::error::forged\r\n::add-mask::x\u001b[31m'], baseline: { runId: 'b1\n::warning::forged', passRate: 1 } }) }] });
    const r = await cli(['post', resultsFile([run('a')])], { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' });
    expect(r.code).toBe(1);
    for (const line of (r.stderr + r.stdout).split('\n')) {
      expect(line.startsWith('::error::forged')).toBe(false);
      expect(line.startsWith('::add-mask')).toBe(false);
      expect(line.startsWith('::warning::forged')).toBe(false);
    }
    expect(r.stderr).not.toContain('\u001b');
  });

  it('C1 --allow-unreachable never covers 401, 403 or 422 (exit 2)', async () => {
    for (const [status, code] of [[401, 'KEY_INVALID'], [403, 'KEY_SCOPE'], [422, 'EVAL_RUN_MISMATCH']] as Array<[number, string]>) {
      reset({ a: [{ status, body: { code } }] });
      const r = await cli(['post', resultsFile([run('a')]), '--allow-unreachable']);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(code);
      expect(hits.a).toBe(1);
    }
  });

  it('R13 an async error DURING the run keeps exit 3 even when the gate then passes or fails', async () => {
    // the error fires while the post is in flight (fetch delayed 300 ms), before runEvalCli resolves
    const mid = (kind: 'throw' | 'reject') => {
      const p = join(dir, `mid-${kind}.mjs`);
      const fire = kind === 'throw' ? "throw new TypeError('mid-run secret')" : "Promise.reject(new RangeError('mid-run secret'))";
      writeFileSync(p, `const f = globalThis.fetch;\nglobalThis.fetch = (...a) => { setImmediate(() => { ${fire}; }); return new Promise((r) => setTimeout(r, 300)).then(() => f(...a)); };\n`);
      return p;
    };
    for (const kind of ['throw', 'reject'] as const) {
      for (const verdict of ['pass', 'fail'] as const) {
        reset({ a: [{ status: 201, body: answer('a', verdict) }] });
        const r = await cli(['post', resultsFile([run('a')])], {}, ['--import', mid(kind)]);
        expect(hits.a).toBe(1); // the run itself completed
        expect(r.code).toBe(3);
        expect(r.stderr).toContain('INTERNAL_ERROR');
        expect(r.stderr).not.toContain('mid-run secret');
      }
    }
  });

  it('R13 an async error after a usage error never lowers exit 4 to 3 (4 > 3)', async () => {
    reset({});
    const p = join(dir, 'late-throw.mjs');
    writeFileSync(p, "setTimeout(() => { throw new TypeError('late'); }, 300);\n");
    const r = await cli(['post', join(dir, 'missing.json')], {}, ['--import', p]);
    expect(r.stderr).toContain('INTERNAL_ERROR');
    expect(r.code).toBe(4);
  });
});
