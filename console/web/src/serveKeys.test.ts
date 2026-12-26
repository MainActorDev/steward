import { describe, expect, it } from 'vitest';
import type { KeyRow } from './api/types';
import { dayMonYear, healthText, keyPill, limitsBody, limitsLines, limitText, limitUsd, ruleMessage, spendLine } from './serveKeys';

const key = (o: Partial<KeyRow> = {}): KeyRow => ({
  id: 'c7e2a90d14b6f358', projectId: 'support-bot', label: 'serve (production)', scope: 'serve', createdBy: 'Ana Lima <ana@example.com>',
  createdAt: '2026-12-25T10:00:00.000Z', lastUsedAt: '2026-12-27T09:59:20.000Z', revokedAt: null,
  health: { dropped: 0, rejected: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {}, lastBudgetCheckAt: null } as KeyRow['health'],
  budgetSoftUsd: null, budgetHardUsd: null, runsPerMinute: null, concurrentRuns: null, budgetState: 'none', refusedUntil: null, spentUsd: 0, allSpentUsd: 0,
  ...o,
});

describe('serve key limits summary (contract §22.4 item 1; sketch serve.js limitsParts)', () => {
  it('money on one line, rate on the next; whole dollars drop the cents', () => {
    expect(limitsLines(key({ budgetSoftUsd: 15, budgetHardUsd: 20, runsPerMinute: 60, concurrentRuns: 4 }))).toEqual(['$20 / month', '60 runs/min · 4 at once']);
    expect(limitsLines(key({ budgetHardUsd: 5, runsPerMinute: 10, concurrentRuns: 2 }))).toEqual(['$5 / month', '10 runs/min · 2 at once']);
    expect(limitsLines(key({ budgetHardUsd: 20, runsPerMinute: 60 }))).toEqual(['$20 / month', '60 runs/min']);
    expect(limitsLines(key({ concurrentRuns: 3 }))).toEqual(['3 at once']);
  });
  it('only a soft limit is "(alert only)"; nothing set is "No limits"', () => {
    expect(limitsLines(key({ budgetSoftUsd: 15 }))).toEqual(['$15 / month (alert only)']);
    expect(limitsLines(key())).toEqual(['No limits']);
  });
  it('cents through the shared formatter; thousands grouped; $0 is a limit', () => {
    expect(limitUsd(12.5)).toBe('$12.50');
    expect(limitUsd(1500)).toBe('$1,500');
    expect(limitUsd(0)).toBe('$0');
    expect(limitsLines(key({ budgetHardUsd: 0 }))).toEqual(['$0 / month']);
  });
});

describe('serve key status pill (§22.4 item 2)', () => {
  it('soft → warning "Over soft limit"; hard → danger "Hard limit reached" + "runs refused until {day}"', () => {
    expect(keyPill(key({ budgetState: 'soft' }))).toEqual({ status: 'warn', label: 'Over soft limit', until: null });
    expect(keyPill(key({ budgetState: 'hard', refusedUntil: '2027-01-01T00:00:00.000Z' }))).toEqual({ status: 'failed', label: 'Hard limit reached', until: 'runs refused until 1 Jan 2027' });
  });
  it('ok / none / revoked / ingest and evals keys: no budget pill (the released pills stay)', () => {
    expect(keyPill(key({ budgetState: 'ok' }))).toBeNull();
    expect(keyPill(key({ budgetState: 'none' }))).toBeNull();
    expect(keyPill(key({ budgetState: 'hard', refusedUntil: '2027-01-01T00:00:00.000Z', revokedAt: '2026-12-26T00:00:00.000Z' }))).toBeNull();
    expect(keyPill(key({ scope: 'ingest', budgetState: null }))).toBeNull();
  });
  it('day month year in UTC', () => {
    expect(dayMonYear('2027-01-01T00:00:00.000Z')).toBe('1 Jan 2027');
    expect(dayMonYear('2026-12-31T23:59:59.999Z')).toBe('31 Dec 2026');
  });
});

describe('spend this month (§22.4 item 3; owner ruling STACK: a line in the Status cell, no column)', () => {
  it('serve keys (revoked too) in the sketch\'s wording through the shared formatter; other scopes no line', () => {
    expect(spendLine(key({ spentUsd: 16.42 }))).toBe('Spend this month: $16.42');
    expect(spendLine(key({ spentUsd: 0.5, revokedAt: '2026-12-17T00:00:00.000Z' }))).toBe('Spend this month: $0.5000');
    expect(spendLine(key({ spentUsd: 0 }))).toBe('Spend this month: $0.0000');
    expect(spendLine(key({ scope: 'ingest', spentUsd: null }))).toBeNull();
    expect(spendLine(key({ scope: 'evals', spentUsd: null }))).toBeNull();
    // only serve keys carry a spend line, whatever an ingest or evals key's answer holds
    expect(spendLine(key({ scope: 'ingest', spentUsd: 0 }))).toBeNull();
    expect(spendLine(key({ scope: 'evals', spentUsd: 1.5 }))).toBeNull();
  });
});

describe('ingest health as one line of text (§22.4 item 4: truncated at 110 px, the full text in the title)', () => {
  const now = Date.parse('2026-12-27T10:00:00.000Z');
  it('per scope, as the cell renders it', () => {
    expect(healthText(key(), now)).toBe('last checked 40 s ago');
    expect(healthText(key({ revokedAt: '2026-12-26T00:00:00.000Z' }), now)).toBe('—');
    expect(healthText(key({ scope: 'evals' }), now)).toBe('posts eval runs only');
    expect(healthText(key({ scope: 'ingest', health: { ...key().health, dropped: 214 } }), now)).toMatch(/^214 dropped/);
  });
});

describe('Edit limits: inputs ↔ the PATCH body, field rules → messages', () => {
  it('a stored limit in its input; empty = no limit', () => {
    expect([limitText(null), limitText(15), limitText(0.5), limitText(60)]).toEqual(['', '15', '0.5', '60']);
  });
  it('body: empty → null, numbers as numbers, anything else as typed (the server names it)', () => {
    expect(limitsBody({ budgetSoftUsd: '', budgetHardUsd: ' 20.5 ', runsPerMinute: '-5', concurrentRuns: '2.5' })).toEqual({ budgetSoftUsd: null, budgetHardUsd: 20.5, runsPerMinute: -5, concurrentRuns: 2.5 });
    expect(limitsBody({ budgetSoftUsd: '1e3', budgetHardUsd: '$5', runsPerMinute: '.5', concurrentRuns: '0' })).toEqual({ budgetSoftUsd: 1000, budgetHardUsd: '$5', runsPerMinute: 0.5, concurrentRuns: 0 });
  });
  it('review S5 L3: numbers as the server reads them (a JSON number, exponent form included); anything else as typed', () => {
    const one = (t: string) => limitsBody({ budgetSoftUsd: t, budgetHardUsd: '', runsPerMinute: '', concurrentRuns: '' }).budgetSoftUsd;
    expect(['1e12', '1E-3', '-2', '2.5e+2', ' 7 '].map(one)).toEqual([1e12, 0.001, -2, 250, 7]);
    // not a JSON number: sent as typed, the server answers not_a_number ("Must be a number.")
    expect(['1,000', '0x10', 'Infinity', '1e999', 'NaN', '5 USD', '1e'].map(one)).toEqual(['1,000', '0x10', 'Infinity', '1e999', 'NaN', '5 USD', '1e']);
  });
  it('every server rule has a message; money and rate maxima differ', () => {
    expect(['above_hard', 'min_0', 'min_1', 'whole_number', 'max', 'max_6_decimals', 'not_a_number', 'unknown'].map((r) => ruleMessage('budgetSoftUsd', r))).toEqual([
      'The soft limit must not be above the hard limit.', 'Must be 0 or more.', 'Must be 1 or more.', 'Must be a whole number.', 'Must be at most 999,999,999.999999.', 'Use at most 6 decimals.', 'Must be a number.', 'Check this value.',
    ]);
    expect(ruleMessage('runsPerMinute', 'max')).toBe('Must be at most 1,000,000.');
  });
});
