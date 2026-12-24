/** The gate dialog's form (screen contract §20.5; sketch evals.js:314-344): the gate in D5's wire names ↔ the fields as
 *  typed (percent for pass rate and drop, 0–1 for score minimums), the checks the fields show, and the mapping of a
 *  `400 GATE_INVALID` path onto a field. Pure, so every state of the dialog is unit-tested. */
import type { EvalGateInput } from '@/api/queries';
import type { EvalGate } from '@/api/types';

const DEFAULT_REF = 'refs/heads/main';

export interface ScoreRule { name: string; min: string }
export interface GateForm {
  minPassRate: string;
  scores: ScoreRule[];
  baselineOn: boolean;
  alias: string;
  ref: string;
  maxDrop: string;
  noNewFailures: boolean;
  onMissing: 'pass' | 'fail';
}
export type GateField = 'minPassRate' | 'scores' | 'alias' | 'ref' | 'maxDrop';
export type GateErrors = Partial<Record<GateField, string>> & { scoreRows?: Record<number, string> };

const pctText = (v: number): string => String(Math.round(v * 1000) / 10);
const minText = (v: number): string => v.toFixed(2);

/** the form for an existing gate, or a first gate's drawn defaults (§20.5: pass rate 90 %, compare with `prod` on
 *  `refs/heads/main`, drop ≤ 5 pts, no new failures, skip when no baseline) — `prod` when the agent has it, else its first
 *  alias */
export function formOf(gate: EvalGate | null, aliases: string[]): GateForm {
  const alias = gate?.baseline?.alias ?? (aliases.includes('prod') ? 'prod' : aliases[0] ?? '');
  if (!gate) return { minPassRate: '90', scores: [], baselineOn: alias !== '', alias, ref: DEFAULT_REF, maxDrop: '5', noNewFailures: true, onMissing: 'pass' };
  return {
    minPassRate: gate.minPassRate !== undefined ? pctText(gate.minPassRate) : '',
    scores: Object.entries(gate.minScores ?? {}).map(([name, v]) => ({ name, min: minText(v) })),
    baselineOn: gate.baseline !== undefined,
    alias,
    ref: gate.baseline?.ref ?? DEFAULT_REF,
    maxDrop: gate.baseline ? pctText(gate.baseline.maxPassRateDrop) : '5',
    noNewFailures: gate.baseline?.noNewFailures ?? true,
    onMissing: gate.onMissingBaseline,
  };
}

const num = (s: string): number | null => (/^\s*-?\d+(\.\d+)?\s*$/.test(s) ? Number(s) : null);
export const MSG = {
  pct: 'Between 0 and 100.',
  score: 'A score minimum is between 0 and 1.',
  ref: 'A git ref starting with refs/ (e.g. refs/heads/main).',
} as const;

/** the checks the fields show (the same bounds as the server's D5 schema); empty pass rate = no pass-rate rule */
export function checkForm(f: GateForm): GateErrors {
  const e: GateErrors = {};
  if (f.minPassRate.trim() !== '') { const v = num(f.minPassRate); if (v === null || v < 0 || v > 100) e.minPassRate = MSG.pct; }
  f.scores.forEach((r, i) => { const v = num(r.min); if (v === null || v < 0 || v > 1) (e.scoreRows ??= {})[i] = MSG.score; });
  if (f.baselineOn) {
    if (!/^refs\/[^\s]+$/.test(f.ref.trim()) || f.ref.trim().length < 6) e.ref = MSG.ref;
    const d = num(f.maxDrop); if (d === null || d < 0 || d > 100) e.maxDrop = MSG.pct;
  }
  return e;
}
export const errorCount = (e: GateErrors): number => (['minPassRate', 'alias', 'ref', 'maxDrop'] as const).filter((k) => e[k]).length + Object.keys(e.scoreRows ?? {}).length;

/** the body the dialog sends (D5 names; the server fills defaults and answers the normalised gate) */
export function gateInputOf(f: GateForm): EvalGateInput {
  const out: EvalGateInput = { onMissingBaseline: f.onMissing };
  if (f.minPassRate.trim() !== '') out.minPassRate = Number(f.minPassRate) / 100;
  if (f.scores.length) out.minScores = Object.fromEntries(f.scores.map((r) => [r.name, Number(r.min)]));
  if (f.baselineOn) out.baseline = { alias: f.alias, ref: f.ref.trim(), maxPassRateDrop: Number(f.maxDrop) / 100, noNewFailures: f.noNewFailures };
  return out;
}

/** a `400 GATE_INVALID` path (D5 field names only, §15) → the field it marks; the server names one issue, the dialog's
 *  own checks add the rest. A field only the server refuses shows the server's text after its `gate.<path>: ` prefix. */
export const serverFieldText = (detail: string | null): string | null => (detail ? detail.replace(/^gate(\.[A-Za-z.]+)?: /, '') : null);
export function fieldOfPath(path: string): GateField | null {
  if (path === 'gate.minPassRate') return 'minPassRate';
  if (path.startsWith('gate.minScores')) return 'scores';
  if (path === 'gate.baseline.alias') return 'alias';
  if (path === 'gate.baseline.ref') return 'ref';
  if (path === 'gate.baseline.maxPassRateDrop') return 'maxDrop';
  return null;
}
