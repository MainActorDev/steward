/** steward serve S5: the sketch's serve sample data (sketch serve.js KEYS + phase 9's ingest/evals rows), shared by the
 *  unit tests and the sketch-vs-built stubs. */
import type { KeyRow } from '@/api/types';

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

