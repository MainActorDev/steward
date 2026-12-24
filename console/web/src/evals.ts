/** Evals (owner pick E1, sketch evals.js; screen contract §20; plan §6.4, §11.1): the pure parts of the eval screens —
 *  number formats, the verdict pill, the one gate summary text (§20.4), refs and ids as shown, the URL state of the
 *  suite page, the project-switch landing and the nav's feature check. */
import { ref } from 'vue';
import { budgetRoutesMissing } from '@/budget';
import type { EvalGate, EvalVerdict } from '@/api/types';
import type { EvalSuiteFilter } from '@/api/queries';
import { mid, num } from '@/format';

/** a pass rate (§20 conventions): a percentage with at most one decimal ("86%", "94.5%"); "—" when unknown */
export function evalPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1).replace(/\.0$/, '')}%`;
}
/** a score mean or minimum: two decimals ("0.79") */
export const score2 = (v: number): string => v.toFixed(2);
/** a pass-rate drop in points ("5 pts") from a 0..1 share */
export const pts = (v: number): string => `${Math.round(v * 1000) / 10} pts`;

/** a verdict is always a pill with an icon and a word (§20): Pass (success), Fail (danger), No gate (neutral) */
export function verdictPill(v: EvalVerdict): { status: 'ok' | 'error' | 'skipped'; label: 'Pass' | 'Fail' | 'No gate' } {
  return v === 'pass' ? { status: 'ok', label: 'Pass' } : v === 'fail' ? { status: 'error', label: 'Fail' } : { status: 'skipped', label: 'No gate' };
}

/** a git ref as summaries show it: `refs/heads/` dropped (§20.4), anything else as is */
export const shortRef = (gitRef: string): string => gitRef.replace(/^refs\/heads\//, '');
/** a ref in a runs table's Git cell (sketch evals.js:152): `refs/heads/` and a trailing `/merge` dropped
 *  (`refs/pull/412/merge` → `refs/pull/412`); the full ref stays in the cell's `title` */
export const shortGitRef = (gitRef: string): string => shortRef(gitRef).replace(/\/merge$/, '');

/** an eval run id in a crumb: shortened in the middle (§20.1, as every id in sketch A) */
export const shortRunId = (id: string): string => mid(id);

export interface SummaryPart { text: string; mono?: boolean }
/** the gate summary (§20.4), as parts so alias and ref render monospace: "pass rate ≥ 90% · helpfulness ≥ 0.80 ·
 *  vs `prod` on `main`: drop ≤ 5 pts, no new failures"; each rule only when set, in D5 order; null = no gate */
export function gateSummaryParts(g: EvalGate | null): SummaryPart[][] | null {
  if (!g) return null;
  const out: SummaryPart[][] = [];
  if (g.minPassRate !== undefined) out.push([{ text: `pass rate ≥ ${evalPct(g.minPassRate)}` }]);
  for (const [k, v] of Object.entries(g.minScores ?? {})) out.push([{ text: `${k} ≥ ${score2(v)}` }]);
  if (g.baseline) {
    out.push([
      { text: 'vs ' }, { text: g.baseline.alias, mono: true }, { text: ' on ' }, { text: shortRef(g.baseline.ref), mono: true },
      { text: `: drop ≤ ${pts(g.baseline.maxPassRateDrop)}${g.baseline.noNewFailures ? ', no new failures' : ''}` },
    ]);
  }
  return out;
}
export const NO_GATE_TEXT = 'No gate — recorded only';
/** the same summary as plain text (`title`s, the clear-gate dialog's "Current gate: …") */
export function gateSummaryText(g: EvalGate | null): string {
  const p = gateSummaryParts(g);
  return p ? p.map((rule) => rule.map((x) => x.text).join('')).join(' · ') : NO_GATE_TEXT;
}

/** the CI snippet of the empty suites list (§20.2) and the command its "Copy command" copies */
export const EVAL_COMMAND = 'npx steward-eval post eval-results.json --junit junit.xml';
export const EVAL_SNIPPET = `# CI step, after your eval script wrote eval-results.json\n${EVAL_COMMAND}\n# env: STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY (a key of scope evals)`;
export const EVALS_DOCS = 'https://github.com/MainActorDev/steward/blob/main/docs/console.md#evals-and-ci-gates';

/** "about 9,200": approximate case counts round to the hundred (the sketch's delete dialog and callout) */
export const aboutCases = (n: number): string => num(Math.round(n / 100) * 100);

/** the suite page's URL state (§20.1): `?range=30|90|365` (30 by default, as the sketch: evals.js `range()` and the
 *  "30 days ago" axis label; always sent, so the server's own 90-day default never applies), `?ver=<n>` (a version of
 *  the suite's agent), `?tbl=1` (the text table instead of the chart) */
export function suiteFilterOf(query: Record<string, unknown>, agentId: string | null): EvalSuiteFilter {
  const r = query['range'];
  const range = r === '90' || r === '365' ? r : '30';
  const ver = typeof query['ver'] === 'string' && query['ver'] !== '' && agentId !== null ? query['ver'] : null;
  return { range, agent: ver !== null ? agentId : null, version: ver };
}

/** eval pages: switching project from a suite, run or case page lands on the new project's suites list (§20.1) */
export const EVAL_PAGES: ReadonlySet<string> = new Set(['eval-suite', 'eval-run', 'eval-case']);
export const EVAL_ROUTES: readonly string[] = ['evals', 'eval-suite', 'eval-run', 'eval-case'];

/** the nav's Evals entry (§20.1, as Budgets): shown once the suites list answered, or failed for another reason (the
 *  page shows that problem); hidden while unknown and when the server has no eval routes (a Console before 0.6.0) —
 *  on an evals page itself it shows while the answer is unknown */
export function evalsAvailable(isSuccess: boolean, error: unknown, onEvalsPage = false): boolean {
  if (isSuccess) return true;
  if (error !== null && error !== undefined) return !budgetRoutesMissing(error);
  return onEvalsPage;
}

/** the suite that was just deleted (§20.2 "deleted"): the suites list shows its callout until the project changes */
export interface DeletedSuite { pid: string; suite: string; runs: number; approxCases: number }
export const lastDeleted = ref<DeletedSuite | null>(null);
