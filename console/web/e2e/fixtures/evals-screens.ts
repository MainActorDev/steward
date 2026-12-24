/** Stage 8.3 evals screens (owner pick E1; sketch evals.js) for the vision pairs and G5: every eval answer stubbed with
 *  the sketch's sample data (the web's unit fixture `src/components/evalsSample.ts`, itself drawn from evals.js:16-49:
 *  support-replies' 46 runs with the newest failing on PR 412 against the prod baseline), times relative to the stub's
 *  clock, so a pair compares like for like. The answers have the 8.2 server's shapes (read/schemas.ts). */
import type { Page, Route } from '@playwright/test';
import { NULL_ETAG, SUP_RUNS, SUPPORT_GATE, suites, supportRuns, supportSuite } from '../../src/components/evalsSample.ts';

const EV = /^\/api\/projects\/support-bot\/evals(?:\/([^/]+)(?:\/(runs|cases|gate|delete-preview)(?:\/([^/]+)(?:\/(cases))?)?)?)?$/;
const json = (b: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
export const LONG_CASE = 'locale/pt-BR/refund-request-after-31-days-with-partial-shipment-and-gift-card-balance-split-across-two-orders-escalate-x';
const RUN = SUP_RUNS[0]!;
const BASE = SUP_RUNS[2]!;

function runAnswer() {
  return {
    run: { ...RUN, startedAt: new Date(Date.parse(RUN.receivedAt) - 328_000).toISOString(), endedAt: RUN.receivedAt, traceProject: 'support-bot', scoreMeans: { helpfulness: 0.79, tone: 0.9 },
      reasons: ['pass rate 86% is below the minimum 90%', 'helpfulness mean 0.79 is below 0.80', 'pass rate dropped 7 pts vs the baseline (max 5)', '5 cases fail that passed on the baseline'],
      gate: SUPPORT_GATE, gateSetAt: null, baseline: { runId: BASE.id, alias: 'prod', version: '7', ref: 'refs/heads/main', passRate: 0.93, receivedAt: BASE.receivedAt }, aliasVersion: '7', failing: 28, newlyFailing: 5 },
    detailRetentionDays: 30,
  };
}
function casesAnswer(failing: boolean) {
  const ids = [LONG_CASE, 'order/lookup-before-promise-03', 'locale/es-greeting-02', 'refund/no-receipt-01', 'refund/partial-12', 'tone/angry-customer-04'];
  const fail = Array.from({ length: 28 }, (_, i) => ({
    id: ids[i] ?? `refund/case-${String(i).padStart(3, '0')}`, pass: false, scores: { helpfulness: 0.52 + (i % 5) / 100, tone: 0.9 }, metric: 'judge: policy',
    detail: 'Promised a full refund after 30 days; the policy allows store credit only.', detailDeleted: false, traceId: 'ab'.repeat(16), runId: `run_${(4000 + i).toString(36)}c9e1`, runStored: i !== 3, newlyFailing: i < 5,
  }));
  const pass = Array.from({ length: 172 }, (_, i) => ({ id: `faq/case-${String(i).padStart(3, '0')}`, pass: true, scores: { helpfulness: 0.86 + (i % 7) / 100, tone: 0.92 }, metric: null, detail: null, detailDeleted: false, traceId: 'cd'.repeat(16), runId: `run_${(5000 + i).toString(36)}c9e1`, runStored: true, newlyFailing: false }));
  const all = failing ? fail : [...fail, ...pass];
  return { total: failing ? 28 : 200, failing: 28, detailRetentionDays: 30, traceProject: 'support-bot', next: all.length > 50 ? 'p2' : null, cases: all.slice(0, 50) };
}
function caseHistory(id: string) {
  return { caseId: id, runs: SUP_RUNS.slice(0, 30).map((r, i) => ({ runId: r.id, receivedAt: r.receivedAt, agentId: r.agentId, agentVersion: r.agentVersion, gitSha: r.gitSha, gitRef: r.gitRef, verdict: r.verdict, pass: i === 0 ? false : (i * 7 + id.length) % 11 !== 0 })) };
}

/* ---- the sketch's other suites (evals.js:44-49): triage-routing (640 runs in 90 days, 1,000 cases a run: the daily
 * trend and the 1,000-case run), retrieval-kb (no gate, no agent), and support-replies' passing baseline run ---- */
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.now();
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const rid = (tag: string, i: number): string => `${tag}-0000-4000-8000-${String(i).padStart(12, '0')}`;
let seed = 7;
const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const TRIAGE_GATE = suites().suites[1]!.gate!;
const TR = Array.from({ length: 640 }, (_, i) => {
  const t = 40 * MIN + i * 3.3 * HOUR;
  const passed = i === 0 ? 903 : 930 + Math.floor(rnd() * 60);
  const ref = i % 5 ? 'refs/heads/main' : `refs/pull/${900 - i}/merge`;
  return { id: i === 0 ? '1d2c3b4a-0000-4000-8000-000000000640' : rid('1d2c3b4a', i), receivedAt: ago(t), gitSha: `b${String(i).padStart(6, '0')}`, gitRef: ref,
    agentId: 'triage', agentVersion: i < 1 ? '312' : '311', agentAlias: null, verdict: passed >= 930 ? 'pass' : 'fail', passRate: passed / 1000, cases: 1000, passed,
    baselineRunId: null as string | null, baselineReceivedAt: null as string | null };
});
const RK = Array.from({ length: 9 }, (_, i) => ({
  id: i === 0 ? '3f4e5d6c-0000-4000-8000-000000000009' : rid('3f4e5d6c', i), receivedAt: ago(5 * HOUR + i * 3 * DAY), gitSha: `c${String(i).padStart(6, '0')}`, gitRef: 'refs/heads/main',
  agentId: null, agentVersion: null, agentAlias: null, verdict: 'none', passRate: (58 + (i % 3)) / 64, cases: 64, passed: 58 + (i % 3), baselineRunId: null, baselineReceivedAt: null,
}));
RK[0]!.passRate = 0.906; RK[0]!.passed = 58;
function triageSuite() {
  const s = suites().suites[1]!;
  const days = new Map<string, number[]>();
  for (const r of TR) { const d = r.receivedAt.slice(0, 10); days.set(d, [...(days.get(d) ?? []), r.passRate]); }
  const buckets = [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, v]) => ({
    day, runs: v.length, meanPassRate: Math.round((v.reduce((x, y) => x + y, 0) / v.length) * 1000) / 1000, minPassRate: Math.min(...v), maxPassRate: Math.max(...v),
    pass: v.filter((x) => x >= 0.93).length, fail: v.filter((x) => x < 0.93).length, none: 0,
  }));
  return { suite: 'triage-routing', gate: s.gate, gateEtag: s.gateEtag, gateUpdatedAt: s.gateUpdatedAt, gateUpdatedBy: s.gateUpdatedBy, lastRunAt: s.lastRunAt, runs30d: 218, total: 640,
    trend: { range: 90, runs: 640, mode: 'daily', points: [], buckets },
    versions: [{ agentId: 'triage', agentVersion: '312', runs: 1, meanPassRate: 0.903, lastRunAt: TR[0]!.receivedAt, scoreMeans: {} },
      { agentId: 'triage', agentVersion: '311', runs: 639, meanPassRate: 0.959, lastRunAt: TR[1]!.receivedAt, scoreMeans: {} }] };
}
function kbSuite() {
  const s = suites().suites[3]!;
  return { suite: 'retrieval-kb', gate: null, gateEtag: NULL_ETAG, gateUpdatedAt: null, gateUpdatedBy: null, lastRunAt: s.lastRunAt, runs30d: 9, total: 9,
    trend: { range: 30, runs: 9, mode: 'runs', points: [...RK].reverse().map((r) => ({ runId: r.id, receivedAt: r.receivedAt, passRate: r.passRate, verdict: r.verdict, agentVersion: null, gitRef: r.gitRef })), buckets: [] },
    versions: [] };
}
const page = <T,>(rows: T[], total: number, cursor: string | null) => (cursor ? { runs: rows.slice(25, 50), total, next: null } : { runs: rows.slice(0, 25), total, next: total > 25 ? 'page-2' : null });
function otherRun(suite: string, runId: string) {
  if (suite === 'triage-routing') {
    const r = TR.find((x) => x.id === runId) ?? TR[0]!;
    // as drawn (evals-e1-run1k): one reason and no baseline run yet for the alias's version
    return { run: { ...r, startedAt: new Date(Date.parse(r.receivedAt) - 180_000).toISOString(), endedAt: r.receivedAt, traceProject: 'support-bot', scoreMeans: {},
      reasons: ['pass rate 90.3% is below the minimum 93%'], gate: TRIAGE_GATE, gateSetAt: null,
      baseline: null, aliasVersion: '311', failing: 1000 - r.passed, newlyFailing: 0 },
    detailRetentionDays: 30 };
  }
  if (suite === 'retrieval-kb') {
    const r = RK.find((x) => x.id === runId) ?? RK[0]!;
    return { run: { ...r, startedAt: new Date(Date.parse(r.receivedAt) - 180_000).toISOString(), endedAt: r.receivedAt, traceProject: null, scoreMeans: { recall_at_5: 0.82, mrr: 0.71 },
      reasons: [], gate: null, gateSetAt: null, baseline: null, aliasVersion: null, failing: r.cases - r.passed, newlyFailing: 0 }, detailRetentionDays: 30 };
  }
  return null;
}
function otherCases(suite: string, failingOnly: boolean) {
  const total = suite === 'triage-routing' ? 1000 : 64;
  const failing = suite === 'triage-routing' ? 97 : 6;
  const fail = Array.from({ length: failing }, (_, i) => ({ id: `${suite === 'triage-routing' ? 'route' : 'kb'}/case-${String(i).padStart(4, '0')}`, pass: false, scores: suite === 'retrieval-kb' ? { recall_at_5: 0.4 } : {},
    metric: suite === 'triage-routing' ? 'exact: queue' : 'recall@5', detail: suite === 'triage-routing' ? 'Routed to billing; expected returns.' : 'The answer passage was not in the top 5.', detailDeleted: false,
    traceId: suite === 'triage-routing' ? 'ef'.repeat(16) : null, runId: suite === 'triage-routing' ? `run_tr${i}` : null, runStored: suite === 'triage-routing', newlyFailing: false }));
  const pass = Array.from({ length: total - failing }, (_, i) => ({ id: `${suite === 'triage-routing' ? 'route' : 'kb'}/ok-${String(i).padStart(4, '0')}`, pass: true, scores: suite === 'retrieval-kb' ? { recall_at_5: 1 } : {},
    metric: null, detail: null, detailDeleted: false, traceId: null, runId: null, runStored: false, newlyFailing: false }));
  const all = failingOnly ? fail : [...fail, ...pass];
  return { total: failingOnly ? failing : total, failing, detailRetentionDays: 30, traceProject: suite === 'triage-routing' ? 'support-bot' : null, next: all.length > 50 ? 'p2' : null, cases: all.slice(0, 50) };
}
/** support-replies' passing run 2 h 5 min ago (the newest run's baseline), judged against the main run before it */
function passRun() {
  const r = SUP_RUNS[2]!;
  const b = SUP_RUNS[3]!;
  return { run: { ...r, startedAt: new Date(Date.parse(r.receivedAt) - 301_000).toISOString(), endedAt: r.receivedAt, traceProject: 'support-bot', scoreMeans: { helpfulness: 0.88, tone: 0.87 },
    reasons: [], gate: SUPPORT_GATE, gateSetAt: null, baseline: { runId: b.id, alias: 'prod', version: '6', ref: 'refs/heads/main', passRate: 0.93, receivedAt: b.receivedAt }, aliasVersion: '7', failing: 14, newlyFailing: 0 },
  detailRetentionDays: 30 };
}
export const OTHER_RUNS = { triage: TR[0]!.id, kb: RK[0]!.id, pass: SUP_RUNS[2]!.id };

export type EvState = 'normal' | 'loading' | 'error' | 'empty';
export const evalStubs = (st: EvState) => async (p: Page): Promise<void> => {
  await p.route((u) => EV.test(u.pathname), async (r: Route) => {
    if (st === 'loading') return; // never answers
    if (st === 'error') return r.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ status: 500, code: 'INTERNAL', detail: 'The Console answered with an error.' }) });
    const u = new URL(r.request().url());
    const [, suite, kind, runId, sub] = EV.exec(u.pathname)!;
    if (!suite) return r.fulfill(json(st === 'empty' ? { suites: [] } : suites()));
    const name = decodeURIComponent(suite);
    if (name === 'triage-routing' || name === 'retrieval-kb') {
      if (!kind) return r.fulfill(json(name === 'triage-routing' ? triageSuite() : kbSuite()));
      if (kind === 'runs' && !runId) return r.fulfill(json((name === 'triage-routing' ? page(TR, 640, u.searchParams.get('cursor')) : page(RK, 9, u.searchParams.get('cursor')))));
      if (kind === 'runs' && sub === 'cases') return r.fulfill(json(otherCases(name, u.searchParams.get('failing') === '1')));
      if (kind === 'runs') return r.fulfill(json(otherRun(name, decodeURIComponent(runId!))));
    }
    if (name !== 'support-replies') return r.fulfill({ status: 404, contentType: 'application/problem+json', body: JSON.stringify({ status: 404, code: 'SUITE_NOT_FOUND', detail: 'no such eval suite in this project' }) });
    if (!kind) return r.fulfill(json(supportSuite()));
    if (kind === 'runs' && !runId) return r.fulfill(json(supportRuns(u.searchParams.get('cursor'))));
    if (kind === 'runs' && sub === 'cases') {
      const c = casesAnswer(u.searchParams.get('failing') === '1');
      if (decodeURIComponent(runId!) !== OTHER_RUNS.pass) return r.fulfill(json(c));
      // the passing run: 14 failing, none newly failing (it was judged against the main run before it)
      const f = c.cases.filter((x) => !x.pass).slice(0, 14).map((x) => ({ ...x, newlyFailing: false }));
      const rest = u.searchParams.get('failing') === '1' ? [] : c.cases.filter((x) => x.pass);
      return r.fulfill(json({ ...c, total: u.searchParams.get('failing') === '1' ? 14 : 200, failing: 14, cases: [...f, ...rest].slice(0, 50) }));
    }
    if (kind === 'runs') return r.fulfill(json(decodeURIComponent(runId!) === OTHER_RUNS.pass ? passRun() : runAnswer()));
    if (kind === 'cases') return r.fulfill(json(caseHistory(u.searchParams.get('id') ?? LONG_CASE)));
    if (kind === 'delete-preview') return r.fulfill(json({ suite: 'support-replies', runs: 46, approxCases: 9_190, gateEtag: 'b'.repeat(32) }));
    return r.fulfill({ status: 404, body: '' });
  });
};
export const EVAL_RUN_ID = RUN.id;
