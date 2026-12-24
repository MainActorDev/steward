/** Eval harness (plan Stage 5, D6): fixture-driven metrics that run in CI and
 *  CAN FAIL. Three families:
 *    authoring — ticket fixture → drafted spec passes the validator (ground
 *                truth judges, never model self-report)
 *    retrieval  — query set → expected doc in top-k (BM25 over fixtures)
 *    budget     — loops respect caps (hops/tokens/wall) under a misbehaving
 *                provider
 *  CI runs these against the MOCK provider by default; live-provider evals
 *  run when STEWARD_* env is present (reported honestly, skipped otherwise). */

import type { Provider, ScriptedTurn } from './provider/index.ts';
import { MockProvider } from './provider/mock.ts';
import { runLoop } from './loop.ts';
import type { LoopTool } from './loop.ts';
import { randomUUID } from 'node:crypto';
import type { Telemetry, TraceContext } from './telemetry/hooks.ts';
import type { AgentRef } from './telemetry/events.ts';
import { newSpanId, newTraceId } from './telemetry/ids.ts';
import { EVAL_RUN_KEY_RE, EVAL_SUITE_RE } from './console/eval-contract.ts';

export interface EvalCase<Q, E> {
  name: string;
  /** stable case id in the eval run (default: `name`; 1–128 code points, unique per suite) */
  id?: string;
  /** the input */
  given: Q;
  /** the expectation the metric asserts */
  expect: E;
}

/** One case's outcome. `id`, `scores`, `traceId` and `runId` are additive (SDK 0.14, phase 8 D1/D12):
 *  `traceId`/`runId` are set only when the harness ran the case as a traced loop run (`telemetry` given). */
export interface EvalCaseResult {
  name: string;
  pass: boolean;
  metric: string;
  detail: string;
  /** case id in the eval run (default `name`) */
  id?: string;
  /** judge scores in [0, 1], at most 8 (names `^[a-z0-9][a-z0-9._-]{0,31}$`) */
  scores?: Record<string, number>;
  /** 32 hex: the trace this case's loop run was recorded under */
  traceId?: string;
  /** 16 hex: the case's run span id (the Console's `/p/:id/runs/:runId`) */
  runId?: string;
}

export interface EvalResult {
  suite: string;
  cases: EvalCaseResult[];
  passRate: number;
  passed: boolean;
  /** idempotency key of the eval run this result belongs to (D3); case runs are stamped `sessionId: 'eval:<runKey>'` */
  runKey?: string;
  /** ISO 8601 times the harness call started and ended */
  startedAt?: string;
  endedAt?: string;
}

/** Options every harness function shares (phase 8 D24, D30). */
export interface EvalRunOptions {
  /** suite name (default: the family, `retrieval` / `budget` / `authoring`); `^[a-z0-9][a-z0-9._-]{0,127}$` */
  suite?: string;
  /** the app's telemetry: when given, each loop case runs traced with a fresh `traceId`/`runId` (D12, D24).
   *  Without it the harness sends no events and records no trace ids. */
  telemetry?: Telemetry;
  /** the agent the cases run as (e.g. an agent snapshot's `agentRef`); stamped on every case event (D13) */
  agent?: AgentRef;
  /** the eval run's idempotency key (default: a new UUID); pass the same key to several harness calls that
   *  make up one suite's run so their case sessions group together */
  runKey?: string;
}

export { EVAL_RUN_KEY_RE, EVAL_SUITE_RE };

interface Ctx { suite: string; runKey: string; telemetry: Telemetry | undefined; agent: AgentRef | undefined; startedAt: string }

function context(family: string, o: EvalRunOptions): Ctx {
  const suite = o.suite ?? family;
  if (!EVAL_SUITE_RE.test(suite)) throw new TypeError(`eval suite must match ${EVAL_SUITE_RE}`);
  const runKey = o.runKey ?? randomUUID();
  if (!EVAL_RUN_KEY_RE.test(runKey)) throw new TypeError(`eval runKey must match ${EVAL_RUN_KEY_RE}`);
  return { suite, runKey, telemetry: o.telemetry, agent: o.agent, startedAt: new Date().toISOString() };
}

/** The loop options that link one case to its trace (D12, D24): fresh ids per case, the eval session and name.
 *  Nothing (no telemetry, no trace) when the app passed no `telemetry`. */
function caseTrace(ctx: Ctx, caseId: string): { loop: { telemetry: Telemetry; trace: TraceContext } | Record<string, never>; ids: { traceId: string; runId: string } | Record<string, never> } {
  if (!ctx.telemetry) return { loop: {}, ids: {} };
  const traceId = newTraceId();
  const runId = newSpanId();
  return {
    loop: {
      telemetry: ctx.telemetry,
      trace: { traceId, runId, sessionId: `eval:${ctx.runKey}`, name: `eval ${ctx.suite}/${caseId}`, ...(ctx.agent ? { agent: { ...ctx.agent } } : {}) },
    },
    ids: { traceId, runId },
  };
}

function report(ctx: Ctx, cases: EvalCaseResult[], threshold: number): EvalResult {
  const passedCount = cases.filter((c) => c.pass).length;
  const rate = cases.length === 0 ? 1 : passedCount / cases.length;
  return {
    suite: ctx.suite,
    cases,
    passRate: Math.round(rate * 1000) / 1000,
    passed: rate >= threshold,
    runKey: ctx.runKey,
    startedAt: ctx.startedAt,
    endedAt: new Date().toISOString(),
  };
}

// ── retrieval eval ─────────────────────────────────────────────────────────

export interface RetrievalEvalInput extends Omit<EvalRunOptions, 'telemetry' | 'agent'> {
  retrieve(query: string, topK: number): Promise<Array<{ ref: string; content: string }>>;
  cases: EvalCase<string, string>[]; // given: query; expect: substring of the right doc
  topK?: number;
  threshold?: number;
}

export async function evalRetrieval(input: RetrievalEvalInput): Promise<EvalResult> {
  const ctx = context('retrieval', input);
  const topK = input.topK ?? 3;
  const threshold = input.threshold ?? 1;
  // retrieval runs no loop, so its cases carry no trace (§6.2)
  const cases = await Promise.all(input.cases.map(async (c): Promise<EvalCaseResult> => {
    const hits = await input.retrieve(c.given, topK);
    const pass = hits.some((h) => h.content.includes(c.expect) || h.ref.startsWith(c.expect));
    return { name: c.name, pass, metric: `top-${topK} contains "${c.expect.slice(0, 40)}"`, detail: pass ? '' : `got: ${hits.map((h) => h.ref).join(', ') || 'nothing'}`, ...(c.id !== undefined ? { id: c.id } : {}) };
  }));
  return report(ctx, cases, threshold);
}

// ── budget eval ────────────────────────────────────────────────────────────

export interface BudgetEvalInput extends EvalRunOptions {
  cases: Array<EvalCase<ScriptedTurn[], { code: string; maxWallMs?: number }>>;
  tools: LoopTool[];
  threshold?: number;
}

export async function evalBudget(input: BudgetEvalInput): Promise<EvalResult> {
  const ctx = context('budget', input);
  const threshold = input.threshold ?? 1;
  const cases = await Promise.all(input.cases.map(async (c): Promise<EvalCaseResult> => {
    const id = c.id ?? c.name;
    const idField = c.id !== undefined ? { id: c.id } : {}; // only an explicit id: the released case shape stays as it was
    const t = caseTrace(ctx, id);
    const provider = new MockProvider(c.given);
    const t0 = Date.now();
    const err = await runLoop('sys', 'go', { provider, tools: input.tools, budget: { maxHops: 6, maxTokens: 1_000, wallMs: 2_000 }, ...t.loop })
      .then(() => null)
      .catch((e: unknown) => e as { code?: string });
    const wall = Date.now() - t0;
    if (!err) return { name: c.name, pass: false, metric: 'expected a budget error', detail: 'loop completed without hitting a cap', ...idField, ...t.ids };
    const codeOk = err.code === c.expect.code;
    const wallOk = c.expect.maxWallMs === undefined || wall <= c.expect.maxWallMs;
    return { name: c.name, pass: codeOk && wallOk, metric: `${c.expect.code} within ${c.expect.maxWallMs ?? '∞'}ms`, detail: `code=${err.code ?? 'none'}, wall=${wall}ms`, ...idField, ...t.ids };
  }));
  return report(ctx, cases, threshold);
}

// ── authoring eval ─────────────────────────────────────────────────────────

/** A judge returns its error list, or the list plus scores in [0, 1] (phase 8 D1). */
export type AuthoringJudgeOutcome = string[] | { errors: string[]; scores?: Record<string, number> };

export interface AuthoringEvalInput extends EvalRunOptions {
  cases: Array<{
    name: string;
    /** case id in the eval run (default `name`) */
    id?: string;
    /** scripted (mock) or live provider */
    provider: Provider;
    /** tools the loop may use — the validator tool is the ground truth */
    tools: LoopTool[];
    /** validates the FINAL answer or the last draft (returns errors; empty = valid) */
    judge: (result: { answer: string; messages: unknown[] }) => AuthoringJudgeOutcome;
    budget?: { maxHops?: number; maxTokens?: number; wallMs?: number };
    /** task instruction handed to the agent (default: a generic draft-and-validate ask) */
    prompt?: string;
    systemPrompt?: string;
  }>;
  threshold?: number;
}

export async function evalAuthoring(input: AuthoringEvalInput): Promise<EvalResult> {
  const ctx = context('authoring', input);
  const threshold = input.threshold ?? 1;
  const cases: EvalCaseResult[] = [];
  for (const c of input.cases) {
    const id = c.id ?? c.name;
    const idField = c.id !== undefined ? { id: c.id } : {};
    const t = caseTrace(ctx, id);
    try {
      const result = await runLoop(c.systemPrompt ?? 'You draft specs. Always call spec.draft then spec.validate before answering.', c.prompt ?? 'Draft a spec from the available docs and validate it.', { provider: c.provider, tools: c.tools, ...(c.budget ? { budget: c.budget } : {}), ...t.loop });
      const outcome = c.judge({ answer: result.answer, messages: result.messages });
      const errors = Array.isArray(outcome) ? outcome : outcome.errors;
      const scores = Array.isArray(outcome) ? undefined : outcome.scores;
      cases.push({ name: c.name, pass: errors.length === 0, metric: 'validator ground-truth', detail: errors.length ? errors.join('; ').slice(0, 200) : '', ...idField, ...(scores !== undefined ? { scores: { ...scores } } : {}), ...t.ids });
    } catch (err) {
      cases.push({ name: c.name, pass: false, metric: 'loop completed', detail: err instanceof Error ? err.message : String(err), ...idField, ...t.ids });
    }
  }
  return report(ctx, cases, threshold);
}
