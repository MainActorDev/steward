/** The version diff (plan §13b Done-when 6, p7; screen contract §19.6, §19.13 item 3): computed in the browser from
 *  two version answers, with no dependency. The prompt diff trims the common first and last lines, then runs a line
 *  LCS over the middle; above `DIFF_CELL_CAP` cells it refuses ("too large to compare line by line") instead of
 *  building a table that a 32 KiB prompt of one-character lines would grow to 512 MiB. The field changes (model,
 *  tools, params) are data here; the page renders them as text, never HTML. */
import type { AgentConfig } from '@/api/types';

/** p7: ~40 ms at the cap (2,000 × 2,000 lines); the worst case inside the 32 KiB limit is refused in ~1 ms */
export const DIFF_CELL_CAP = 4_000_000;

export type DiffMark = ' ' | '+' | '-';
export type DiffLine = { mark: DiffMark; text: string };
export type PromptDiff =
  | { tooLarge: false; lines: DiffLine[]; added: number; removed: number }
  | { tooLarge: true; cells: number };

export function lineDiff(a: string, b: string, cap: number = DIFF_CELL_CAP): PromptDiff {
  const x = a.split('\n'), y = b.split('\n');
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let ex = x.length, ey = y.length;
  while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
  const n = ex - s, m = ey - s;
  const cells = n * m;
  if (cells > cap) return { tooLarge: true, cells };
  // under the cap min(n, m) ≤ 2,000, so an LCS length always fits 16 bits
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = L[i]!, below = L[i + 1]!, xi = x[s + i];
    for (let j = m - 1; j >= 0; j--) row[j] = xi === y[s + j] ? below[j + 1]! + 1 : Math.max(below[j]!, row[j + 1]!);
  }
  const mid: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[s + i] === y[s + j]) { mid.push({ mark: ' ', text: x[s + i]! }); i++; j++; }
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) mid.push({ mark: '-', text: x[s + i++]! });
    else mid.push({ mark: '+', text: y[s + j++]! });
  }
  while (i < n) mid.push({ mark: '-', text: x[s + i++]! });
  while (j < m) mid.push({ mark: '+', text: y[s + j++]! });
  const lines = [...x.slice(0, s).map((t): DiffLine => ({ mark: ' ', text: t })), ...mid, ...x.slice(ex).map((t): DiffLine => ({ mark: ' ', text: t }))];
  return { tooLarge: false, lines, added: mid.filter((l) => l.mark === '+').length, removed: mid.filter((l) => l.mark === '-').length };
}

export type ParamValue = AgentConfig['params'][string];
export interface FieldChanges {
  model: { from: string; to: string } | null;
  tools: { added: string[]; removed: string[] };
  params: Array<{ key: string; kind: 'added'; to: ParamValue } | { key: string; kind: 'removed' } | { key: string; kind: 'changed'; from: ParamValue; to: ParamValue }>;
}

/** §19.6 "Fields": each only when it changed; params keys sorted */
export function fieldChanges(a: AgentConfig, b: AgentConfig): FieldChanges {
  const params: FieldChanges['params'] = [];
  for (const key of [...new Set([...Object.keys(a.params), ...Object.keys(b.params)])].sort()) {
    const inA = Object.hasOwn(a.params, key), inB = Object.hasOwn(b.params, key);
    if (!inA) params.push({ key, kind: 'added', to: b.params[key]! });
    else if (!inB) params.push({ key, kind: 'removed' });
    else if (a.params[key] !== b.params[key]) params.push({ key, kind: 'changed', from: a.params[key]!, to: b.params[key]! });
  }
  return {
    model: a.model !== b.model ? { from: a.model, to: b.model } : null,
    tools: { added: b.tools.filter((t) => !a.tools.includes(t)), removed: a.tools.filter((t) => !b.tools.includes(t)) },
    params,
  };
}

export const noFieldChange = (f: FieldChanges): boolean => !f.model && !f.tools.added.length && !f.tools.removed.length && !f.params.length;
