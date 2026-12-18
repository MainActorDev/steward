/** The A2 bench's isolation (phase-3 plan §9.2 done-when 7a, P25, review H2/N4): run from an environment holding
 *  `STEWARD_CONSOLE_BACKUP_DIR`, the bench completes, its child gets no backup directory, jobs off, logins on and a
 *  public URL equal to its own origin; the bench's member session reads `/api/projects` (and nothing reads it without
 *  the cookie); the backup directory stays empty; the child writes no `job_runs` row (with jobs on, the runner's first
 *  tick runs at once and retention is due on a database that never ran it). */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { assertBenchProjects, assertChildEnv, BenchEnvError, childEnv, PASSED_THROUGH } from '../bench/a2-child-env.ts';
import { runA2 } from '../bench/a2.ts';
import { describeDb } from './helpers/pg.ts';

describe('the bench child environment (no database)', () => {
  const parent = { PATH: '/usr/bin', STEWARD_CONSOLE_BACKUP_DIR: '/backups', DATABASE_URL: 'postgres://prod', STEWARD_CONSOLE_JOBS: 'on', STEWARD_CONSOLE_LOGINS: 'off', HOME: '/root' };

  it('is built from the allow-list only: the parent\'s backup dir, database, jobs and logins settings never pass', () => {
    const env = childEnv({ databaseUrl: 'postgres://scratch', port: 41234 }, parent);
    expect(env).toEqual({
      PATH: '/usr/bin', DATABASE_URL: 'postgres://scratch', STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_PORT: '41234',
      STEWARD_CONSOLE_PUBLIC_URL: 'http://127.0.0.1:41234', STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_LOG_LEVEL: 'warn',
    });
    expect(PASSED_THROUGH.some((k) => k.startsWith('STEWARD_'))).toBe(false);
    expect(() => assertChildEnv(env)).not.toThrow();
  });

  it.each([
    ['a backup directory', { STEWARD_CONSOLE_BACKUP_DIR: '/backups' }, /STEWARD_CONSOLE_BACKUP_DIR is set/],
    ['jobs on', { STEWARD_CONSOLE_JOBS: 'on' }, /JOBS is not off/],
    ['logins off', { STEWARD_CONSOLE_LOGINS: 'off' }, /LOGINS is not on/],
    ['a public URL that is not the child\'s origin', { STEWARD_CONSOLE_PUBLIC_URL: 'https://console.example.com' }, /PUBLIC_URL/],
    ['port 0', { STEWARD_CONSOLE_PORT: '0', STEWARD_CONSOLE_PUBLIC_URL: 'http://127.0.0.1:0' }, /fixed port/],
    ['a public host', { STEWARD_CONSOLE_HOST: '0.0.0.0' }, /HOST/],
  ])('the guard throws on %s', (_n, over, msg) => {
    const env = { ...childEnv({ databaseUrl: 'postgres://scratch', port: 41234 }), ...over };
    expect(() => assertChildEnv(env)).toThrow(BenchEnvError);
    expect(() => assertChildEnv(env)).toThrow(msg);
  });

  it('a database holding a non-bench project is refused', () => {
    expect(() => assertBenchProjects(['bench-00', 'support-bot'])).toThrow(/non-bench projects \(support-bot\)/);
    expect(() => assertBenchProjects(['bench-00', 'bench-01'])).not.toThrow();
  });
});

describeDb('bench a2 --seed small from a production-like environment', () => {
  it('completes; the child is isolated; the member session is measured; the backup dir stays empty; no job runs', async () => {
    const backups = mkdtempSync(join(tmpdir(), 'steward-bench-backups-'));
    const out = mkdtempSync(join(tmpdir(), 'steward-bench-out-'));
    try {
      const r = await runA2({
        adminUrl: inject('pgAdminUrl')!, seed: 'small', requests: 2, concurrency: 2, ingestBatches: 2, streams: 2, liveBatches: 2, out,
        parentEnv: { ...process.env, STEWARD_CONSOLE_BACKUP_DIR: backups, STEWARD_CONSOLE_JOBS: 'on', STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_PUBLIC_URL: 'https://console.example.com' },
        log: () => undefined,
      });
      expect(r.childEnv['STEWARD_CONSOLE_BACKUP_DIR']).toBeUndefined();
      expect(r.childEnv['STEWARD_CONSOLE_JOBS']).toBe('off');
      expect(r.childEnv['STEWARD_CONSOLE_LOGINS']).toBe('on');
      expect(r.childEnv['STEWARD_CONSOLE_PUBLIC_URL']).toBe(`http://127.0.0.1:${r.childEnv['STEWARD_CONSOLE_PORT']}`);
      expect(r.childEnv['STEWARD_CONSOLE_HOST']).toBe('127.0.0.1');
      expect(r.authCheck).toEqual({ withCookie: 200, withoutCookie: 401 });
      expect(Object.values(r.routes).every((s) => s.errors === 0 && s.n === 2)).toBe(true);
      expect(r.ingest.errors).toBe(0);
      expect(r.live).toMatchObject({ opened: 2, missing: 0, dropped: 0 });
      expect(r.jobRuns).toBe(0);
      expect(readdirSync(backups)).toEqual([]);
      expect(readdirSync(out).sort()).toEqual(['a2.json', 'a2.md']);
    } finally {
      rmSync(backups, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  }, 180_000);
});
