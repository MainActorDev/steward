/** The boot wait for Postgres (plan §5.8 edge cases), with an injected clock. No database. */

import { describe, expect, it } from 'vitest';
import { DatabaseWaitError, isRetryableBootError, waitForDatabase } from '../src/db/wait.ts';

const pgErr = (code: string, message = code): Error & { code: string } => Object.assign(new Error(message), { code });

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => { t += ms; } };
}

describe('waitForDatabase', () => {
  it('28P01 twice (role not created yet), then success → boot continues', async () => {
    const answers: Array<Error | null> = [pgErr('28P01', 'password authentication failed'), pgErr('28P01'), null];
    const c = clock();
    const r = await waitForDatabase({ connect: async () => { const a = answers.shift(); if (a) throw a; }, ...c });
    expect(r.attempts).toBe(3);
  });

  it.each(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P03', '28P01', '28000', '3D000'])('retries %s', async (code) => {
    let n = 0;
    const r = await waitForDatabase({ connect: async () => { if (n++ === 0) throw pgErr(code); }, ...clock() });
    expect(r.attempts).toBe(2);
  });

  it('retries node-postgres\'s own connect timeout (an error without a code)', () => {
    expect(isRetryableBootError(new Error('Connection terminated due to connection timeout'))).toBe(true);
  });

  it('gives up after 60 s, naming the last error, with a log line every 5 s', async () => {
    const logs: string[] = [];
    const c = clock();
    const err = await waitForDatabase({ connect: async () => { throw pgErr('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:5432'); }, log: (l) => logs.push(l), ...c }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseWaitError);
    expect((err as Error).message).toMatch(/after 60 s; last error: ECONNREFUSED/);
    expect(logs.length).toBeGreaterThanOrEqual(12);
    expect(logs.length).toBeLessThanOrEqual(13);
  });

  it('a non-retryable error (e.g. permission denied) fails at once', async () => {
    let n = 0;
    const err = await waitForDatabase({ connect: async () => { n++; throw pgErr('42501', 'permission denied for database'); }, ...clock() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseWaitError);
    expect(n).toBe(1);
  });
});
