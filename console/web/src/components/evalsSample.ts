/** Test-only: the evals sample story (screen contract §20.10), shaped as the server answers it (`read/schemas.ts`
 *  types). Chunks B–F extend it (suite, runs, run, cases, case history); the e2e stubs reuse the same story. */
import type { EvalGate, EvalSuitesResponse } from '../api/types';

export const NOW = Date.parse('2026-12-18T09:40:00.000Z');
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
      { suite: 'triage-routing', gate: { minPassRate: 0.93, baseline: { alias: 'prod', ref: 'refs/heads/main', maxPassRateDrop: 0.02, noNewFailures: false }, onMissingBaseline: 'fail' }, gateEtag: 'c'.repeat(32), gateUpdatedAt: ago(20 * DAY), gateUpdatedBy: 'Rui Costa <rui@example.org>', lastRunAt: ago(40 * MIN), runs30d: 219, total: 640,
        last: { id: '1d2c3b4a-0000-4000-8000-000000000640', verdict: 'pass', passRate: 0.951, receivedAt: ago(40 * MIN) } },
      { suite: 'refund-policy', gate: { minPassRate: 0.95, onMissingBaseline: 'pass' }, gateEtag: 'd'.repeat(32), gateUpdatedAt: ago(12 * DAY), gateUpdatedBy: 'Rui Costa <rui@example.org>', lastRunAt: ago(HOUR), runs30d: 12, total: 12,
        last: { id: '2e3d4c5b-0000-4000-8000-000000000012', verdict: 'pass', passRate: 1, receivedAt: ago(HOUR) } },
      { suite: 'retrieval-kb', gate: null, gateEtag: NULL_ETAG, gateUpdatedAt: null, gateUpdatedBy: null, lastRunAt: ago(5 * HOUR), runs30d: 9, total: 9,
        last: { id: '3f4e5d6c-0000-4000-8000-000000000009', verdict: 'none', passRate: 0.906, receivedAt: ago(5 * HOUR) } },
    ],
  };
}
