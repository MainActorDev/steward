/** The eval-run wire contract (Console phase 8, D1, D9): the identifier patterns, the D1 limits, the body types and
 *  `checkRunBody`, in ONE place for both sides — the SDK's fit step, reporter and CLI (`./evals.ts`) and the Console's
 *  `POST /v1/evals` route, which imports it as `@mainactordev/steward/console/eval-contract` (E13: the server reaches
 *  the SDK only through subpath exports).
 *
 *  Rules for this file (enforced by test/console-eval-contract.test.ts):
 *  - no imports but `./redact.ts` (itself import-free): no loop, providers, telemetry, `node:` builtins or packages;
 *  - erasable TypeScript only (no enum, namespace or parameter property): the Console may load it under plain
 *    `node` type stripping, like `./redact.ts`;
 *  - error messages name the path and the rule, never the value (the value may be a secret or case text). */

import { findBuiltins } from './redact.ts';

/** Suite names (`^[a-z0-9][a-z0-9._-]{0,127}$`) and run keys (`^[A-Za-z0-9._:-]{8,64}$`). */
export const EVAL_SUITE_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const EVAL_RUN_KEY_RE = /^[A-Za-z0-9._:-]{8,64}$/;
/** Agent ids and aliases (phase 7; the agent loader checks the same patterns) */
export const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const AGENT_ALIAS_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** `/v1` body limit (E32): the reporter never sends more (Console 0.5.0 answers 413 before routing, D20). */
export const EVAL_BODY_MAX_BYTES = 1_048_576;
export const EVAL_MAX_CASES = 1_000;
export const EVAL_MAX_SCORES = 8;
export const EVAL_CASE_ID_MAX = 128;
export const EVAL_METRIC_MAX = 200;
export const EVAL_DETAIL_MAX = 1_000;
export const EVAL_GIT_REF_MAX = 200;
export const EVAL_AGENT_VERSION_MAX = 128;
export const EVAL_SCORE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
export const EVAL_TRACE_PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const EVAL_GIT_SHA_RE = /^[0-9a-f]{7,64}$/i;
export const EVAL_TRACE_ID_RE = /^[0-9a-f]{32}$/;
export const EVAL_RUN_ID_RE = /^[0-9a-f]{16}$/;
const SHA_RE = EVAL_GIT_SHA_RE;
const TRACE_ID_RE = EVAL_TRACE_ID_RE;
const SPAN_ID_RE = EVAL_RUN_ID_RE;

/** One case on the wire (D1). */
export interface EvalCaseBody {
  id: string;
  pass: boolean;
  scores?: Record<string, number>;
  traceId?: string;
  runId?: string;
  metric?: string;
  detail?: string;
}

/** The `POST /v1/evals` body (D1): one eval run of one suite. */
export interface EvalRunBody {
  runKey: string;
  suite: string;
  git?: { sha: string; ref?: string };
  agent?: { id: string; version?: string; alias?: string };
  traceProject?: string;
  startedAt?: string;
  endedAt?: string;
  cases: EvalCaseBody[];
}

/** Local refusal codes. `EVAL_INVALID` / `EVAL_SECRET` / `EVAL_DUPLICATE_CASE` / `EVAL_TOO_LARGE` are usage errors
 *  (the CLI's exit 4); `EVAL_NO_CASES` is exit 5. */
export type EvalLocalCode = 'EVAL_INVALID' | 'EVAL_SECRET' | 'EVAL_DUPLICATE_CASE' | 'EVAL_TOO_LARGE' | 'EVAL_NO_CASES';

export class EvalLocalError extends Error {
  readonly code: EvalLocalCode;
  /** where in the body the rule failed (`cases[17].id`); never the value */
  declare readonly path?: string;
  constructor(code: EvalLocalCode, message: string, path?: string) {
    super(message);
    this.name = 'EvalLocalError';
    this.code = code;
    if (path !== undefined) this.path = path;
  }
}

const codePoints = (s: string): number => {
  let n = 0;
  for (const _ of s) n += 1;
  return n;
};

/** U+0000 or a lone surrogate (an identifier holding one is refused, D1). */
function hasPoison(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 0) return true;
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return true;
      i += 1;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

/** Free text: U+0000 and lone surrogates → U+FFFD (D1: sanitise free text, refuse identifiers). */
export function sanitizeFreeText(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 0) { out += '\uFFFD'; continue; }
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { out += s[i]! + s[i + 1]!; i += 1; continue; }
      out += '\uFFFD';
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) { out += '\uFFFD'; continue; }
    out += s[i]!;
  }
  return out;
}

/** Cut to at most `max` code points, ending in "…" when cut. */
export function cutText(s: string, max: number): string {
  if (max <= 0) return '';
  if (codePoints(s) <= max) return s;
  const cps = Array.from(s);
  return `${cps.slice(0, max - 1).join('')}…`;
}

function ident(path: string, v: unknown, test: (s: string) => boolean, rule: string): string {
  if (typeof v !== 'string') throw new EvalLocalError('EVAL_INVALID', `${path} must be a string`, path);
  if (hasPoison(v)) throw new EvalLocalError('EVAL_INVALID', `${path} holds U+0000 or a lone surrogate`, path);
  if (!test(v)) throw new EvalLocalError('EVAL_INVALID', `${path} must be ${rule}`, path);
  const m = findBuiltins(v)[0];
  if (m !== undefined) throw new EvalLocalError('EVAL_SECRET', `${path} looks like a secret (${m.cls}); identifiers must not hold secrets`, path);
  return v;
}

const re = (r: RegExp) => (s: string) => r.test(s);
const lenRange = (min: number, max: number) => (s: string) => { const n = codePoints(s); return n >= min && n <= max; };

/** Check one body against the D1 limits (identifiers strict; free text is the fit step's job). Throws
 *  `EvalLocalError`. Exported so a results file read back from disk is checked by the same code. */
export function checkRunBody(b: EvalRunBody, at = ''): void {
  const p = (s: string) => (at ? `${at}.${s}` : s);
  if (typeof b !== 'object' || b === null) throw new EvalLocalError('EVAL_INVALID', `${at || 'run'} must be an object`, at);
  ident(p('runKey'), b.runKey, re(EVAL_RUN_KEY_RE), `${EVAL_RUN_KEY_RE}`);
  ident(p('suite'), b.suite, re(EVAL_SUITE_RE), `${EVAL_SUITE_RE}`);
  if (b.git !== undefined) {
    if (typeof b.git !== 'object' || b.git === null || Array.isArray(b.git)) throw new EvalLocalError('EVAL_INVALID', `${p('git')} must be an object`, p('git'));
    ident(p('git.sha'), b.git.sha, re(SHA_RE), '7–64 hex characters');
    if (b.git.ref !== undefined) ident(p('git.ref'), b.git.ref, lenRange(1, EVAL_GIT_REF_MAX), `1–${EVAL_GIT_REF_MAX} code points`);
  }
  if (b.agent !== undefined) {
    if (typeof b.agent !== 'object' || b.agent === null || Array.isArray(b.agent)) throw new EvalLocalError('EVAL_INVALID', `${p('agent')} must be an object`, p('agent'));
    ident(p('agent.id'), b.agent.id, re(AGENT_ID_RE), `${AGENT_ID_RE}`);
    if (b.agent.version !== undefined) ident(p('agent.version'), b.agent.version, lenRange(1, EVAL_AGENT_VERSION_MAX), `1–${EVAL_AGENT_VERSION_MAX} code points`);
    if (b.agent.alias !== undefined) ident(p('agent.alias'), b.agent.alias, re(AGENT_ALIAS_RE), `${AGENT_ALIAS_RE}`);
  }
  if (b.traceProject !== undefined) ident(p('traceProject'), b.traceProject, re(EVAL_TRACE_PROJECT_RE), `${EVAL_TRACE_PROJECT_RE}`);
  for (const k of ['startedAt', 'endedAt'] as const) {
    const v = b[k];
    if (v !== undefined && (typeof v !== 'string' || Number.isNaN(Date.parse(v)))) throw new EvalLocalError('EVAL_INVALID', `${p(k)} must be an ISO 8601 time`, p(k));
  }
  if (!Array.isArray(b.cases) || b.cases.length === 0) throw new EvalLocalError('EVAL_NO_CASES', `${p('cases')}: the run has no cases`, p('cases'));
  if (b.cases.length > EVAL_MAX_CASES) throw new EvalLocalError('EVAL_INVALID', `${p('cases')}: at most ${EVAL_MAX_CASES} cases per run (got ${b.cases.length})`, p('cases'));
  const seen = new Set<string>();
  b.cases.forEach((c, i) => {
    const cp = p(`cases[${i}]`);
    if (typeof c !== 'object' || c === null || Array.isArray(c)) throw new EvalLocalError('EVAL_INVALID', `${cp} must be an object`, cp);
    const id = ident(`${cp}.id`, c.id, lenRange(1, EVAL_CASE_ID_MAX), `1–${EVAL_CASE_ID_MAX} code points`);
    if (seen.has(id)) throw new EvalLocalError('EVAL_DUPLICATE_CASE', `${cp}.id repeats an earlier case id in suite ${b.suite}; case ids must be unique per suite`, `${cp}.id`);
    seen.add(id);
    if (typeof c.pass !== 'boolean') throw new EvalLocalError('EVAL_INVALID', `${cp}.pass must be a boolean`, `${cp}.pass`);
    if (c.scores !== undefined) {
      if (typeof c.scores !== 'object' || c.scores === null || Array.isArray(c.scores)) throw new EvalLocalError('EVAL_INVALID', `${cp}.scores must be an object`, `${cp}.scores`);
      const names = Object.keys(c.scores);
      if (names.length > EVAL_MAX_SCORES) throw new EvalLocalError('EVAL_INVALID', `${cp}.scores: at most ${EVAL_MAX_SCORES} scores per case`, `${cp}.scores`);
      for (const n of names) {
        // the name is checked before it is ever printed; a bad name is reported by position only
        if (!EVAL_SCORE_NAME_RE.test(n)) throw new EvalLocalError('EVAL_INVALID', `${cp}.scores: a score name must match ${EVAL_SCORE_NAME_RE}`, `${cp}.scores`);
        const sm = findBuiltins(n)[0]; // score names are identifiers too (D9)
        if (sm !== undefined) throw new EvalLocalError('EVAL_SECRET', `${cp}.scores: a score name looks like a secret (${sm.cls}); identifiers must not hold secrets`, `${cp}.scores`);
        const v = c.scores[n];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new EvalLocalError('EVAL_INVALID', `${cp}.scores.${n} must be a number in [0, 1]`, `${cp}.scores.${n}`);
      }
    }
    if (c.traceId !== undefined && (typeof c.traceId !== 'string' || !TRACE_ID_RE.test(c.traceId))) throw new EvalLocalError('EVAL_INVALID', `${cp}.traceId must be 32 lowercase hex`, `${cp}.traceId`);
    if (c.runId !== undefined && (typeof c.runId !== 'string' || !SPAN_ID_RE.test(c.runId))) throw new EvalLocalError('EVAL_INVALID', `${cp}.runId must be 16 lowercase hex`, `${cp}.runId`);
    for (const k of ['metric', 'detail'] as const) {
      if (c[k] !== undefined && typeof c[k] !== 'string') throw new EvalLocalError('EVAL_INVALID', `${cp}.${k} must be a string`, `${cp}.${k}`);
    }
  });
}

/** A suite name safe to print or return: it passes the suite pattern and holds no secret-looking value. A run
 *  refused for its suite (or with no readable suite) is named by position by the caller instead. */
export function safeSuiteLabel(v: unknown): string | undefined {
  return typeof v === 'string' && EVAL_SUITE_RE.test(v) && findBuiltins(v).length === 0 ? v : undefined;
}
