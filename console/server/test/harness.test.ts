/** The Postgres decision of the test harness (plan E16; done-when 4). */

import { describe, expect, it } from 'vitest';
import { pgDecision, urlForDatabase } from './helpers/pg-decision.ts';

describe('pgDecision', () => {
  it('runs with STEWARD_TEST_PG', () => expect(pgDecision({ STEWARD_TEST_PG: 'postgres://p@h/db', CI: 'true' })).toEqual({ kind: 'run', url: 'postgres://p@h/db' }));
  it('skips locally without it', () => expect(pgDecision({})).toEqual({ kind: 'skip' }));
  it('skips with CI=false or CI=0', () => {
    expect(pgDecision({ CI: 'false' }).kind).toBe('skip');
    expect(pgDecision({ CI: '0' }).kind).toBe('skip');
  });
  it.each(['true', '1'])('fails with CI=%s and no STEWARD_TEST_PG', (ci) => {
    const d = pgDecision({ CI: ci });
    expect(d.kind).toBe('fail');
  });
  it('builds a URL for another database on the same server, keeping credentials and query', () => {
    expect(urlForDatabase('postgresql://postgres:postgres@localhost:5432/postgres?sslmode=disable', 'steward_test_x')).toBe('postgresql://postgres:postgres@localhost:5432/steward_test_x?sslmode=disable');
  });
});
