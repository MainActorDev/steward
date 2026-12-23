/** `POST /v1/evals` body validation (phase-8 plan D1, D9, D18), before any SQL.
 *
 *  ONE source of truth for the wire contract: identifiers are checked by the SDK's own `checkRunBody` from the
 *  loop-free subpath `@mainactordev/steward/console/eval-contract` (E13 allows subpath imports): patterns and lengths,
 *  1–1,000 unique cases, ≤ 8 scores in [0, 1], U+0000 / lone surrogates refused, built-in secret classes refused
 *  (`EVAL_SECRET`, path + class, never the value). On top, the route adds what only a server must enforce: unknown
 *  fields are refused by position (their names are request text and are never echoed), and free text (`metric` ≤ 200,
 *  `detail` ≤ 1,000 code points, the contract's limits) is sanitised (`sanitizeFreeText`) and redacted with
 *  `redactBuiltins` — the SDK's fit step already redacts; the route does it again because any harness may post (D9).
 *  Every refusal is `400` with a `path` extension member (the 8.1 reporter prints it). */

import {
  checkRunBody, EVAL_DETAIL_MAX, EVAL_METRIC_MAX, EvalLocalError, sanitizeFreeText, type EvalRunBody,
} from '@mainactordev/steward/console/eval-contract';
import { redactBuiltins } from '@mainactordev/steward/console/redact';
import { ProblemWith } from '../http/problem.ts';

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
  if (!isObj(v)) return; // checkRunBody reports the type
  if (Object.keys(v).some((k) => !allowed.has(k))) throw invalid(`${path || 'the run'} has a field this version does not know`, path);
}

const codePoints = (s: string): number => { let n = 0; for (const _ of s) n++; return n; };
const replacements = (s: string): number => { let n = 0; for (const ch of s) if (ch === '\uFFFD') n++; return n; };

/** the parsed JSON body → a validated run, or a `400 EVAL_INVALID | EVAL_SECRET` problem with `path` */
export function validateRun(body: unknown): ValidRun {
  if (!isObj(body)) throw invalid('the body must be a JSON object', '');
  strict(body, TOP, '');
  strict(body['git'], GIT, 'git');
  strict(body['agent'], AGENT, 'agent');
  if (Array.isArray(body['cases'])) body['cases'].forEach((c, i) => strict(c, CASE, `cases[${i}]`));
  const b = body as unknown as EvalRunBody;
  try {
    checkRunBody(b);
  } catch (err) {
    if (!(err instanceof EvalLocalError)) throw err;
    const path = err.path ?? '';
    // the contract's messages name the path, the rule and (for secrets) the class — never the value. Its local-only
    // codes (no cases, duplicate case id) are a plain 400 EVAL_INVALID on the wire (§13c).
    if (err.code === 'EVAL_SECRET') throw new ProblemWith(400, 'EVAL_SECRET', err.message, { path });
    throw invalid(err.message, path);
  }
  let redactions = 0;
  let sanitised = 0;
  const text = (v: string | undefined, max: number, path: string): string | null => {
    if (v === undefined) return null;
    const s = sanitizeFreeText(v);
    if (codePoints(s) > max) throw invalid(`${path} must be at most ${max} code points`, path);
    sanitised += replacements(s) - replacements(v);
    const r = redactBuiltins(s);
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
