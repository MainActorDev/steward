/** steward serve S5: the sketch's serve sample data (sketch serve.js KEYS + phase 9's ingest/evals rows), shared by the
 *  unit tests and the sketch-vs-built stubs. */
import type { KeyRow, UsageByCallerResponse } from '@/api/types';

const NOW = Date.now();
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const H = { dropped: 0, rejected: 2, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {}, lastBudgetCheckAt: null };
const none = { budgetSoftUsd: null, budgetHardUsd: null, runsPerMinute: null, concurrentRuns: null, budgetState: null, refusedUntil: null, spentUsd: null, allSpentUsd: null };
const k = (o: Partial<KeyRow> & Pick<KeyRow, 'id' | 'label' | 'scope'>): KeyRow => ({
  projectId: 'support-bot', createdBy: 'Ana Lima <ana@example.com>', createdAt: ago(2 * 86_400_000), lastUsedAt: ago(40_000), revokedAt: null, health: H, ...none, ...o,
});
export const SAMPLE_KEYS: KeyRow[] = [
  k({ id: 'e7a0c3b19d42f685', label: 'ci (github actions)', scope: 'evals' }),
  k({ id: '3f9a1c07d2e4b856', label: 'production', scope: 'ingest' }),
  k({ id: 'c7e2a90d14b6f358', label: 'serve (production)', scope: 'serve', budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4, budgetState: 'soft', spentUsd: 16.42, allSpentUsd: 16.42 }),
  k({ id: '9b41d6e0a2c7f835', label: 'serve (nightly)', scope: 'serve', budgetHardUsd: 5, runsPerMinute: 10, concurrentRuns: 2, budgetState: 'hard', refusedUntil: '2027-01-01T00:00:00.000Z', spentUsd: 5.02, allSpentUsd: 5.02 }),
  k({ id: 'a3f9e1c07b5d2864', label: 'serve (staging)', scope: 'serve', budgetState: 'none', spentUsd: 1.36, allSpentUsd: 1.36 }),
  k({ id: '5e8d2c41f0a7b396', label: 'serve (old)', scope: 'serve', revokedAt: '2026-12-17T08:00:00.000Z', budgetHardUsd: 20, runsPerMinute: 60, budgetState: 'ok', spentUsd: 3.18, allSpentUsd: 3.18 }),
];


/** the sketch's "By caller" rows (serve.js byCaller: runs per key, the key's spend, "No caller" 1,204 runs / $14.41), in
 *  the server's order (cost, then runs; the no-caller row last) */
export const SAMPLE_BY_CALLER: UsageByCallerResponse = {
  range: '30d', from: '2026-11-27T00:00:00.000Z', to: '2026-12-27T00:00:00.000Z',
  byServeKey: [
    { serveKey: { id: 'c7e2a90d14b6f358', label: 'serve (production)', revoked: false }, runs: 412, calls: 1236, tokens: 2_400_000, costUsd: 16.42, unpricedCalls: 0 },
    { serveKey: { id: '9b41d6e0a2c7f835', label: 'serve (nightly)', revoked: false }, runs: 31, calls: 93, tokens: 700_000, costUsd: 5.02, unpricedCalls: 0 },
    { serveKey: { id: '5e8d2c41f0a7b396', label: 'serve (old)', revoked: true }, runs: 96, calls: 288, tokens: 450_000, costUsd: 3.18, unpricedCalls: 0 },
    { serveKey: { id: 'a3f9e1c07b5d2864', label: 'serve (staging)', revoked: false }, runs: 57, calls: 171, tokens: 190_000, costUsd: 1.36, unpricedCalls: 0 },
    { serveKey: null, runs: 1204, calls: 3612, tokens: 2_100_000, costUsd: 14.41, unpricedCalls: 0 },
  ],
};
