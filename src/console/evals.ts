/** Console evals, SDK side (phase 8, stage 8.1): the eval-run body (D1), the one fit step every output uses (D22,
 *  W4), the results file (`writeResults`), and (later in this module) the reporter and the `steward-eval` logic.
 *
 *  Rules this file keeps:
 *  - identifiers (suite, case ids, git ref, agent fields, score names) are checked locally with the same limits the
 *    route checks (D1), and a built-in secret class in one is refused locally with its path and class, never the value
 *    (D9); free text (`metric`, `detail`) is sanitised (U+0000 / lone surrogates → U+FFFD) and redacted, never refused;
 *  - `fitBody()` is the ONLY producer of the body: the post, the results file, JUnit, `--json` and the summary all read
 *    its output, so no output can carry text the post would not (W4);
 *  - error messages name the path and the rule, never the value (the value may be a secret or case text). */

import { randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { dirname } from 'node:path';
import type { EvalResult } from '../eval.ts';
import { EVAL_RUN_KEY_RE, EVAL_SUITE_RE } from '../eval.ts';
import { findBuiltins, redactBuiltins } from './redact.ts';
import { AGENT_ALIAS_RE, AGENT_ID_RE } from './agents.ts';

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
const SHA_RE = /^[0-9a-f]{7,64}$/i;
const TRACE_ID_RE = /^[0-9a-f]{32}$/;
const SPAN_ID_RE = /^[0-9a-f]{16}$/;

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

/** What the app knows about the run beyond the harness results (D13, D26, D28). */
export interface EvalRunMeta {
  git?: { sha?: string | undefined; ref?: string | undefined };
  agent?: { id: string; version?: string | undefined; alias?: string | undefined };
  traceProject?: string;
  startedAt?: string;
  endedAt?: string;
}

/** Local refusal codes. `EVAL_INVALID` / `EVAL_SECRET` / `EVAL_DUPLICATE_CASE` / `EVAL_TOO_LARGE` are usage errors
 *  (the CLI's exit 4); `EVAL_NO_CASES` is exit 5. */
export type EvalLocalCode = 'EVAL_INVALID' | 'EVAL_SECRET' | 'EVAL_DUPLICATE_CASE' | 'EVAL_TOO_LARGE' | 'EVAL_NO_CASES';

export class EvalLocalError extends Error {
  constructor(readonly code: EvalLocalCode, message: string, readonly path?: string) {
    super(message);
    this.name = 'EvalLocalError';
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
    ident(p('git.sha'), b.git.sha, re(SHA_RE), '7–64 hex characters');
    if (b.git.ref !== undefined) ident(p('git.ref'), b.git.ref, lenRange(1, EVAL_GIT_REF_MAX), `1–${EVAL_GIT_REF_MAX} code points`);
  }
  if (b.agent !== undefined) {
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

const bodyBytes = (b: EvalRunBody): number => Buffer.byteLength(JSON.stringify(b));

/** THE fit step (D22, W4). Checks identifiers, then for free text: sanitise, redact the built-in secret classes,
 *  cap `metric` at 200 and `detail` at 1,000 code points, drop the text of passing cases, and — while the body is over
 *  1 MiB — shorten failing cases' text evenly (one shared cap, "…" marks a cut) until it fits. Still over with no text
 *  left → `EVAL_TOO_LARGE` (nothing is sent). Returns a NEW body; the input is not changed. */
export function fitBody(input: EvalRunBody, maxBytes = EVAL_BODY_MAX_BYTES): { body: EvalRunBody; bytes: number; redactions: number; shortened: boolean } {
  checkRunBody(input);
  let redactions = 0;
  const clean = (s: string | undefined, max: number): string | undefined => {
    if (s === undefined || s === '') return undefined;
    const r = redactBuiltins(sanitizeFreeText(s));
    redactions += r.redactions;
    const t = cutText(r.text, max);
    return t === '' ? undefined : t;
  };
  const base: EvalCaseBody[] = input.cases.map((c) => {
    const metric = c.pass ? undefined : clean(c.metric, EVAL_METRIC_MAX);
    const detail = c.pass ? undefined : clean(c.detail, EVAL_DETAIL_MAX);
    return {
      id: c.id,
      pass: c.pass,
      ...(c.scores !== undefined ? { scores: { ...c.scores } } : {}),
      ...(c.traceId !== undefined ? { traceId: c.traceId } : {}),
      ...(c.runId !== undefined ? { runId: c.runId } : {}),
      ...(metric !== undefined ? { metric } : {}),
      ...(detail !== undefined ? { detail } : {}),
    };
  });
  const head: Omit<EvalRunBody, 'cases'> = {
    runKey: input.runKey,
    suite: input.suite,
    ...(input.git !== undefined ? { git: { sha: input.git.sha, ...(input.git.ref !== undefined ? { ref: input.git.ref } : {}) } } : {}),
    ...(input.agent !== undefined ? { agent: { id: input.agent.id, ...(input.agent.version !== undefined ? { version: input.agent.version } : {}), ...(input.agent.alias !== undefined ? { alias: input.agent.alias } : {}) } } : {}),
    ...(input.traceProject !== undefined ? { traceProject: input.traceProject } : {}),
    ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
    ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
  };
  const withCap = (cap: number): EvalRunBody => ({
    ...head,
    cases: base.map((c) => {
      if (c.metric === undefined && c.detail === undefined) return c;
      const { metric, detail, ...rest } = c;
      const m = metric === undefined ? undefined : cutText(metric, Math.min(cap, EVAL_METRIC_MAX));
      const d = detail === undefined ? undefined : cutText(detail, cap);
      return { ...rest, ...(m ? { metric: m } : {}), ...(d ? { detail: d } : {}) };
    }),
  });
  const full: EvalRunBody = { ...head, cases: base };
  const fullBytes = bodyBytes(full);
  if (fullBytes <= maxBytes) return { body: full, bytes: fullBytes, redactions, shortened: false };
  // largest shared cap in [0, EVAL_DETAIL_MAX) that fits: binary search (each probe serialises once)
  let lo = 0;
  let hi = EVAL_DETAIL_MAX - 1;
  let best: { body: EvalRunBody; bytes: number } | undefined;
  const zero = withCap(0);
  const zeroBytes = bodyBytes(zero);
  if (zeroBytes > maxBytes) {
    throw new EvalLocalError('EVAL_TOO_LARGE', `suite ${input.suite}: the run is ${zeroBytes} bytes without any metric or detail text, over the ${maxBytes}-byte limit; split it into smaller runs`);
  }
  best = { body: zero, bytes: zeroBytes };
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = withCap(mid);
    const n = bodyBytes(b);
    if (n <= maxBytes) { best = { body: b, bytes: n }; lo = mid + 1; } else hi = mid - 1;
  }
  return { body: best.body, bytes: best.bytes, redactions, shortened: true };
}

/** Group harness results into one body per suite (§6.2: several results with one suite name are one run) and fit
 *  each. The run key is `meta`-independent: the first result's `runKey` for that suite (the harness sets one), else a
 *  new UUID. */
export function buildEvalRuns(results: readonly EvalResult[], meta: EvalRunMeta = {}): EvalRunBody[] {
  const groups = new Map<string, EvalResult[]>();
  for (const r of results) {
    const g = groups.get(r.suite);
    if (g) g.push(r); else groups.set(r.suite, [r]);
  }
  const out: EvalRunBody[] = [];
  for (const [suite, rs] of groups) {
    const runKey = rs.find((r) => r.runKey !== undefined)?.runKey ?? randomUUID();
    const cases: EvalCaseBody[] = rs.flatMap((r) => r.cases.map((c) => ({
      id: c.id ?? c.name,
      pass: c.pass,
      ...(c.scores !== undefined ? { scores: c.scores } : {}),
      ...(c.traceId !== undefined ? { traceId: c.traceId } : {}),
      ...(c.runId !== undefined ? { runId: c.runId } : {}),
      ...(c.metric ? { metric: c.metric } : {}),
      ...(c.detail ? { detail: c.detail } : {}),
    })));
    const startedAt = meta.startedAt ?? rs.map((r) => r.startedAt).filter((s): s is string => s !== undefined).sort()[0];
    const endedAt = meta.endedAt ?? rs.map((r) => r.endedAt).filter((s): s is string => s !== undefined).sort().at(-1);
    const sha = meta.git?.sha;
    const ref = meta.git?.ref;
    const body: EvalRunBody = {
      runKey,
      suite,
      ...(sha !== undefined && sha !== '' ? { git: { sha, ...(ref !== undefined && ref !== '' ? { ref } : {}) } } : {}),
      ...(meta.agent !== undefined ? { agent: { id: meta.agent.id, ...(meta.agent.version !== undefined ? { version: meta.agent.version } : {}), ...(meta.agent.alias !== undefined ? { alias: meta.agent.alias } : {}) } } : {}),
      ...(meta.traceProject !== undefined ? { traceProject: meta.traceProject } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(endedAt !== undefined ? { endedAt } : {}),
      cases,
    };
    out.push(fitBody(body).body);
  }
  return out;
}

/** The results file `steward-eval post` reads: a versioned envelope holding one fitted body per suite. */
export interface EvalResultsFile {
  stewardEvalResults: 1;
  runs: EvalRunBody[];
}

/** Write the results file (atomically: temp file + rename). The bodies are already fitted and redacted, so the file
 *  holds nothing the post would not send; a second write of the same results keeps each suite's `runKey`. */
export async function writeResults(path: string, results: readonly EvalResult[], meta: EvalRunMeta = {}): Promise<EvalResultsFile> {
  const file: EvalResultsFile = { stewardEvalResults: 1, runs: buildEvalRuns(results, meta) };
  await fsp.mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, path);
  return file;
}

/** Parse and check a results file's text (the CLI's read). Every run is re-fitted, so a hand-edited file obeys the
 *  same limits and redaction as one `writeResults` made. Throws `EvalLocalError` (`EVAL_INVALID` for bad JSON). */
export function parseResultsFile(text: string): EvalResultsFile {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new EvalLocalError('EVAL_INVALID', 'the results file is not valid JSON'); }
  const o = raw as Partial<EvalResultsFile> | null;
  if (typeof o !== 'object' || o === null || o.stewardEvalResults !== 1 || !Array.isArray(o.runs)) {
    throw new EvalLocalError('EVAL_INVALID', 'the results file is not a steward eval results file (expected { "stewardEvalResults": 1, "runs": [...] })');
  }
  if (o.runs.length === 0) throw new EvalLocalError('EVAL_NO_CASES', 'the results file holds no runs');
  const suites = new Set<string>();
  const runs = o.runs.map((r, i) => {
    checkRunBody(r, `runs[${i}]`);
    if (suites.has(r.suite)) throw new EvalLocalError('EVAL_INVALID', `runs[${i}].suite repeats an earlier run's suite; one run per suite per file`, `runs[${i}].suite`);
    suites.add(r.suite);
    return fitBody(r).body;
  });
  return { stewardEvalResults: 1, runs };
}
