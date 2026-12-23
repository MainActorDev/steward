/** `POST /v1/evals` body validation (phase-8 plan D1, D9, D18), before any SQL.
 *
 *  Identifiers follow the same D1 rules as the SDK's `checkRunBody` (8.1; the server may import only the SDK's
 *  subpath exports, E13, so the rules are restated here and the 8.1 contract body is the shared test): patterns and
 *  lengths, U+0000 / lone surrogates refused, built-in secret classes refused (`EVAL_SECRET`, path + class, never the
 *  value).
 *  On top, the route is strict: unknown fields are refused by position (their names are request text and are never
 *  echoed), and free text (`metric` ≤ 200, `detail` ≤ 1,000 code points) is sanitised (U+0000 / lone surrogates →
 *  U+FFFD) and redacted with `redactBuiltins` — the SDK's fit step already redacts; the route does it again because any
 *  harness may post (D9). Every refusal is `400` with a `path` extension member (the 8.1 reporter prints it). */

import type { EvalRunBody } from '@mainactordev/steward';
import { findBuiltins, redactBuiltins } from '@mainactordev/steward/console/redact';
import { ProblemWith } from '../http/problem.ts';

/** D1, as the SDK's `EVAL_SUITE_RE`, `EVAL_RUN_KEY_RE`, `AGENT_ID_RE`, `AGENT_ALIAS_RE`, … (a unit test pins them equal) */
export const SUITE_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const RUN_KEY_RE = /^[A-Za-z0-9._:-]{8,64}$/;
export const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const AGENT_ALIAS_RE = /^[a-z][a-z0-9-]{0,31}$/;
export const SCORE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
export const TRACE_PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA_RE = /^[0-9a-f]{7,64}$/i;
const TRACE_ID_RE = /^[0-9a-f]{32}$/;
const SPAN_ID_RE = /^[0-9a-f]{16}$/;
export const EVAL_MAX_CASES = 1_000;
export const EVAL_MAX_SCORES = 8;
const CASE_ID_MAX = 128;
const GIT_REF_MAX = 200;
const AGENT_VERSION_MAX = 128;

export const EVAL_METRIC_MAX = 200;
export const EVAL_DETAIL_MAX = 1_000;

const TOP = new Set(['runKey', 'suite', 'git', 'agent', 'traceProject', 'startedAt', 'endedAt', 'cases']);
const GIT = new Set(['sha', 'ref']);
const AGENT = new Set(['id', 'version', 'alias']);
const CASE = new Set(['id', 'pass', 'scores', 'traceId', 'runId', 'metric', 'detail']);

export interface ValidCase {
  id: string; pass: boolean; scores: Record<string, number>;
  traceId: string | null; runId: string | null; metric: string | null; detail: string | null;
}

export interface ValidRun {
  runKey: string; suite: string;
  gitSha: string | null; gitRef: string | null;
  agentId: string | null; agentVersion: string | null; agentAlias: string | null;
  traceProject: string | null; startedAt: Date | null; endedAt: Date | null;
  cases: ValidCase[];
  /** free-text replacements made by the route (counted, never logged with text) */
  redactions: number;
  sanitised: number;
}

const invalid = (detail: string, path: string): ProblemWith => new ProblemWith(400, 'EVAL_INVALID', detail, { path });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function strict(v: unknown, allowed: Set<string>, path: string): void {
  if (!isObj(v)) return; // the type check below reports it
  if (Object.keys(v).some((k) => !allowed.has(k))) throw invalid(`${path || 'the run'} has a field this version does not know`, path);
}

const codePoints = (s: string): number => { let n = 0; for (const _ of s) n++; return n; };

function hasPoison(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0) return true;
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

/** an identifier: a string, no poison, the rule, no built-in secret class (D9: path + class, never the value) */
function ident(path: string, v: unknown, ok: (s: string) => boolean, rule: string): string {
  if (typeof v !== 'string') throw invalid(`${path} must be a string`, path);
  if (hasPoison(v)) throw invalid(`${path} holds U+0000 or a lone surrogate`, path);
  if (!ok(v)) throw invalid(`${path} must be ${rule}`, path);
  const m = findBuiltins(v)[0];
  if (m !== undefined) throw new ProblemWith(400, 'EVAL_SECRET', `${path} looks like a secret (${m.cls}); identifiers must not hold secrets`, { path });
  return v;
}
const re = (r: RegExp) => (s: string): boolean => r.test(s);
const len = (min: number, max: number) => (s: string): boolean => { const n = codePoints(s); return n >= min && n <= max; };

function checkIdentifiers(b: Record<string, unknown>): void {
  ident('runKey', b['runKey'], re(RUN_KEY_RE), `${RUN_KEY_RE}`);
  ident('suite', b['suite'], re(SUITE_RE), `${SUITE_RE}`);
  const git = b['git'];
  if (git !== undefined) {
    if (!isObj(git)) throw invalid('git must be an object', 'git');
    ident('git.sha', git['sha'], re(SHA_RE), '7–64 hex characters');
    if (git['ref'] !== undefined) ident('git.ref', git['ref'], len(1, GIT_REF_MAX), `1–${GIT_REF_MAX} code points`);
  }
  const agent = b['agent'];
  if (agent !== undefined) {
    if (!isObj(agent)) throw invalid('agent must be an object', 'agent');
    ident('agent.id', agent['id'], re(AGENT_ID_RE), `${AGENT_ID_RE}`);
    if (agent['version'] !== undefined) ident('agent.version', agent['version'], len(1, AGENT_VERSION_MAX), `1–${AGENT_VERSION_MAX} code points`);
    if (agent['alias'] !== undefined) ident('agent.alias', agent['alias'], re(AGENT_ALIAS_RE), `${AGENT_ALIAS_RE}`);
  }
  if (b['traceProject'] !== undefined) ident('traceProject', b['traceProject'], re(TRACE_PROJECT_RE), `${TRACE_PROJECT_RE}`);
  for (const k of ['startedAt', 'endedAt']) {
    const v = b[k];
    if (v !== undefined && (typeof v !== 'string' || Number.isNaN(Date.parse(v)))) throw invalid(`${k} must be an ISO 8601 time`, k);
  }
  const cases = b['cases'];
  if (!Array.isArray(cases) || cases.length === 0) throw invalid('cases: the run has no cases', 'cases');
  if (cases.length > EVAL_MAX_CASES) throw invalid(`cases: at most ${EVAL_MAX_CASES} cases per run (got ${cases.length})`, 'cases');
  const seen = new Set<string>();
  cases.forEach((c: unknown, i) => {
    const cp = `cases[${i}]`;
    if (!isObj(c)) throw invalid(`${cp} must be an object`, cp);
    const id = ident(`${cp}.id`, c['id'], len(1, CASE_ID_MAX), `1–${CASE_ID_MAX} code points`);
    if (seen.has(id)) throw invalid(`${cp}.id repeats an earlier case id; case ids must be unique in a run`, `${cp}.id`);
    seen.add(id);
    if (typeof c['pass'] !== 'boolean') throw invalid(`${cp}.pass must be a boolean`, `${cp}.pass`);
    const scores = c['scores'];
    if (scores !== undefined) {
      if (!isObj(scores)) throw invalid(`${cp}.scores must be an object`, `${cp}.scores`);
      const names = Object.keys(scores);
      if (names.length > EVAL_MAX_SCORES) throw invalid(`${cp}.scores: at most ${EVAL_MAX_SCORES} scores per case`, `${cp}.scores`);
      for (const n of names) {
        // a bad name is reported by position only (it is request text)
        if (!SCORE_NAME_RE.test(n)) throw invalid(`${cp}.scores: a score name must match ${SCORE_NAME_RE}`, `${cp}.scores`);
        const sm = findBuiltins(n)[0];
        if (sm !== undefined) throw new ProblemWith(400, 'EVAL_SECRET', `${cp}.scores: a score name looks like a secret (${sm.cls}); identifiers must not hold secrets`, { path: `${cp}.scores` });
        const v = scores[n];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw invalid(`${cp}.scores.${n} must be a number in [0, 1]`, `${cp}.scores.${n}`);
      }
    }
    if (c['traceId'] !== undefined && (typeof c['traceId'] !== 'string' || !TRACE_ID_RE.test(c['traceId']))) throw invalid(`${cp}.traceId must be 32 lowercase hex`, `${cp}.traceId`);
    if (c['runId'] !== undefined && (typeof c['runId'] !== 'string' || !SPAN_ID_RE.test(c['runId']))) throw invalid(`${cp}.runId must be 16 lowercase hex`, `${cp}.runId`);
    for (const k of ['metric', 'detail']) if (c[k] !== undefined && typeof c[k] !== 'string') throw invalid(`${cp}.${k} must be a string`, `${cp}.${k}`);
  });
}

/** U+0000 and lone surrogates → U+FFFD; returns the text and how many were replaced */
function sanitise(s: string): { text: string; n: number } {
  let out = '';
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0) { out += '\uFFFD'; n++; continue; }
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { out += s[i]! + s[i + 1]!; i++; continue; }
      out += '\uFFFD'; n++; continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) { out += '\uFFFD'; n++; continue; }
    out += s[i]!;
  }
  return { text: out, n };
}

/** the parsed JSON body → a validated run, or a `400 EVAL_INVALID | EVAL_SECRET` problem with `path` */
export function validateRun(body: unknown): ValidRun {
  if (!isObj(body)) throw invalid('the body must be a JSON object', '');
  strict(body, TOP, '');
  strict(body['git'], GIT, 'git');
  strict(body['agent'], AGENT, 'agent');
  if (Array.isArray(body['cases'])) body['cases'].forEach((c, i) => strict(c, CASE, `cases[${i}]`));
  checkIdentifiers(body);
  const b = body as unknown as EvalRunBody;
  let redactions = 0;
  let sanitised = 0;
  const text = (v: string | undefined, max: number, path: string): string | null => {
    if (v === undefined) return null;
    const s = sanitise(v);
    if (codePoints(s.text) > max) throw invalid(`${path} must be at most ${max} code points`, path);
    sanitised += s.n;
    const r = redactBuiltins(s.text);
    redactions += r.redactions;
    return r.text;
  };
  const cases: ValidCase[] = b.cases.map((c, i) => ({
    id: c.id, pass: c.pass, scores: c.scores ?? {},
    traceId: c.traceId ?? null, runId: c.runId ?? null,
    metric: text(c.metric, EVAL_METRIC_MAX, `cases[${i}].metric`),
    detail: text(c.detail, EVAL_DETAIL_MAX, `cases[${i}].detail`),
  }));
  return {
    runKey: b.runKey, suite: b.suite,
    gitSha: b.git?.sha.toLowerCase() ?? null, gitRef: b.git?.ref ?? null,
    agentId: b.agent?.id ?? null, agentVersion: b.agent?.version ?? null, agentAlias: b.agent?.alias ?? null,
    traceProject: b.traceProject ?? null,
    startedAt: b.startedAt !== undefined ? new Date(b.startedAt) : null,
    endedAt: b.endedAt !== undefined ? new Date(b.endedAt) : null,
    cases, redactions, sanitised,
  };
}
