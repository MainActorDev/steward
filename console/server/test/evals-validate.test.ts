/** `POST /v1/evals` body validation (phase-8 plan D1, D9; §13 items 2 and 8 at the unit level): the 8.1 contract body
 *  passes byte for byte; identifiers refused with path (+ class for secrets, never the value); unknown fields refused
 *  by position; the 1,000-case cap exact; free text sanitised, redacted and capped. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGENT_ALIAS_RE, AGENT_ID_RE, RUN_KEY_RE, SCORE_NAME_RE, SUITE_RE, TRACE_PROJECT_RE, validateRun } from '../src/evals/validate.ts';
import * as sdkEval from '../../../src/eval.ts';
import * as sdkEvals from '../../../src/console/evals.ts';
import * as sdkAgents from '../../../src/console/agents.ts';
import { HttpProblem } from '../src/http/problem.ts';

const POST = JSON.parse(readFileSync(fileURLToPath(new URL('../../../contracts/evals/v1/post.json', import.meta.url)), 'utf8'));
const base = (): Record<string, unknown> => ({ runKey: 'run-key-0001', suite: 's1', cases: [{ id: 'c1', pass: true }] });
// planted at runtime (push protection, pitfall): a GitHub token shape
const SECRET = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_');

function refusal(body: unknown): { status: number; body: Record<string, unknown> } {
  try { validateRun(body); } catch (e) {
    if (e instanceof HttpProblem) return { status: e.status, body: e.body as unknown as Record<string, unknown> };
    throw e;
  }
  throw new Error('accepted');
}

describe('validateRun', () => {
  it('the D1 patterns equal the SDK\'s (8.1) — the route restates them because it may import only subpath exports (E13)', () => {
    expect(String(SUITE_RE)).toBe(String(sdkEval.EVAL_SUITE_RE));
    expect(String(RUN_KEY_RE)).toBe(String(sdkEval.EVAL_RUN_KEY_RE));
    expect(String(AGENT_ID_RE)).toBe(String(sdkAgents.AGENT_ID_RE));
    expect(String(AGENT_ALIAS_RE)).toBe(String(sdkAgents.AGENT_ALIAS_RE));
    expect(String(SCORE_NAME_RE)).toBe(String(sdkEvals.EVAL_SCORE_NAME_RE));
    expect(String(TRACE_PROJECT_RE)).toBe(String(sdkEvals.EVAL_TRACE_PROJECT_RE));
  });

  it('the 8.1 contract post.json is accepted as is', () => {
    const v = validateRun(POST);
    expect(v).toMatchObject({ runKey: POST.runKey, suite: POST.suite, gitRef: 'refs/pull/12/merge', agentId: 'support-agent', agentVersion: '7', agentAlias: 'prod', traceProject: 'support-evals' });
    expect(v.cases).toHaveLength(POST.cases.length);
  });

  it('1,000 cases pass; 1,001 → 400 EVAL_INVALID at cases; 0 cases → 400 EVAL_INVALID (not the SDK\'s exit-5 code)', () => {
    const many = (n: number) => ({ ...base(), cases: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, pass: true })) });
    expect(validateRun(many(1000)).cases).toHaveLength(1000);
    expect(refusal(many(1001))).toMatchObject({ status: 400, body: { code: 'EVAL_INVALID', path: 'cases' } });
    expect(refusal(many(0))).toMatchObject({ status: 400, body: { code: 'EVAL_INVALID', path: 'cases' } });
  });

  it('identifiers: U+0000 / a lone surrogate / a bad pattern / a duplicate case id → EVAL_INVALID with the path', () => {
    expect(refusal({ ...base(), suite: 'a\u0000b' }).body).toMatchObject({ code: 'EVAL_INVALID', path: 'suite' });
    expect(refusal({ ...base(), cases: [{ id: 'x\uD800', pass: true }] }).body).toMatchObject({ code: 'EVAL_INVALID', path: 'cases[0].id' });
    expect(refusal({ ...base(), runKey: 'short' }).body).toMatchObject({ code: 'EVAL_INVALID', path: 'runKey' });
    expect(refusal({ ...base(), cases: [{ id: 'a', pass: true }, { id: 'a', pass: false }] }).body).toMatchObject({ code: 'EVAL_INVALID', path: 'cases[1].id' });
    expect(refusal({ ...base(), cases: [{ id: 'a', pass: true, scores: { exact: 1.5 } }] }).body).toMatchObject({ code: 'EVAL_INVALID', path: 'cases[0].scores.exact' });
  });

  it('D9: a secret in an identifier → EVAL_SECRET with path and class, never the value', () => {
    for (const body of [{ ...base(), cases: [{ id: `case ${SECRET}`, pass: true }] }, { ...base(), git: { sha: 'abcdef1', ref: `refs/heads/${SECRET}` } }]) {
      const r = refusal(body);
      expect(r).toMatchObject({ status: 400, body: { code: 'EVAL_SECRET' } });
      expect(String(r.body['path'])).toMatch(/^(cases\[0\]\.id|git\.ref)$/);
      expect(JSON.stringify(r.body)).not.toContain(SECRET);
      expect(JSON.stringify(r.body)).not.toContain('a1B2c3D4');
    }
  });

  it('unknown fields are refused by position, their names never echoed', () => {
    const r = refusal({ ...base(), cases: [{ id: 'a', pass: true, 'SECRET-NAME-P8': 1 }] });
    expect(r.body).toMatchObject({ code: 'EVAL_INVALID', path: 'cases[0]' });
    expect(JSON.stringify(r.body)).not.toContain('SECRET-NAME-P8');
    expect(refusal({ ...base(), extra: 1 }).body).toMatchObject({ path: '' });
    expect(refusal({ ...base(), git: { sha: 'abcdef1', branch: 'x' } }).body).toMatchObject({ path: 'git' });
  });

  it('free text: U+0000 → U+FFFD, secrets redacted, over the cap → EVAL_INVALID; the counts come back', () => {
    const v = validateRun({ ...base(), cases: [{ id: 'a', pass: false, metric: 'm\u0000', detail: `judge said ${SECRET} \uDC00` }] });
    expect(v.cases[0]!.metric).toBe('m\uFFFD');
    expect(v.cases[0]!.detail).not.toContain(SECRET);
    expect(v.cases[0]!.detail).toMatch(/^judge said .+ \uFFFD$/);
    expect(v.sanitised).toBe(2);
    expect(v.redactions).toBe(1);
    expect(refusal({ ...base(), cases: [{ id: 'a', pass: false, detail: 'x'.repeat(1001) }] }).body).toMatchObject({ code: 'EVAL_INVALID', path: 'cases[0].detail' });
    expect(validateRun({ ...base(), cases: [{ id: 'a', pass: false, detail: '😀'.repeat(1000) }] }).cases[0]!.detail).toHaveLength(2000);
    expect(refusal({ ...base(), cases: [{ id: 'a', pass: false, metric: 'm'.repeat(201) }] }).body).toMatchObject({ path: 'cases[0].metric' });
  });

  it('a non-object body → EVAL_INVALID at the root', () => {
    for (const b of [null, [], 'x', 3]) expect(refusal(b).body).toMatchObject({ code: 'EVAL_INVALID', path: '' });
  });
});
