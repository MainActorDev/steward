/** Evals (owner pick E1, sketch evals.js; screen contract §20; plan §6.4, §11.1): the pure parts of the eval screens —
 *  number formats, the verdict pill, the one gate summary text (§20.4), refs and ids as shown, the URL state of the
 *  suite page, the project-switch landing and the nav's feature check. */
import { ref } from 'vue';
import { budgetRoutesMissing } from '@/budget';
import type { EvalCaseRow, EvalGate, EvalRunResponse, EvalRunRow, EvalVerdict } from '@/api/types';
import type { EvalSuiteFilter } from '@/api/queries';
import { abs, mid, num, rel } from '@/format';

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

/** an eval run id in a crumb: shortened in the middle, 6 characters each side (§20.1; sketch evals.js:209 `C.mid(run.id, 6)`) */
export const shortRunId = (id: string): string => mid(id, 6);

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

/** the CI snippet of the empty suites list (§20.2) and the command its "Copy command" copies. `--no`: npx runs the
 *  project's own steward-eval and never downloads one (in CI npx assumes `--yes`, and the bare name isn't ours on npm,
 *  so npx with that bare name and no SDK installed would run a stranger's package with the Console key; S7 review N1) */
export const EVAL_COMMAND = 'npx --no -- steward-eval post eval-results.json --junit junit.xml';
export const EVAL_SNIPPET = `# CI step, after your eval script wrote eval-results.json\n${EVAL_COMMAND}\n# env: STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY (a key of scope evals)`;
export const EVALS_DOCS = 'https://github.com/MainActorDev/steward/blob/main/docs/console.md#evals-and-ci-gates';

/** "about 9,200": approximate case counts round to the hundred (the sketch's delete dialog and callout) */
export const aboutCases = (n: number): string => num(Math.round(n / 100) * 100);

/** the suite page's URL state (§20.1): `?range=30|90|365` (30 by default, as the sketch: evals.js `range()` and the
 *  "30 days ago" axis label; always sent, so the server's own 90-day default never applies), `?ver=<n>` with
 *  `&agent=<id>` (the API takes them together; the page writes both, so a deep link loads the suite once — owner ruling),
 *  `?tbl=1` (the text table instead of the chart) */
export function suiteFilterOf(query: Record<string, unknown>): EvalSuiteFilter {
  const r = query['range'];
  const range = r === '90' || r === '365' ? r : '30';
  const ver = typeof query['ver'] === 'string' && query['ver'] !== '' ? query['ver'] : null;
  const agent = typeof query['agent'] === 'string' && query['agent'] !== '' ? query['agent'] : null;
  return ver !== null && agent !== null ? { range, agent, version: ver } : { range, agent: null, version: null };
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

// ------------------------------------------------------------------ run page (§20.12; chunk C builds the page on these)
/** the run page title's time: absolute UTC without the zone word (sketch evals.js:218, "2026-12-18 09:15:00") */
export const runTitleTime = (iso: string): string => abs(iso).replace(/ UTC$/, '');

/** the verdict banner (E1): tone, icon status and title "Failed the gate · 86% (172 of 200 cases)" */
export function verdictBanner(run: Pick<EvalRunRow, 'verdict' | 'passRate' | 'passed' | 'cases'>): { tone: 'success' | 'danger' | 'info'; title: string } {
  const word = run.verdict === 'pass' ? 'Passed the gate' : run.verdict === 'fail' ? 'Failed the gate' : 'No gate: recorded only';
  return { tone: run.verdict === 'pass' ? 'success' : run.verdict === 'fail' ? 'danger' : 'info', title: `${word} · ${evalPct(run.passRate)} (${num(run.passed)} of ${num(run.cases)} cases)` };
}

type RunAnswer = EvalRunResponse['run'];
/** the baseline line under the reasons (§20.12, sketch evals.js:193-198), from the run's own gate snapshot:
 *  no rule → "No baseline rule on this gate."; none yet → "No baseline: no passing run of `agent` v7 (prod) on
 *  `ref` yet." (owner-approved G3: `aliasVersion`); found → "vs `prod` (v7) on `ref`, run <time, link> · 93%" (G2) */
export type BaselineLine =
  | { kind: 'norule' }
  | { kind: 'none'; agentId: string | null; version: string | null; alias: string; ref: string }
  | { kind: 'found'; alias: string; version: string; ref: string; runId: string; receivedAt: string | null; passRate: number };
export function baselineLine(run: Pick<RunAnswer, 'gate' | 'baseline' | 'agentId' | 'aliasVersion'>): BaselineLine {
  const rule = run.gate?.baseline;
  if (!rule) return { kind: 'norule' };
  const b = run.baseline;
  if (!b) return { kind: 'none', agentId: run.agentId, version: run.aliasVersion, alias: rule.alias, ref: rule.ref };
  return { kind: 'found', alias: b.alias, version: b.version, ref: b.ref, runId: b.runId, receivedAt: b.receivedAt, passRate: b.passRate };
}

/** a case's Trace cell (§20.12, sketch evals.js:199): "Open run" (its run is stored in this project) · "run in another
 *  project" (stored in the readable `traceProject`, D28) · muted "run not stored" (`runStored: false`) · muted
 *  "no trace" (no trace or run id) */
export type TraceCell = { kind: 'open'; href: string } | { kind: 'xproj'; href: string; project: string } | { kind: 'notstored' } | { kind: 'none' };
export function traceCell(c: Pick<EvalCaseRow, 'traceId' | 'runId' | 'runStored'>, pid: string, traceProject: string | null): TraceCell {
  if (!c.runId || !c.traceId) return { kind: 'none' };
  if (!c.runStored || traceProject === null) return { kind: 'notstored' };
  const href = `/p/${encodeURIComponent(traceProject)}/runs/${encodeURIComponent(c.runId)}`;
  return traceProject === pid ? { kind: 'open', href } : { kind: 'xproj', href, project: traceProject };
}

/** relative time on eval surfaces: as the shared `rel`, but under 60 s "just now" (owner ruling: the gate card's
 *  "Set just now by Ana Lima", §20.5 "saved"); scoped here so the other screens and their baselines keep `rel` */
export function evalRel(iso: string | null | undefined, now: number = Date.now()): { text: string; title: string | null } {
  const r = rel(iso, now);
  if (!iso) return r;
  const d = now - Date.parse(iso);
  return d >= -60_000 && d < 60_000 ? { text: 'just now', title: r.title } : r;
}

// ------------------------------------------------------------------ released screens (8.3 S9)
/** the eval-run count of the runs / errors answer (`evalRuns`, owner ruling G5): "312"; capped at the server's 1,000 →
 *  "1,000+"; the toggle's line reads "312 eval runs hidden" or, while included, "including 312 eval runs" (evals.js:380) */
export const evalRunsCount = (h: { count: number; capped: boolean }): string => (h.capped ? `${num(h.count)}+` : num(h.count));
export function evalRunsText(h: { count: number; capped: boolean; included: boolean }): string {
  const w = h.count === 1 && !h.capped ? 'eval run' : 'eval runs';
  return h.included ? `including ${evalRunsCount(h)} ${w}` : `${evalRunsCount(h)} ${w} hidden`;
}
/** the toggle's URL state on Runs and Errors */
export const includeEvalOf = (query: Record<string, unknown>): boolean => query['includeEval'] === '1';

/** System › Eval data purge (sketch evals.js:408-414, S12) from `evalPurge`: idle; running since `startedAt`; waiting
 *  because this instance runs no background jobs; retrying after a failed batch (its code and when) */
export type PurgeLine =
  | { kind: 'idle' }
  | { kind: 'running'; left: string; startedAt: string | null }
  | { kind: 'off'; left: string }
  | { kind: 'error'; left: string; code: string; at: string };
export function purgeLine(p: { runs: number; approxCases: number; startedAt: string | null; waiting: 'jobs_off' | null; lastError: { at: string; code: string } | null }): PurgeLine {
  if (p.runs === 0) return { kind: 'idle' };
  const left = `${num(p.runs)} ${p.runs === 1 ? 'run' : 'runs'}, about ${aboutCases(p.approxCases)} case rows left`;
  if (p.waiting === 'jobs_off') return { kind: 'off', left };
  if (p.lastError) return { kind: 'error', left, code: p.lastError.code, at: p.lastError.at };
  return { kind: 'running', left, startedAt: p.startedAt };
}

/** the project delete preview's eval line (sketch evals.js:375, S8): suites and runs from the preview's per-table rows,
 *  the case rows from `approxEvalCases` rounded to thousands as drawn (hundreds below 1,000, never "about 0"); null when
 *  the project has no eval data */
export function evalDataLine(p: { rows: Record<string, number>; approxEvalCases: number }): string | null {
  const suites = p.rows['eval_suites'] ?? 0;
  const runs = p.rows['eval_runs'] ?? 0;
  if (!suites && !runs) return null;
  const cases = p.approxEvalCases >= 1000 ? num(Math.round(p.approxEvalCases / 1000) * 1000) : aboutCases(p.approxEvalCases);
  return `${num(suites)} ${suites === 1 ? 'suite' : 'suites'}, ${num(runs)} ${runs === 1 ? 'run' : 'runs'}, about ${cases} case rows`;
}
