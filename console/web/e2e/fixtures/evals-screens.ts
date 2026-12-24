/** Stage 8.3 evals screens (owner pick E1; sketch evals.js) for the vision pairs and G5: every eval answer stubbed with
 *  the sketch's sample data (the web's unit fixture `src/components/evalsSample.ts`, itself drawn from evals.js:16-49:
 *  support-replies' 46 runs with the newest failing on PR 412 against the prod baseline), times relative to the stub's
 *  clock, so a pair compares like for like. The answers have the 8.2 server's shapes (read/schemas.ts). */
import type { Page, Route } from '@playwright/test';
import { SUP_RUNS, SUPPORT_GATE, suites, supportRuns, supportSuite } from '../../src/components/evalsSample.ts';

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

export type EvState = 'normal' | 'loading' | 'error';
export const evalStubs = (st: EvState) => async (p: Page): Promise<void> => {
  await p.route((u) => EV.test(u.pathname), async (r: Route) => {
    if (st === 'loading') return; // never answers
    if (st === 'error') return r.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ status: 500, code: 'INTERNAL', detail: 'The Console answered with an error.' }) });
    const u = new URL(r.request().url());
    const [, suite, kind, runId, sub] = EV.exec(u.pathname)!;
    if (!suite) return r.fulfill(json(suites()));
    if (decodeURIComponent(suite) !== 'support-replies') return r.fulfill({ status: 404, contentType: 'application/problem+json', body: JSON.stringify({ status: 404, code: 'SUITE_NOT_FOUND', detail: 'no such eval suite in this project' }) });
    if (!kind) return r.fulfill(json(supportSuite()));
    if (kind === 'runs' && !runId) return r.fulfill(json(supportRuns(u.searchParams.get('cursor'))));
    if (kind === 'runs' && sub === 'cases') return r.fulfill(json(casesAnswer(u.searchParams.get('failing') === '1')));
    if (kind === 'runs') return r.fulfill(json(runAnswer()));
    if (kind === 'cases') return r.fulfill(json(caseHistory(u.searchParams.get('id') ?? LONG_CASE)));
    if (kind === 'delete-preview') return r.fulfill(json({ suite: 'support-replies', runs: 46, approxCases: 9_190, gateEtag: 'b'.repeat(32) }));
    return r.fulfill({ status: 404, body: '' });
  });
};
export const EVAL_RUN_ID = RUN.id;
