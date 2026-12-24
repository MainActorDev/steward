/** Test-only: the evals sample story (screen contract §20.10), shaped as the server answers it (`read/schemas.ts`
 *  types). Chunks B–F extend it (suite, runs, run, cases, case history); the e2e stubs reuse the same story. */
import type { EvalGate, EvalRunRow, EvalRunsResponse, EvalSuiteResponse, EvalSuitesResponse } from '../api/types';

/** relative to the test's clock: the pages read `Date.now()` for "25 min ago" */
export const NOW = Date.now();
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const ETAG = 'b'.repeat(32);
export const NULL_ETAG = '37a6259cc0c1dae299a7866489dff0bd';

/** support-replies' gate: pass rate ≥ 90%, helpfulness ≥ 0.80, vs prod on refs/heads/main, drop ≤ 5 pts, no new failures */
export const SUPPORT_GATE: EvalGate = {
  minPassRate: 0.9, minScores: { helpfulness: 0.8 },
  baseline: { alias: 'prod', ref: 'refs/heads/main', maxPassRateDrop: 0.05, noNewFailures: true }, onMissingBaseline: 'pass',
};

export function suites(): EvalSuitesResponse {
  return {
    suites: [
      { suite: 'support-replies', gate: SUPPORT_GATE, gateEtag: ETAG, gateUpdatedAt: ago(3 * DAY + 2 * HOUR), gateUpdatedBy: 'Ana Lima <ana@example.org>', lastRunAt: ago(25 * MIN), runs30d: 46, total: 46,
        last: { id: '7b0e1c4a-2f6d-4f7e-9a51-0c3d2e1f5ad3', verdict: 'fail', passRate: 0.86, receivedAt: ago(25 * MIN) } },
      { suite: 'triage-routing', gate: { minPassRate: 0.93, baseline: { alias: 'prod', ref: 'refs/heads/main', maxPassRateDrop: 0.02, noNewFailures: false }, onMissingBaseline: 'fail' }, gateEtag: 'c'.repeat(32), gateUpdatedAt: ago(20 * DAY), gateUpdatedBy: 'Rui Costa <rui@example.org>', lastRunAt: ago(40 * MIN), runs30d: 218, total: 640,
        last: { id: '1d2c3b4a-0000-4000-8000-000000000640', verdict: 'fail', passRate: 0.903, receivedAt: ago(40 * MIN) } },
      { suite: 'refund-policy', gate: { minPassRate: 0.95, onMissingBaseline: 'pass' }, gateEtag: 'd'.repeat(32), gateUpdatedAt: ago(12 * DAY), gateUpdatedBy: 'Rui Costa <rui@example.org>', lastRunAt: ago(HOUR), runs30d: 12, total: 12,
        last: { id: '2e3d4c5b-0000-4000-8000-000000000012', verdict: 'pass', passRate: 1, receivedAt: ago(HOUR) } },
      { suite: 'retrieval-kb', gate: null, gateEtag: NULL_ETAG, gateUpdatedAt: null, gateUpdatedBy: null, lastRunAt: ago(5 * HOUR), runs30d: 9, total: 9,
        last: { id: '3f4e5d6c-0000-4000-8000-000000000009', verdict: 'none', passRate: 0.906, receivedAt: ago(5 * HOUR) } },
    ],
  };
}

/** support-replies' runs, newest first (§20.10): 46 runs; the newest (25 min ago, PR 412, v7) fails with its baseline
 *  the v7 main run 2 h 5 min ago; the run 1 h 40 min ago is a PR run on v7 */
const uuid = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
export const SUP_RUNS: EvalRunRow[] = Array.from({ length: 46 }, (_, i) => {
  const t = i === 0 ? 25 * MIN : i === 1 ? 100 * MIN : i === 2 ? 125 * MIN : 3 * HOUR + (i - 3) * 15.5 * HOUR;
  const v = t < 130 * MIN ? '7' : t < 6 * DAY + HOUR ? '6' : t < 8 * DAY + 3 * HOUR ? '5' : '3';
  const ref = i === 0 ? 'refs/pull/412/merge' : i === 1 ? 'refs/pull/411/merge' : i === 2 || i % 3 === 0 ? 'refs/heads/main' : `refs/pull/${400 - i}/merge`;
  // the sketch's rows (evals.js sample): the newest fails at 86 %, the PR 411 run passes at 94.5 % against the same
  // baseline, the baseline main run 93 %; the lowest run (84 %) sets the axis
  const passed = i === 0 ? 172 : i === 1 ? 189 : i === 2 ? 186 : i === 17 ? 168 : 184;
  return {
    id: uuid(i), receivedAt: ago(t), gitSha: i === 0 ? '5e0c2d9' : i === 1 ? 'ea52d7f' : `a${String(i).padStart(6, '0')}`, gitRef: ref, agentId: 'support-bot', agentVersion: v,
    agentAlias: v === '7' ? 'prod' : null, verdict: i === 0 ? 'fail' : 'pass', passRate: passed / 200, cases: 200, passed,
    baselineRunId: i <= 1 ? uuid(2) : null, baselineReceivedAt: i <= 1 ? ago(125 * MIN) : null,
  };
});

export function supportSuite(): EvalSuiteResponse {
  const s = suites().suites[0]!;
  return {
    suite: 'support-replies', gate: s.gate, gateEtag: s.gateEtag, gateUpdatedAt: s.gateUpdatedAt, gateUpdatedBy: s.gateUpdatedBy, lastRunAt: s.lastRunAt, runs30d: 46, total: 46,
    trend: { range: 30, runs: 46, mode: 'runs', points: [...SUP_RUNS].reverse().map((r) => ({ runId: r.id, receivedAt: r.receivedAt, passRate: r.passRate, verdict: r.verdict, agentVersion: r.agentVersion, gitRef: r.gitRef })), buckets: [] },
    versions: [
      { agentId: 'support-bot', agentVersion: '7', runs: 3, meanPassRate: 0.912, lastRunAt: ago(25 * MIN), scoreMeans: { helpfulness: 0.85, tone: 0.88 } },
      { agentId: 'support-bot', agentVersion: '6', runs: 9, meanPassRate: 0.935, lastRunAt: ago(4 * DAY), scoreMeans: { helpfulness: 0.87, tone: 0.88 } },
      { agentId: 'support-bot', agentVersion: '5', runs: 4, meanPassRate: 0.92, lastRunAt: ago(7 * DAY), scoreMeans: { helpfulness: 0.86, tone: 0.88 } },
      { agentId: 'support-bot', agentVersion: '3', runs: 30, meanPassRate: 0.9, lastRunAt: ago(9 * DAY), scoreMeans: { helpfulness: 0.85, tone: 0.88 } },
    ],
  };
}
export const supportRuns = (cursor: string | null): EvalRunsResponse =>
  cursor ? { runs: SUP_RUNS.slice(25), total: 46, next: null } : { runs: SUP_RUNS.slice(0, 25), total: 46, next: 'page-2' };
