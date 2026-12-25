import { describe, expect, it } from 'vitest';
import { healthCell, isIngestKey, nameOnly } from './keyHealth';
import type { SystemResponse } from './api/types';

const h = (o: Partial<{ dropped: number; rejected: number; skewMs: number | null; skewSeenAt: string | null; skewFlagged: boolean; sdkVersion: string | null }> = {}) =>
  ({ dropped: 0, rejected: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: '0.9.0', contentRefused24h: {}, lastBudgetCheckAt: null, ...o });

describe('keys: ingest health cell (P23)', () => {
  it('revoked → none', () => expect(healthCell({ revokedAt: '2026-12-01T00:00:00.000Z', health: h({ dropped: 5 }) })).toEqual({ kind: 'none' }));
  it('healthy → ok · rejected · SDK', () => expect(healthCell({ revokedAt: null, health: h({ rejected: 3 }) })).toEqual({ kind: 'ok', text: 'ok · 3 rejected · SDK 0.9.0' }));
  it('dropped and a flagged skew → one warning, either sign', () => {
    expect(healthCell({ revokedAt: null, health: h({ dropped: 1204, skewMs: 420_000, skewFlagged: true }) })).toEqual({ kind: 'warn', text: '1,204 dropped · clock 7 min off' });
    expect(healthCell({ revokedAt: null, health: h({ skewMs: -600_000, skewFlagged: true }) })).toEqual({ kind: 'warn', text: 'clock 10 min off' });
  });
  it('an old skew is muted, not flagged', () => {
    expect(healthCell({ revokedAt: null, health: h({ skewMs: 900_000, skewFlagged: false, skewSeenAt: '2026-12-01T10:00:00.000Z', sdkVersion: null }) })).toEqual({ kind: 'ok', text: 'ok · 0 rejected · skew last seen 2026-12-01' });
  });
  it('created-by label without the email', () => expect(nameOnly('Ana Lima <ana@example.org>')).toBe('Ana Lima'));
});

describe('isIngestKey (stage 9.3: the System keys list carries serve keys with null ingest health)', () => {
  it('keeps ingest and evals rows for the released ingest-health table and leaves serve rows out', () => {
    const base = { projectId: 'p', label: 'l', lastUsedAt: null };
    const health = { dropped: 0, rejected: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {}, lastBudgetCheckAt: null };
    const rows: SystemResponse['keys'] = [
      { ...base, keyId: 'a', scope: 'ingest', ...health },
      { ...base, keyId: 'b', scope: 'serve', dropped: null, rejected: null, skewMs: null, skewSeenAt: null, skewFlagged: null, sdkVersion: null, contentRefused24h: null, lastBudgetCheckAt: null, lastCheckedAt: null },
      { ...base, keyId: 'c', scope: 'evals', ...health },
    ];
    expect(rows.filter(isIngestKey).map((k) => k.keyId)).toEqual(['a', 'c']);
  });
});
