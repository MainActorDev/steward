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
import { promises as fsp, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { EvalResult } from '../eval.ts';
import { EVAL_RUN_KEY_RE, EVAL_SUITE_RE } from '../eval.ts';
import { findBuiltins, redactBuiltins } from './redact.ts';
import { AGENT_ALIAS_RE, AGENT_ID_RE } from './agents.ts';
import { STEWARD_VERSION } from '../version.ts';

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

// ── CI environment (D26 r4 W15, D28) ───────────────────────────────────────

const GH_BRANCH_EVENTS = new Set(['push', 'schedule', 'workflow_dispatch']);
const GL_BRANCH_SOURCES = new Set(['push', 'schedule', 'web']);

export type EnvLike = Readonly<Record<string, string | undefined>>;

/** The run's git ref from the CI environment, event-aware (D26, r4 W15; p10r4's table):
 *  `STEWARD_EVAL_GIT_REF` wins; GitHub `push`/`schedule`/`workflow_dispatch` → `GITHUB_REF`; `pull_request` and
 *  `pull_request_target` → `refs/pull/<n>/merge` with `n` from the event file (under `pull_request_target`
 *  `GITHUB_REF` is the BASE branch, so it is never used); any other GitHub event → none; GitLab
 *  `merge_request_event` → `refs/merge-requests/<iid>/head`, `push`/`schedule`/`web` → the tag or branch, other
 *  sources → none. A run with no ref is judged but never becomes a baseline (the server's baseline read needs a ref). */
export function gitRefFromEnv(env: EnvLike, readFile: (path: string) => string = (f) => readFileSync(f, 'utf8')): string | undefined {
  const override = env.STEWARD_EVAL_GIT_REF;
  if (override !== undefined && override !== '') return override;
  if (env.GITHUB_ACTIONS === 'true') {
    const ev = env.GITHUB_EVENT_NAME ?? '';
    if (GH_BRANCH_EVENTS.has(ev)) return env.GITHUB_REF !== undefined && env.GITHUB_REF !== '' ? env.GITHUB_REF : undefined;
    if (ev === 'pull_request' || ev === 'pull_request_target') {
      const path = env.GITHUB_EVENT_PATH;
      if (path === undefined || path === '') return undefined;
      try {
        const n = (JSON.parse(readFile(path)) as { pull_request?: { number?: unknown } } | null)?.pull_request?.number;
        return typeof n === 'number' && Number.isInteger(n) && n > 0 ? `refs/pull/${n}/merge` : undefined;
      } catch {
        return undefined;
      }
    }
    return undefined; // workflow_run, issue_comment, merge_group, release, unknown: no ref unless STEWARD_EVAL_GIT_REF
  }
  if (env.GITLAB_CI === 'true') {
    const src = env.CI_PIPELINE_SOURCE ?? '';
    if (src === 'merge_request_event') {
      const iid = env.CI_MERGE_REQUEST_IID ?? '';
      return /^[1-9][0-9]*$/.test(iid) ? `refs/merge-requests/${iid}/head` : undefined;
    }
    if (GL_BRANCH_SOURCES.has(src)) {
      if (env.CI_COMMIT_TAG) return `refs/tags/${env.CI_COMMIT_TAG}`;
      if (env.CI_COMMIT_BRANCH) return `refs/heads/${env.CI_COMMIT_BRANCH}`;
    }
    return undefined;
  }
  return undefined;
}

/** The commit sha from the CI environment (`GITHUB_SHA`, GitLab `CI_COMMIT_SHA`), when it is a valid sha. */
export function gitShaFromEnv(env: EnvLike): string | undefined {
  const v = env.GITHUB_ACTIONS === 'true' ? env.GITHUB_SHA : env.GITLAB_CI === 'true' ? env.CI_COMMIT_SHA : undefined;
  return v !== undefined && SHA_RE.test(v) ? v : undefined;
}

/** Fill what the results file leaves open from the environment (D26, D28): `git.sha` + `git.ref` when the run has no
 *  `git` (a ref without a sha cannot be sent), `git.ref` when the run has a sha but no ref, and `traceProject` from
 *  `STEWARD_EVAL_TRACE_PROJECT`. Returns a new body; the file's own values always win. */
export function withCiEnv(body: EvalRunBody, env: EnvLike, readFile?: (path: string) => string): EvalRunBody {
  let git = body.git;
  if (git === undefined) {
    const sha = gitShaFromEnv(env);
    const ref = sha !== undefined ? gitRefFromEnv(env, readFile) : undefined;
    if (sha !== undefined) git = { sha, ...(ref !== undefined ? { ref } : {}) };
  } else if (git.ref === undefined) {
    const ref = gitRefFromEnv(env, readFile);
    if (ref !== undefined) git = { ...git, ref };
  }
  const tp = body.traceProject ?? (env.STEWARD_EVAL_TRACE_PROJECT !== undefined && env.STEWARD_EVAL_TRACE_PROJECT !== '' ? env.STEWARD_EVAL_TRACE_PROJECT : undefined);
  const { git: _g, traceProject: _t, ...rest } = body;
  return { ...rest, ...(git !== undefined ? { git } : {}), ...(tp !== undefined ? { traceProject: tp } : {}) };
}

// ── the reporter (D3, D20, D22) ────────────────────────────────────────────

/** The Console's answer to `POST /v1/evals` (§6.3). */
export interface EvalAnswer {
  id: string;
  suite: string;
  verdict: 'pass' | 'fail' | 'none';
  reasons: string[];
  passRate: number;
  cases: number;
  passed: number;
  scoreMeans: Record<string, number>;
  baseline: { runId: string; alias?: string; version?: string; passRate: number } | null;
  url: string | null;
  replayed: boolean;
  gateSetAt?: string | null;
}

/** Why a post produced no verdict. `UNREACHABLE` (network error, timeout, 5xx, 429 after the retries) is the only
 *  class `--allow-unreachable` covers (D8); `EVALS_UNSUPPORTED` is a Console without `/v1/evals` (0.5.0's
 *  catch-all 404, D20), never read as unreachable. */
export type EvalPostCode =
  | 'UNREACHABLE' | 'EVALS_UNSUPPORTED' | 'KEY_INVALID' | 'KEY_SCOPE' | 'EVAL_RUN_MISMATCH' | 'EVAL_INVALID' | 'EVAL_SECRET'
  | 'EVAL_LIMIT' | 'BODY_TOO_LARGE' | 'REFUSED' | 'INVALID_ANSWER';

export type EvalPostOutcome =
  | { ok: true; suite: string; status: number; answer: EvalAnswer; attempts: number }
  | { ok: false; suite: string; code: EvalPostCode | EvalLocalCode; status?: number; message: string; attempts: number; path?: string };

export interface EvalReporterOptions {
  /** the Console base URL, e.g. https://console.example.com */
  url: string;
  /** a project key of scope `evals` (`stw_<keyId>_<secret>`); sent only as `Authorization: Bearer` */
  key: string;
  fetchImpl?: typeof fetch;
  /** one line per retry and per refusal; never carries the key, the URL or case text */
  log?: (line: string) => void;
  /** test seams */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

export interface EvalReporter {
  /** One post per suite (§6.2: different suites are different eval runs); never throws into the app. */
  report(results: readonly EvalResult[], meta?: EvalRunMeta): Promise<EvalPostOutcome[]>;
  /** Post one already-built body (the CLI's path); the body is fitted again, so it obeys the same limits. */
  postRun(body: EvalRunBody): Promise<EvalPostOutcome>;
}

export const EVAL_POST_ATTEMPTS = 4;
export const EVAL_POST_TIMEOUT_MS = 10_000;
export const EVAL_RETRY_AFTER_MAX_MS = 30_000;
const EVAL_BACKOFF_BASE_MS = 1_000;
const EVAL_BACKOFF_CAP_MS = 8_000;

/** Thrown by `evalReporter` for a bad URL or key. The message never holds either value. */
export class EvalConfigError extends Error {
  constructor(message: string) { super(message); this.name = 'EvalConfigError'; }
}

/** The Console base URL as `…/` (so `new URL('v1/evals', base)` keeps a path prefix). Errors never echo the value
 *  (a URL parse error carries its input, console pitfall). */
export function evalBaseUrl(raw: unknown, name = 'url'): string {
  if (typeof raw !== 'string' || raw.trim() === '') throw new EvalConfigError(`missing ${name}`);
  let u: URL;
  try { u = new URL(raw); } catch { throw new EvalConfigError(`invalid ${name}: not a URL`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new EvalConfigError(`invalid ${name}: must be http or https`);
  if (u.username !== '' || u.password !== '') throw new EvalConfigError(`invalid ${name}: must not carry credentials`);
  if (u.search !== '' || u.hash !== '') throw new EvalConfigError(`invalid ${name}: must not carry a query or a fragment`);
  const path = u.pathname.replace(/\/+$/, '');
  if (/\/v1(\/events|\/evals)?$/.test(path)) throw new EvalConfigError(`invalid ${name}: use the Console base URL, not a /v1 route`);
  u.pathname = `${path}/`;
  return u.href;
}

/** `Retry-After` in ms (delta-seconds or an HTTP date), capped at 30 s; null when absent or unreadable. */
export function evalRetryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const h = header.trim();
  if (/^\d+$/.test(h)) return Math.min(EVAL_RETRY_AFTER_MAX_MS, Number(h) * 1000);
  const at = Date.parse(h);
  return Number.isNaN(at) ? null : Math.min(EVAL_RETRY_AFTER_MAX_MS, Math.max(0, at - now));
}

const VERDICTS = new Set(['pass', 'fail', 'none']);
function readAnswer(v: unknown): EvalAnswer | null {
  if (typeof v !== 'object' || v === null) return null;
  const a = v as Record<string, unknown>;
  if (typeof a.id !== 'string' || typeof a.suite !== 'string' || !VERDICTS.has(a.verdict as string)) return null;
  if (!Array.isArray(a.reasons) || !a.reasons.every((r) => typeof r === 'string')) return null;
  if (typeof a.passRate !== 'number' || typeof a.cases !== 'number' || typeof a.passed !== 'number') return null;
  return {
    id: a.id,
    suite: a.suite,
    verdict: a.verdict as EvalAnswer['verdict'],
    reasons: a.reasons as string[],
    passRate: a.passRate,
    cases: a.cases,
    passed: a.passed,
    scoreMeans: typeof a.scoreMeans === 'object' && a.scoreMeans !== null ? a.scoreMeans as Record<string, number> : {},
    baseline: typeof a.baseline === 'object' && a.baseline !== null ? a.baseline as NonNullable<EvalAnswer['baseline']> : null,
    url: typeof a.url === 'string' ? a.url : null,
    replayed: a.replayed === true,
    ...(a.gateSetAt !== undefined ? { gateSetAt: typeof a.gateSetAt === 'string' ? a.gateSetAt : null } : {}),
  };
}

/** Server problem codes whose `detail` is server-made text with no request values in it (safe to show). */
const SAFE_DETAIL = new Set(['KEY_INVALID', 'KEY_SCOPE', 'EVAL_LIMIT', 'EVAL_RUN_MISMATCH', 'DB_BUSY']);

/** A suite name safe to print or return: it passes the suite pattern and holds no secret-looking value. A run
 *  refused for its suite (or with no readable suite) is named by position by the caller instead. */
export function safeSuiteLabel(v: unknown): string | undefined {
  return typeof v === 'string' && EVAL_SUITE_RE.test(v) && findBuiltins(v).length === 0 ? v : undefined;
}

export function evalReporter(opts: EvalReporterOptions): EvalReporter {
  const base = evalBaseUrl(opts.url);
  if (typeof opts.key !== 'string' || opts.key.trim() === '' || /\s/.test(opts.key)) throw new EvalConfigError('invalid key: must be a non-empty string without spaces');
  const key = opts.key;
  const endpoint = new URL('v1/evals', base).href;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? (() => {});
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }));
  const random = opts.random ?? Math.random;
  const now = opts.now ?? Date.now;

  async function postRun(input: EvalRunBody): Promise<EvalPostOutcome> {
    const suite = safeSuiteLabel(input?.suite) ?? '';
    let body: EvalRunBody;
    try {
      body = fitBody(input).body;
    } catch (e) {
      if (e instanceof EvalLocalError) return { ok: false, suite, code: e.code, message: e.message, attempts: 0, ...(e.path !== undefined ? { path: e.path } : {}) };
      return { ok: false, suite, code: 'EVAL_INVALID', message: 'the run could not be checked', attempts: 0 };
    }
    // ONE serialisation: every attempt sends the same bytes with the same runKey (D3: the server hashes the raw bytes)
    const bytes = Buffer.from(JSON.stringify(body), 'utf8');
    let lastStatus: number | undefined;
    for (let attempt = 1; attempt <= EVAL_POST_ATTEMPTS; attempt += 1) {
      let wait: number | null = null;
      let res: Response;
      let text: string;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${key}`, 'user-agent': `steward-eval/${STEWARD_VERSION}` },
          body: bytes,
          // a redirect is never followed: a 301/302 would turn the POST into a GET (a misleading 404), and the key
          // must only ever go to the configured Console
          redirect: 'manual',
          signal: AbortSignal.timeout(EVAL_POST_TIMEOUT_MS),
        });
        // the body is read inside the same try: a connection lost or timed out after the headers is a network
        // failure (retried with the same bytes; the Console answers a replay), never an unreadable verdict
        text = await res.text();
      } catch {
        // the error itself is dropped: undici puts the URL in `cause`
        lastStatus = undefined;
        if (attempt < EVAL_POST_ATTEMPTS) {
          log(`steward eval: suite ${suite}: the Console did not answer (attempt ${attempt}/${EVAL_POST_ATTEMPTS}); retrying`);
          await sleep(Math.floor(random() * Math.min(EVAL_BACKOFF_CAP_MS, EVAL_BACKOFF_BASE_MS * 2 ** (attempt - 1))));
          continue;
        }
        return { ok: false, suite, code: 'UNREACHABLE', message: `the Console did not answer after ${EVAL_POST_ATTEMPTS} attempts`, attempts: attempt };
      }
      const status = res.status;
      lastStatus = status;
      let parsed: unknown = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      if (status === 200 || status === 201) {
        const answer = readAnswer(parsed);
        if (answer === null) return { ok: false, suite, code: 'INVALID_ANSWER', status, message: 'the Console answered with an unreadable verdict', attempts: attempt };
        return { ok: true, suite, status, answer, attempts: attempt };
      }
      if (status >= 300 && status < 400) {
        return { ok: false, suite, code: 'REFUSED', status, message: `the Console answered a redirect (${status}); set the URL to the Console's final base URL (redirects are not followed)`, attempts: attempt };
      }
      if (status === 429 || status >= 500) {
        wait = evalRetryAfterMs(res.headers.get('retry-after'), now());
        if (attempt < EVAL_POST_ATTEMPTS) {
          log(`steward eval: suite ${suite}: the Console answered ${status} (attempt ${attempt}/${EVAL_POST_ATTEMPTS}); retrying`);
          await sleep(wait ?? Math.floor(random() * Math.min(EVAL_BACKOFF_CAP_MS, EVAL_BACKOFF_BASE_MS * 2 ** (attempt - 1))));
          continue;
        }
        return { ok: false, suite, code: 'UNREACHABLE', status, message: `the Console answered ${status} on all ${EVAL_POST_ATTEMPTS} attempts`, attempts: attempt };
      }
      // any other answer is final (4xx other than 429 are never retried)
      const prob = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as { code?: unknown; detail?: unknown; path?: unknown };
      const pcode = typeof prob.code === 'string' ? prob.code : '';
      const detail = SAFE_DETAIL.has(pcode) && typeof prob.detail === 'string' ? `: ${cutText(prob.detail, 300)}` : '';
      const path = typeof prob.path === 'string' && prob.path.length <= 200 ? prob.path : undefined;
      const withPath = path !== undefined ? { path } : {};
      if (status === 404) {
        return { ok: false, suite, code: 'EVALS_UNSUPPORTED', status, message: 'this Console does not accept eval runs (it has no /v1/evals; Console 0.6.0 or later is needed)', attempts: attempt };
      }
      if (status === 401) return { ok: false, suite, code: 'KEY_INVALID', status, message: `the Console refused the key${detail}`, attempts: attempt };
      if (status === 403) return { ok: false, suite, code: 'KEY_SCOPE', status, message: `the key may not post eval runs; create a key of scope evals${detail}`, attempts: attempt };
      if (status === 422) return { ok: false, suite, code: 'EVAL_RUN_MISMATCH', status, message: `this runKey was already posted with a different body${detail}`, attempts: attempt };
      if (status === 409) return { ok: false, suite, code: 'EVAL_LIMIT', status, message: `the Console refused the run: a limit is reached${detail}`, attempts: attempt };
      if (status === 413) return { ok: false, suite, code: 'BODY_TOO_LARGE', status, message: 'the Console refused the body as too large', attempts: attempt };
      if (status === 400 && (pcode === 'EVAL_SECRET' || pcode === 'EVAL_INVALID')) {
        return { ok: false, suite, code: pcode, status, message: `the Console refused the run (${pcode}${path !== undefined ? ` at ${path}` : ''})`, attempts: attempt, ...withPath };
      }
      return { ok: false, suite, code: 'REFUSED', status, message: `the Console refused the run (${status}${pcode !== '' && /^[A-Z_]{1,64}$/.test(pcode) ? ` ${pcode}` : ''})`, attempts: attempt };
    }
    /* c8 ignore next */
    return { ok: false, suite, code: 'UNREACHABLE', ...(lastStatus !== undefined ? { status: lastStatus } : {}), message: 'the Console did not answer', attempts: EVAL_POST_ATTEMPTS };
  }

  return {
    postRun,
    async report(results, meta = {}) {
      let runs: EvalRunBody[];
      try {
        runs = buildEvalRuns(results, meta);
      } catch (e) {
        const code: EvalLocalCode = e instanceof EvalLocalError ? e.code : 'EVAL_INVALID';
        const message = e instanceof EvalLocalError ? e.message : 'the results could not be built';
        return [{ ok: false, suite: '', code, message, attempts: 0 }];
      }
      const out: EvalPostOutcome[] = [];
      for (const r of runs) out.push(await postRun(r));
      return out;
    },
  };
}
