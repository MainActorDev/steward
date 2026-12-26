/** Project keys with serve callers (steward serve S5; screen contract §22.4; sketch serve.js `?v10=a`, sheet keys.png):
 *  the sketch's sample rows rendered by KeysTable. */
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import type { KeyRow } from '@/api/types';
import KeysTable from './KeysTable.vue';

const NOW = Date.now();
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const H = { dropped: 0, rejected: 2, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {}, lastBudgetCheckAt: null };
const none = { budgetSoftUsd: null, budgetHardUsd: null, runsPerMinute: null, concurrentRuns: null, budgetState: null, refusedUntil: null, spentUsd: null, allSpentUsd: null };
const k = (o: Partial<KeyRow> & Pick<KeyRow, 'id' | 'label' | 'scope'>): KeyRow => ({
  projectId: 'support-bot', createdBy: 'Ana Lima <ana@example.com>', createdAt: ago(2 * 86_400_000), lastUsedAt: ago(40_000), revokedAt: null, health: H, ...none, ...o,
});
/** the sketch's rows (serve.js KEYS + phase 9's ingest/evals rows) */
export const SAMPLE_KEYS: KeyRow[] = [
  k({ id: 'e7a0c3b19d42f685', label: 'ci (github actions)', scope: 'evals' }),
  k({ id: '3f9a1c07d2e4b856', label: 'production', scope: 'ingest' }),
  k({ id: 'c7e2a90d14b6f358', label: 'serve (production)', scope: 'serve', budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4, budgetState: 'soft', spentUsd: 16.42, allSpentUsd: 16.42 }),
  k({ id: '9b41d6e0a2c7f835', label: 'serve (nightly)', scope: 'serve', budgetHardUsd: 5, runsPerMinute: 10, concurrentRuns: 2, budgetState: 'hard', refusedUntil: '2027-01-01T00:00:00.000Z', spentUsd: 5.02, allSpentUsd: 5.02 }),
  k({ id: 'a3f9e1c07b5d2864', label: 'serve (staging)', scope: 'serve', budgetState: 'none', spentUsd: 1.36, allSpentUsd: 1.36 }),
  k({ id: '5e8d2c41f0a7b396', label: 'serve (old)', scope: 'serve', revokedAt: '2026-12-17T08:00:00.000Z', budgetHardUsd: 20, runsPerMinute: 60, budgetState: 'ok', spentUsd: 3.18, allSpentUsd: 3.18 }),
];

const row = (w: ReturnType<typeof mount>, id: string) => w.get(`tr[data-key="${id}"]`);

describe('keys table with serve keys (§22.4)', () => {
  it('headers: Spend this month after Status', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    expect(w.findAll('thead th').map((t) => t.text())).toEqual(['Label', 'Key id', 'Scope', 'Status', 'Spend this month', 'Last used', 'Ingest health', 'Created by', 'Actions']);
  });

  it('label cell: the limits summary under a serve key\'s label (money line, rate line, "No limits"), with the summary as title', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    const lim = (id: string) => row(w, id).findAll('[data-limits] > span').map((s) => s.text());
    expect(lim('c7e2a90d14b6f358')).toEqual(['$20 / month', '60 runs/min · 4 at once']);
    expect(lim('9b41d6e0a2c7f835')).toEqual(['$5 / month', '10 runs/min · 2 at once']);
    expect(lim('a3f9e1c07b5d2864')).toEqual(['No limits']);
    expect(lim('5e8d2c41f0a7b396')).toEqual(['$20 / month', '60 runs/min']);
    expect(row(w, 'c7e2a90d14b6f358').get('[data-limits]').attributes('title')).toBe('Limits: $20 / month · 60 runs/min · 4 at once');
    expect(row(w, '3f9a1c07d2e4b856').find('[data-limits]').exists()).toBe(false);
  });

  it('status: Over soft limit; Hard limit reached + the sentence; Active; Revoked {date}', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    const st = (id: string) => row(w, id).get('[data-status-cell]');
    expect(st('c7e2a90d14b6f358').text()).toBe('Over soft limit');
    expect(st('c7e2a90d14b6f358').find('[data-status="warn"]').exists()).toBe(true);
    expect(st('9b41d6e0a2c7f835').text()).toBe('Hard limit reached runs refused until 1 Jan 2027');
    expect(st('9b41d6e0a2c7f835').find('[data-status="failed"]').exists()).toBe(true);
    expect(st('a3f9e1c07b5d2864').text()).toBe('Active');
    expect(st('5e8d2c41f0a7b396').text()).toBe('Revoked 2026-12-17');
  });

  it('spend: serve keys (revoked too) in USD; ingest and evals "—" with the reason', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    expect(SAMPLE_KEYS.map((x) => row(w, x.id).get('[data-spend]').text())).toEqual(['—', '—', '$16.42', '$5.02', '$1.36', '$3.18']);
    expect(row(w, '3f9a1c07d2e4b856').get('[data-spend] span').attributes('title')).toBe('only serve keys have their own spend');
  });

  it('health truncates with the full text in the title', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    const t = row(w, '3f9a1c07d2e4b856').get('[data-health] .trunc');
    expect(t.attributes('title')).toBe('ok · 2 rejected');
    expect(row(w, 'c7e2a90d14b6f358').get('[data-health] .trunc').attributes('title')).toBe('last checked 40 s ago');
  });

  it('admin actions: Edit limits above Revoke on live serve keys; a revoked serve key shows Edit limits disabled and no Revoke', async () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    const acts = (id: string) => row(w, id).findAll('td.c-act button').map((b) => [b.text(), b.attributes('disabled') !== undefined]);
    expect(acts('c7e2a90d14b6f358')).toEqual([['Edit limits', false], ['Revoke', false]]);
    expect(acts('5e8d2c41f0a7b396')).toEqual([['Edit limits', true]]);
    expect(row(w, '5e8d2c41f0a7b396').get('[data-action=edit-limits]').attributes('title')).toBe("A revoked key's limits can't be changed");
    expect(acts('3f9a1c07d2e4b856')).toEqual([['Revoke', false]]);
    await row(w, 'c7e2a90d14b6f358').get('[data-action=edit-limits]').trigger('click');
    expect((w.emitted('editLimits') as KeyRow[][])[0]![0]!.id).toBe('c7e2a90d14b6f358');
  });

  it('members: no actions column (no Edit limits, no Revoke)', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: false } });
    expect(w.find('[data-action=edit-limits]').exists()).toBe(false);
    expect(w.find('[data-action=revoke-key]').exists()).toBe(false);
    expect(w.findAll('thead th').map((t) => t.text()).at(-1)).toBe('Created by');
  });

  it('the hint under the table', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: false } });
    expect(w.get('[data-keys-hint]').text()).toBe('Spend this month (UTC) counts the runs each serve key started. A key at its hard limit gets new runs refused until the month ends.');
  });
});
