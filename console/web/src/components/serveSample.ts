/** steward serve S5: the sketch's serve sample data (sketch serve.js KEYS + phase 9's ingest/evals rows), shared by the
 *  unit tests and the sketch-vs-built stubs. */
import type { KeyRow, UsageByCallerResponse } from '../api/types'; // relative: the e2e fixtures import this file too

const NOW = Date.now();
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const H = { dropped: 0, rejected: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {}, lastBudgetCheckAt: null };
const none = { budgetSoftUsd: null, budgetHardUsd: null, runsPerMinute: null, concurrentRuns: null, budgetState: null, refusedUntil: null, spentUsd: null, allSpentUsd: null };
const ANA = 'Ana Lima <ana@example.org>', BEN = 'Ben Okafor <ben@example.org>';
const k = (o: Partial<KeyRow> & Pick<KeyRow, 'id' | 'label' | 'scope'>): KeyRow => ({
  projectId: 'support-bot', createdBy: ANA, createdAt: ago(2 * DAY), lastUsedAt: ago(40_000), revokedAt: null, health: H, ...none, ...o,
});
/** the sketch's support-bot keys in its order (data.js:45-48, reach.js's ci key and serve rows, serve.js KEYS), times as
 *  the offsets the sketch shows from its own clock (revoke dates stay absolute, as drawn) */
export const SAMPLE_KEYS: KeyRow[] = [
  k({ id: 'e7a0c3b19d42f685', label: 'ci (github actions)', scope: 'evals', createdAt: ago(14 * DAY), lastUsedAt: ago(25 * MIN) }),
  k({ id: '3f9a1c07d2e4b856', label: 'production', scope: 'ingest', createdAt: ago(46 * DAY), lastUsedAt: ago(4_000), health: { ...H, rejected: 2, skewMs: 1200, sdkVersion: '0.9.3' } }),
  k({ id: 'a1b2c3d4e5f60718', label: 'staging', scope: 'ingest', createdBy: BEN, createdAt: ago(33 * DAY), lastUsedAt: ago(3 * HOUR), health: { ...H, dropped: 214, skewMs: 431_000, skewFlagged: true, sdkVersion: '0.9.1' } }),
  k({ id: '0e7d6c5b4a392817', label: 'laptop test (Ana)', scope: 'ingest', createdAt: ago(45 * DAY), lastUsedAt: ago(44 * DAY), revokedAt: '2026-11-05T08:00:00.000Z', health: { ...H, sdkVersion: '0.9.0' } }),
  k({ id: 'c7e2a90d14b6f358', label: 'serve (production)', scope: 'serve', budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4, budgetState: 'soft', spentUsd: 16.42, allSpentUsd: 16.42 }),
  k({ id: '9b41d6e0a2c7f835', label: 'serve (nightly)', scope: 'serve', createdBy: BEN, createdAt: ago(20 * DAY), lastUsedAt: ago(5 * HOUR), budgetHardUsd: 5, runsPerMinute: 10, concurrentRuns: 2, budgetState: 'hard', refusedUntil: '2027-01-01T00:00:00.000Z', spentUsd: 5.02, allSpentUsd: 5.02 }),
  k({ id: 'a3f9e1c07b5d2864', label: 'serve (staging)', scope: 'serve', createdAt: ago(3 * DAY), lastUsedAt: ago(2 * MIN), budgetState: 'none', spentUsd: 1.36, allSpentUsd: 1.36 }),
  k({ id: '5e8d2c41f0a7b396', label: 'serve (old)', scope: 'serve', createdBy: BEN, createdAt: ago(12 * DAY), lastUsedAt: ago(DAY), revokedAt: '2026-12-17T08:00:00.000Z', budgetHardUsd: 20, runsPerMinute: 60, budgetState: 'ok', spentUsd: 3.18, allSpentUsd: 3.18 }),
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
