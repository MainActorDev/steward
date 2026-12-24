/** `POST /v1/evals` body validation (phase-8 plan D1, D9; §13 items 2 and 8 at the unit level): the 8.1 contract body
 *  passes byte for byte; identifiers refused with path (+ class for secrets, never the value); unknown fields refused
 *  by position; the 1,000-case cap exact; free text sanitised, redacted and capped. The identifier rules come from the
 *  SDK's `console/eval-contract` subpath (one source of truth); the parity block proves the route refuses exactly
 *  what the SDK refuses (same code class and path) and accepts what it accepts, on p5's worst cases. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkRunBody, EvalLocalError } from '@mainactordev/steward/console/eval-contract';
import { validateRun } from '../src/evals/validate.ts';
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

// ── parity with the SDK contract on p5's worst cases ─────────────────────────────────────────────────────────────
const EMOJI = '\u{1F600}';
/** p5's worst case without text: 1,000 cases, 128-code-point 4-byte ids, 8 scores with 32-char names, trace + run ids,
 *  every envelope field at its limit */
function worst(): Record<string, unknown> {
  const scores = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i).padStart(32, 'x'), 0.12345678901234568]));
  return {
    runKey: 'r'.repeat(64), suite: 's'.repeat(128), git: { sha: 'a'.repeat(40), ref: EMOJI.repeat(200) },
    agent: { id: 'a'.repeat(128), version: EMOJI.repeat(128), alias: 'a'.repeat(32) },
    startedAt: '2026-12-23T10:00:00.000Z', endedAt: '2026-12-23T10:00:05.000Z',
    cases: Array.from({ length: 1000 }, (_, i) => ({ id: EMOJI.repeat(124) + String(i).padStart(4, '0'), pass: i % 2 === 0, scores, traceId: 'ab'.repeat(16), runId: 'cd'.repeat(8) })),
  };
}
type Mut = (b: Record<string, any>) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
const VARIANTS: [string, Mut][] = [
  ['as is', () => undefined],
  ['1,001 cases', (b) => { b.cases.push({ ...b.cases[0], id: 'extra' }); }],
  ['no cases', (b) => { b.cases = []; }],
  ['a 129-code-point case id', (b) => { b.cases[3].id = EMOJI.repeat(129); }],
  ['a duplicate case id', (b) => { b.cases[5].id = b.cases[4].id; }],
  ['9 scores', (b) => { b.cases[7].scores = { ...b.cases[7].scores, extra: 1 }; }],
  ['a score above 1', (b) => { b.cases[8].scores = { exact: 1.0000001 }; }],
  ['a negative score', (b) => { b.cases[8].scores = { exact: -0 - 1e-9 }; }],
  ['a bad score name', (b) => { b.cases[8].scores = { Exact: 1 }; }],
  ['a 33-char score name', (b) => { b.cases[8].scores = { ['x'.repeat(33)]: 1 }; }],
  ['U+0000 in a case id', (b) => { b.cases[9].id = 'a\u0000b'; }],
  ['a lone surrogate in the ref', (b) => { b.git.ref = 'refs/\uD800'; }],
  ['a 201-code-point ref', (b) => { b.git.ref = EMOJI.repeat(201); }],
  ['a 129-code-point version', (b) => { b.agent.version = EMOJI.repeat(129); }],
  ['a 65-char runKey', (b) => { b.runKey = 'r'.repeat(65); }],
  ['a 7-char runKey', (b) => { b.runKey = 'r'.repeat(7); }],
  ['a 129-char suite', (b) => { b.suite = 's'.repeat(129); }],
  ['an upper-case suite', (b) => { b.suite = 'Smoke'; }],
  ['a 6-hex sha', (b) => { b.git.sha = 'abcdef'; }],
  ['an upper-case trace id', (b) => { b.cases[1].traceId = 'AB'.repeat(16); }],
  ['a 15-hex run id', (b) => { b.cases[1].runId = 'c'.repeat(15); }],
  ['a bad alias', (b) => { b.agent.alias = '1prod'; }],
  ['a bad trace project', (b) => { b.traceProject = 'Other_Project'; }],
  ['an unreadable time', (b) => { b.startedAt = 'yesterday'; }],
  ['pass not a boolean', (b) => { b.cases[2].pass = 'true'; }],
  ['a secret in a case id', (b) => { b.cases[2].id = `case ${SECRET}`; }],
  ['a secret in the ref', (b) => { b.git.ref = `refs/heads/${SECRET}`; }],
];

describe('the route refuses exactly what the SDK contract refuses (p5 worst cases)', () => {
  it('p5\'s worst case body is under 1 MiB and accepted by both', () => {
    const b = worst();
    expect(Buffer.byteLength(JSON.stringify(b))).toBeLessThan(1_048_576);
    expect(() => checkRunBody(b as never)).not.toThrow();
    expect(validateRun(b).cases).toHaveLength(1000);
  });

  for (const [name, mut] of VARIANTS) {
    it(`${name}: same outcome, code class and path`, () => {
      const b = worst();
      mut(b);
      let sdk: { code: string; path: string } | null = null;
      try { checkRunBody(structuredClone(b) as never); } catch (e) {
        if (!(e instanceof EvalLocalError)) throw e;
        sdk = { code: e.code === 'EVAL_SECRET' ? 'EVAL_SECRET' : 'EVAL_INVALID', path: e.path ?? '' };
      }
      let server: { code: string; path: string } | null = null;
      try { validateRun(structuredClone(b)); } catch (e) {
        if (!(e instanceof HttpProblem)) throw e;
        const body = e.body as unknown as { code: string; path: string };
        server = { code: body.code, path: body.path };
      }
      expect(server).toEqual(sdk);
      if (name !== 'as is') expect(server, 'the variant must be refused').not.toBeNull();
    });
  }
});
