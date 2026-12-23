/** The ONE eval-gate verdict function (phase-8 plan D2, D5, D6, D26). Pure: it reads only what the store already
 *  resolved (the run's aggregates and failing case ids, the gate, the baseline resolution) and never touches the
 *  database, so `POST /v1/evals` and the read-only "Test this gate" route (owner-approved addition E2) compute the
 *  same answer by construction. The Console never re-judges a case: `pass` and `scores` are the harness's (D2); this
 *  computes aggregates and compares them with the gate's thresholds.
 *
 *  Reasons are plain lines of numbers and case ids (the CLI prints them in public CI logs, D23); singular/plural
 *  agree; at most 20 case ids per reason, then "and N more". Wire names follow D5: `minPassRate`, `minScores`,
 *  `baseline.{alias, ref, maxPassRateDrop, noNewFailures}`, `onMissingBaseline`. */

import { createHash } from 'node:crypto';

export const DEFAULT_BASELINE_REF = 'refs/heads/main';
/** md5('null'): the ETag of a suite with no gate (the 0009 column DEFAULT, D25) */
export const NULL_GATE_ETAG = '37a6259cc0c1dae299a7866489dff0bd';
const EPS = 1e-9;
const MAX_IDS = 20;

export interface Gate {
  minPassRate?: number;
  minScores?: Record<string, number>;
  baseline?: { alias: string; ref: string; maxPassRateDrop: number; noNewFailures: boolean };
  onMissingBaseline: 'pass' | 'fail';
}

export type Verdict = 'pass' | 'fail' | 'none';

/** what a run contributes, computed once from the posted cases (or read back from a stored run) */
export interface RunFacts {
  cases: number;
  passed: number;
  scoreMeans: Record<string, number>;
  /** failing case ids in posted order (for "no new failures") */
  failing: readonly string[];
}

export type Baseline =
  /** the gate has no baseline rule */
  | { kind: 'none' }
  /** the gate cannot find its baseline: no agent id on the run, unknown agent, unknown alias (W3) → fail */
  | { kind: 'unresolvable'; why: string }
  /** resolved alias → version, but no passing run on that ref yet → `onMissingBaseline` */
  | { kind: 'missing'; alias: string; version: string; ref: string }
  | { kind: 'found'; runId: string; alias: string; version: string; ref: string; cases: number; passed: number; passing: ReadonlySet<string> };

export interface VerdictResult {
  verdict: Verdict;
  reasons: string[];
  /** the baseline block of the answer (`null` unless a baseline run was compared) */
  baseline: { runId: string; alias: string; version: string; ref: string; passRate: number } | null;
  /** case ids that pass in the baseline run and fail here (empty without a found baseline) */
  newlyFailing: string[];
}

/** 3 decimals, as every number in a reason line */
export const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
const idList = (ids: readonly string[]): string => `${ids.slice(0, MAX_IDS).join(', ')}${ids.length > MAX_IDS ? ` and ${ids.length - MAX_IDS} more` : ''}`;

/** aggregates of posted cases: pass count, score means per name (over the cases that carry that score) */
export function runFacts(cases: readonly { id: string; pass: boolean; scores?: Record<string, number> }[]): RunFacts {
  const sums = new Map<string, { s: number; n: number }>();
  let passed = 0;
  const failing: string[] = [];
  for (const c of cases) {
    if (c.pass) passed++;
    else failing.push(c.id);
    for (const [k, v] of Object.entries(c.scores ?? {})) {
      const e = sums.get(k) ?? { s: 0, n: 0 };
      e.s += v; e.n++;
      sums.set(k, e);
    }
  }
  const scoreMeans: Record<string, number> = {};
  for (const k of [...sums.keys()].sort()) { const e = sums.get(k)!; scoreMeans[k] = e.s / e.n; }
  return { cases: cases.length, passed, scoreMeans, failing };
}

export const passRate = (f: { cases: number; passed: number }): number => (f.cases === 0 ? 0 : f.passed / f.cases);

export function computeVerdict(gate: Gate | null, run: RunFacts, base: Baseline): VerdictResult {
  if (gate === null) return { verdict: 'none', reasons: [], baseline: null, newlyFailing: [] };
  const fails: string[] = [];
  const notes: string[] = [];
  const rate = passRate(run);
  if (gate.minPassRate !== undefined && rate + EPS < gate.minPassRate) fails.push(`pass rate ${r3(rate)} is below the gate's ${gate.minPassRate}`);
  for (const [name, min] of Object.entries(gate.minScores ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const mean = run.scoreMeans[name];
    if (mean === undefined) fails.push(`score ${name}: no case carries it (the gate needs a mean of ${min})`);
    else if (mean + EPS < min) fails.push(`score ${name} mean ${r3(mean)} is below the gate's ${min}`);
  }
  let baseline: VerdictResult['baseline'] = null;
  let newlyFailing: string[] = [];
  if (gate.baseline) {
    const b = gate.baseline;
    if (base.kind === 'unresolvable' || base.kind === 'none') {
      fails.push(`gate cannot resolve its baseline: ${base.kind === 'none' ? 'no baseline was read' : base.why}`);
    } else if (base.kind === 'missing') {
      const line = `no baseline: no passing run yet on ${base.ref} for ${base.alias} (v${base.version}); the first passing gated run on that ref becomes the baseline`;
      if (gate.onMissingBaseline === 'fail') fails.push(line);
      else notes.push(line);
    } else {
      const baseRate = passRate(base);
      baseline = { runId: base.runId, alias: base.alias, version: base.version, ref: base.ref, passRate: baseRate };
      const drop = baseRate - rate;
      if (drop > b.maxPassRateDrop + EPS) {
        fails.push(`pass rate ${r3(rate)} is ${r3(drop)} below ${base.alias} (v${base.version}) on ${base.ref}, run ${base.runId.slice(0, 8)} (${r3(baseRate)})`);
      }
      newlyFailing = run.failing.filter((id) => base.passing.has(id));
      if (b.noNewFailures && newlyFailing.length > 0) {
        const n = newlyFailing.length;
        fails.push(`${n} ${plural(n, 'case passes', 'cases pass')} on ${base.ref} and ${plural(n, 'fails', 'fail')} here: ${idList(newlyFailing)}`);
      }
    }
  }
  return { verdict: fails.length ? 'fail' : 'pass', reasons: [...fails, ...notes], baseline, newlyFailing };
}

/** canonical text of a gate (keys sorted at every level) → the strong ETag (D25); `null` → md5('null') */
export function canonicalGate(gate: Gate | null): string {
  const sort = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(sort);
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
  };
  return JSON.stringify(sort(gate));
}

export const gateEtag = (gate: Gate | null): string => createHash('md5').update(canonicalGate(gate)).digest('hex');
