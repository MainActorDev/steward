/** Console phase 8, stage 8.1: the eval-run wire contract is ONE module, `src/console/eval-contract.ts`, published as
 *  the subpath `@mainactordev/steward/console/eval-contract` for the Console's `POST /v1/evals` route (E13: the server
 *  reaches the SDK only through subpath exports). Its module graph must stay free of the loop, providers, telemetry,
 *  `node:` builtins and packages, and it must load under plain `node` type stripping (no tsx), like `redact.ts`. */

import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as viaSubpath from '@mainactordev/steward/console/eval-contract';
import * as evals from '../src/console/evals.ts';
import * as agents from '../src/console/agents.ts';
import * as harness from '../src/eval.ts';
import * as index from '../src/index.ts';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONTRACT = join(ROOT, 'src', 'console', 'eval-contract.ts');

/** Every module specifier a file imports or re-exports (static and dynamic). */
function specifiers(file: string): string[] {
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const out: string[] = [];
  for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
  for (const m of src.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) out.push(m[1]!);
  for (const m of src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]!);
  return out;
}

describe('eval contract subpath (one source of truth, loop-free)', () => {
  it('package.json exports ./console/eval-contract next to the other server-facing subpaths', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./console/eval-contract']).toBe('./src/console/eval-contract.ts');
    expect(pkg.exports['./console/redact']).toBe('./src/console/redact.ts');
  });

  it('the subpath, evals.ts, eval.ts, agents.ts and the package index share the same objects', () => {
    for (const k of ['checkRunBody', 'EvalLocalError', 'EVAL_BODY_MAX_BYTES', 'EVAL_MAX_CASES', 'EVAL_MAX_SCORES', 'EVAL_CASE_ID_MAX', 'EVAL_METRIC_MAX', 'EVAL_DETAIL_MAX', 'EVAL_GIT_REF_MAX', 'EVAL_AGENT_VERSION_MAX', 'EVAL_SCORE_NAME_RE', 'EVAL_TRACE_PROJECT_RE', 'sanitizeFreeText', 'cutText', 'safeSuiteLabel'] as const) {
      expect(evals[k], k).toBe(viaSubpath[k]);
    }
    expect(harness.EVAL_SUITE_RE).toBe(viaSubpath.EVAL_SUITE_RE);
    expect(harness.EVAL_RUN_KEY_RE).toBe(viaSubpath.EVAL_RUN_KEY_RE);
    expect(agents.AGENT_ID_RE).toBe(viaSubpath.AGENT_ID_RE);
    expect(agents.AGENT_ALIAS_RE).toBe(viaSubpath.AGENT_ALIAS_RE);
    expect(index.checkRunBody).toBe(viaSubpath.checkRunBody);
    expect(index.EvalLocalError).toBe(viaSubpath.EvalLocalError);
    expect(index.EVAL_BODY_MAX_BYTES).toBe(1_048_576);
  });

  it('its module graph is itself + redact.ts only: no loop, provider, telemetry, node: builtin or package', () => {
    const seen = new Set<string>();
    const bad: string[] = [];
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of specifiers(file)) {
        if (!spec.startsWith('.')) { bad.push(`${relative(ROOT, file)} imports ${spec}`); continue; }
        walk(resolve(dirname(file), spec));
      }
    };
    walk(CONTRACT);
    expect(bad).toEqual([]);
    expect([...seen].map((f) => relative(ROOT, f)).sort()).toEqual(['src/console/eval-contract.ts', 'src/console/redact.ts']);
    // the specifier scan itself finds imports (guards against a scan that silently matches nothing)
    expect(specifiers(join(ROOT, 'src', 'console', 'evals.ts'))).toContain('./eval-contract.ts');
  });

  it('plain node (no tsx) imports it and checks a body; refusals name the path, never the value', async () => {
    const env = { ...process.env };
    delete env['NODE_OPTIONS'];
    const script = `
      const m = await import(${JSON.stringify(pathToFileURL(CONTRACT).href)});
      const ok = { runKey: 'rk-00000001', suite: 'support', cases: [{ id: 'c1', pass: true, scores: { exact: 1 } }] };
      m.checkRunBody(ok);
      const key = ['sk', 'a1B2c3D4e5F6g7H8i9J0kLmN'].join('-');
      const out = [];
      for (const b of [{ ...ok, cases: [{ id: 'c ' + key, pass: true }] }, { ...ok, cases: [{ id: 'c1', pass: true }, { id: 'c1', pass: false }] }, { ...ok, cases: [] }]) {
        try { m.checkRunBody(b); out.push('accepted'); } catch (e) { out.push([e.name, e.code, e.path, e.message.includes(key)]); }
      }
      console.log(JSON.stringify(out));`;
    const { stdout } = await run(process.execPath, ['--input-type=module', '--no-warnings', '-e', script], { env, timeout: 15_000 });
    expect(JSON.parse(stdout.trim())).toEqual([
      ['EvalLocalError', 'EVAL_SECRET', 'cases[0].id', false],
      ['EvalLocalError', 'EVAL_DUPLICATE_CASE', 'cases[1].id', false],
      ['EvalLocalError', 'EVAL_NO_CASES', 'cases', false],
    ]);
  });
});
