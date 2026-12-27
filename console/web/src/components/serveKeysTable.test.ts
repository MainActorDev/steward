/** Project keys with serve callers (steward serve S5; screen contract §22.4; sketch serve.js `?v10=a`, sheet keys.png):
 *  the sketch's sample rows rendered by KeysTable. */
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import type { KeyRow } from '@/api/types';
import KeysTable from './KeysTable.vue';
import { SAMPLE_KEYS } from './serveSample';

const row = (w: ReturnType<typeof mount>, id: string) => w.get(`tr[data-key="${id}"]`);

describe('keys table with serve keys (§22.4)', () => {
  it('headers: the released ones (owner ruling STACK: spend is a line in the Status cell, no column)', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    expect(w.findAll('thead th').map((t) => t.text())).toEqual(['Label', 'Key id', 'Scope', 'Status', 'Last used', 'Ingest health', 'Created by', 'Actions']);
    expect(row(w, 'c7e2a90d14b6f358').findAll('td').length).toBe(8);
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
    expect(st('c7e2a90d14b6f358').text()).toBe('Over soft limit Spend this month: $16.42');
    expect(st('c7e2a90d14b6f358').find('[data-status="warn"]').exists()).toBe(true);
    expect(st('9b41d6e0a2c7f835').text()).toBe('Hard limit reached runs refused until 1 Jan 2027 Spend this month: $5.02');
    expect(st('9b41d6e0a2c7f835').find('[data-status="failed"]').exists()).toBe(true);
    // STACK (D33 extended): the sentence may wrap, but never inside the date
    expect(st('9b41d6e0a2c7f835').get('[data-until] .sv-nowrap').text()).toBe('1 Jan 2027');
    expect(st('a3f9e1c07b5d2864').text()).toBe('Active Spend this month: $1.36');
    expect(st('5e8d2c41f0a7b396').text()).toBe('Revoked 2026-12-17 Spend this month: $3.18');
    expect(st('3f9a1c07d2e4b856').text()).toBe('Active');
  });

  it('spend: the Status cell\'s last line for serve keys (revoked too), small and muted with the amount in mono; none for ingest and evals', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    expect(SAMPLE_KEYS.map((x) => row(w, x.id).find('[data-status-cell] [data-spend]').exists() ? row(w, x.id).get('[data-status-cell] [data-spend]').text() : null))
      .toEqual([null, null, null, null, 'Spend this month: $16.42', 'Spend this month: $5.02', 'Spend this month: $1.36', 'Spend this month: $3.18']);
    const l = row(w, '9b41d6e0a2c7f835').get('[data-spend]');
    expect(l.classes()).toEqual(expect.arrayContaining(['small', 'muted', 'sv-spend-under']));
    expect(l.get('.mono').text()).toBe('$5.02');
    // the last line of the cell, after the hard-limit sentence
    const cell = row(w, '9b41d6e0a2c7f835').get('[data-status-cell]').element;
    expect(cell.querySelector('[data-spend]')!.compareDocumentPosition(cell.querySelector('[data-until]')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('health truncates with the full text in the title', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    const t = row(w, '3f9a1c07d2e4b856').get('[data-health] .trunc');
    expect(t.attributes('title')).toBe('ok · 2 rejected · SDK 0.9.3');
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

  it('review S5 L5: each row\'s actions are named with the key\'s label (the visible word first)', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    const names = (id: string) => row(w, id).findAll('.c-act button').map((b) => b.attributes('aria-label'));
    expect(names('c7e2a90d14b6f358')).toEqual(['Edit limits for serve (production)', 'Revoke serve (production)']);
    expect(names('5e8d2c41f0a7b396')).toEqual(['Edit limits for serve (old)']);
    expect(names('3f9a1c07d2e4b856')).toEqual(['Revoke production']);
    const all = w.findAll('.c-act button').map((b) => b.attributes('aria-label'));
    expect(new Set(all).size).toBe(all.length);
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

  it('owner ruling (CI vision pass): the note explains the spend line, so it shows only when a serve key row is in the table', () => {
    const others = SAMPLE_KEYS.filter((k) => k.scope !== 'serve');
    expect(others.length).toBeGreaterThan(0);
    expect(mount(KeysTable, { props: { keys: others, isAdmin: true } }).find('[data-keys-hint]').exists()).toBe(false);
    // one serve row is enough, a revoked one included (it is still a serve key's row)
    const revoked = SAMPLE_KEYS.find((k) => k.scope === 'serve' && k.revokedAt)!;
    expect(mount(KeysTable, { props: { keys: [...others, revoked], isAdmin: true } }).find('[data-keys-hint]').exists()).toBe(true);
  });
});
