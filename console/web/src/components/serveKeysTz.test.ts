/** The hard limit's "runs refused until" date is the UTC budget-month start, read as a UTC date in any browser time zone
 *  (steward serve S5, owner check after review S5): run in America/Los_Angeles, where 2027-01-01T00:00Z is 31 Dec. */
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env['TZ'] = 'America/Los_Angeles'; // the browser tsconfig has no Node types
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import KeysTable from './KeysTable.vue';
import { SAMPLE_KEYS } from './serveSample';

describe('runs refused until: a UTC date in Los Angeles', () => {
  it('the zone is in effect (2027-01-01T00:00Z is 31 Dec locally)', () => {
    expect(new Date(Date.UTC(2027, 0, 1)).getDate()).toBe(31);
  });
  it('the line reads "1 Jan 2027", its title says 00:00 UTC, and the note under the table names the UTC month', () => {
    const w = mount(KeysTable, { props: { keys: SAMPLE_KEYS, isAdmin: true } });
    const until = w.get('tr[data-key="9b41d6e0a2c7f835"] [data-until]');
    expect(until.text()).toBe('runs refused until 1 Jan 2027');
    expect(until.attributes('title')).toBe('New runs are refused until 1 Jan 2027, 00:00 UTC, when the next budget month starts.');
    expect(w.get('[data-keys-hint]').text()).toContain('Spend this month (UTC)');
  });
});
