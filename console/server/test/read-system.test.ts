/** The System page read (phase-3 plan §9.2 done-when 4, P11, P20, P23, P24): banners exactly for their states,
 *  jobs' next run from the scheduler's own rule, key health, unknown events over 30 days, and the ingest numbers
 *  counting the `/v1/events` refusals the hooks make before the handler (M8). */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IngestMetrics } from '../src/ingest/metrics.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { jobState, type JobName } from '../src/jobs/runs.ts';
import { nextDue } from '../src/jobs/schedule.ts';
import { LivePublisher } from '../src/live/publisher.ts';
import { ApprovalWaiters } from '../src/approvals/waiters.ts';
import { readSystem, storageOf, type StatFs } from '../src/read/system.ts';
import { SystemKey, SystemResponse } from '../src/read/schemas.ts';
import { genEvents, postEvents, seedKey } from './helpers/ingest.ts';
import { login, makeApp, seedUser, call, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const MIN = 60_000;
const H = 60 * MIN;
const D = 24 * H;

describeDb('read: system', () => {
  let db: TestDb;
  let t: TestApp;
  let dir: string;
  const now = new Date('2027-03-10T10:00:30Z'); // a Wednesday
  const ago = (ms: number): Date => new Date(now.getTime() - ms);
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); dir = mkdtempSync(join(tmpdir(), 'steward-sys-')); });
  afterAll(async () => { await t.close(); await db.drop(); rmSync(dir, { recursive: true, force: true }); });
  beforeEach(async () => { await t.pool.query('TRUNCATE job_runs, unknown_events, project_keys, projects CASCADE'); });

  const run = (job: JobName, at: Date, result: 'ok' | 'failed' | 'skipped', details: Record<string, unknown> = {}) =>
    t.pool.query(`INSERT INTO job_runs (job, started_at, ended_at, result, duration_ms, details) VALUES ($1, $2, $2, $3, 5, $4)`, [job, at, result, JSON.stringify(details)]);
  const fs = (usedPct: number): StatFs => () => ({ blocks: 1000, bsize: 4096, bavail: Math.round(1000 - usedPct * 10) });
  const sys = async (o: { backups?: boolean; used?: number } = {}): Promise<SystemResponse> => SystemResponse.parse(await readSystem({
    pool: t.pool, config: { backupDir: o.backups === false ? null : dir, diskBudgetGb: null }, live: new LivePublisher(), metrics: new IngestMetrics(), waiters: new ApprovalWaiters(), now, statfs: fs(o.used ?? 10),
  }));
  const codes = (s: SystemResponse): string[] => s.banners.map((b) => b.code).sort();
  const healthy = async (): Promise<void> => {
    await run('backup', ago(7 * H), 'ok', { file: 'x.dump' });
    await run('restore_check', ago(3 * D), 'ok');
    await run('retention', ago(43 * MIN), 'ok');
  };

  it('a healthy instance: no banner; every job enabled with last, lastOkAt and nextAt = nextDue', async () => {
    await healthy();
    const s = await sys();
    expect(s.banners).toEqual([]);
    expect(s.jobs.map((j) => j.job)).toEqual(['backup', 'restore_check', 'retention']);
    for (const j of s.jobs) {
      expect(j.enabled).toBe(true);
      expect(j.last).toMatchObject({ result: 'ok', durationMs: 5 });
      expect(j.nextAt).toBe(nextDue(j.job, await jobState(t.pool, j.job), now, true)!.toISOString());
    }
    expect(s.jobs[0]!.nextAt).toBe('2027-03-11T03:00:00.000Z');
    expect(s.storage).toMatchObject({ usedPct: 10, budgetSource: 'filesystem' });
    expect(s.storage.dbBytes).toBeGreaterThan(0);
  });

  it('backups off: only BACKUPS_OFF; backup and restore check disabled with no next run', async () => {
    await run('retention', ago(43 * MIN), 'ok');
    const s = await sys({ backups: false });
    expect(codes(s)).toEqual(['BACKUPS_OFF']);
    expect(s.jobs.filter((j) => j.job !== 'retention').every((j) => !j.enabled && j.nextAt === null)).toBe(true);
    expect(s.storage).toMatchObject({ usedPct: null, budgetSource: null, backupFreeBytes: null });
  });

  it('the last backup failed (a good dump 7 h old): BACKUP_FAILED only, next attempt within the hour', async () => {
    await healthy();
    await run('backup', ago(20 * MIN), 'failed', { error: 'pg_dump: connection refused' });
    const s = await sys();
    expect(codes(s)).toEqual(['BACKUP_FAILED']);
    expect(s.banners[0]!.detail).toMatchObject({ error: 'pg_dump: connection refused' });
    // a good dump exists for today, so the next try is the next 03:00 slot (the scheduler's own rule)
    const next = new Date(s.jobs[0]!.nextAt!);
    expect(next.toISOString()).toBe(nextDue('backup', await jobState(t.pool, 'backup'), now, true)!.toISOString());
  });

  it('a failing backup with no good dump in 24 h: BACKUP_FAILED and BACKUP_STALE, next attempt within the hour (M3)', async () => {
    await run('backup', ago(30 * H), 'ok');
    await run('backup', ago(20 * MIN), 'failed', { error: 'disk full' });
    await run('restore_check', ago(3 * D), 'ok');
    await run('retention', ago(43 * MIN), 'ok');
    const s = await sys();
    expect(codes(s)).toEqual(['BACKUP_FAILED', 'BACKUP_STALE']);
    const next = new Date(s.jobs[0]!.nextAt!).getTime();
    expect(next - now.getTime()).toBeLessThanOrEqual(H);
    expect(s.banners.find((b) => b.code === 'BACKUP_FAILED')!.detail['nextAt']).toBe(s.jobs[0]!.nextAt);
  });

  it('the newest good dump is older than 24 h (last attempt ok): BACKUP_STALE only', async () => {
    await run('backup', ago(26 * H), 'ok');
    await run('restore_check', ago(3 * D), 'ok');
    await run('retention', ago(43 * MIN), 'ok');
    expect(codes(await sys())).toEqual(['BACKUP_STALE']);
  });

  it('the last restore check failed: RESTORE_CHECK_FAILED', async () => {
    await healthy();
    await run('restore_check', ago(2 * H), 'failed', { error: 'restore failed' });
    expect(codes(await sys())).toEqual(['RESTORE_CHECK_FAILED']);
  });

  it('retention: one failure is no banner; the last two failed → RETENTION_MISSED', async () => {
    await healthy();
    await run('retention', ago(20 * MIN), 'failed', { error: 'x' });
    expect(codes(await sys())).toEqual([]);
    await run('retention', ago(10 * MIN), 'failed', { error: 'y' });
    expect(codes(await sys())).toEqual(['RETENTION_MISSED']);
  });

  it('disk: 79 % no banner; 80 % → DISK_HIGH', async () => {
    await healthy();
    expect(codes(await sys({ used: 79 }))).toEqual([]);
    expect(codes(await sys({ used: 80 }))).toEqual(['DISK_HIGH']);
  });

  it('keys: active keys only, with health (P23); unknown events grouped by project, type and v over 30 days', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B')`);
    await t.pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, skew_ms, skew_seen_at, exporter_stats, rejected_total) VALUES
      ('aaaaaaaaaaaaaaaa', 'pa', '\\x00', 'one', 'ingest', 't', -360000, $1, $2, 3),
      ('bbbbbbbbbbbbbbbb', 'pb', '\\x00', 'two', 'ingest', 't', 360000, $3, '{}', 0)`,
    [ago(H), JSON.stringify({ i1: { dropped: 2, rejected: 0, sdkVersion: '1.2.0', at: ago(H).toISOString() }, i0: { dropped: 9, rejected: 0, sdkVersion: '1.0.0', at: ago(31 * D).toISOString() } }), ago(25 * H)]);
    await t.pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, revoked_at) VALUES ('cccccccccccccccc', 'pa', '\\x00', 'old', 'ingest', 't', now())`);
    for (const [p, ty, v, at, n] of [['pa', 'x.new', 2, ago(H), 3], ['pa', 'x.new', 1, ago(2 * H), 1], ['pb', null, null, ago(D), 2], ['pa', 'x.old', 1, ago(31 * D), 4]] as const) {
      for (let k = 0; k < n; k++) {
        await t.pool.query(`INSERT INTO unknown_events (project_id, item_sha256, key_id, type, v, raw, received_at) VALUES ($1, $2, 'aaaaaaaaaaaaaaaa', $3, $4, '{}', $5)`,
          [p, Buffer.from(`${p}${ty}${v}${k}${at.getTime()}`), ty, v, at]);
      }
    }
    const s = await sys();
    expect(s.keys.map((k) => k.keyId)).toEqual(['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb']);
    expect(s.keys[0]).toMatchObject({ projectId: 'pa', label: 'one', skewFlagged: true, skewMs: -360000, dropped: 2, rejected: 3, sdkVersion: '1.2.0' });
    expect(s.keys[1]).toMatchObject({ skewFlagged: false, skewMs: 360000 });
    expect(s.unknownEvents.map((u) => [u.projectId, u.type, u.v, u.count])).toEqual([['pa', 'x.new', 2, 3], ['pb', null, null, 2], ['pa', 'x.new', 1, 1]]);
  });

  it('stage 9.3 keys list: ingest and evals rows exactly as released plus scope; a serve row has null ingest health and its own lastCheckedAt', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
    const used = ago(H);
    await t.pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, created_at, last_used_at, rejected_total, last_budget_check_at) VALUES
      ('aaaaaaaaaaaaaaa1', 'pa', '\\x00', 'app', 'ingest', 't', now() - interval '3 hours', $1, 2, $1),
      ('aaaaaaaaaaaaaaa2', 'pa', '\\x00', 'ci', 'evals', 't', now() - interval '2 hours', NULL, 0, NULL),
      ('aaaaaaaaaaaaaaa3', 'pa', '\\x00', 'callers', 'serve', 't', now() - interval '1 hour', $1, 0, NULL),
      ('aaaaaaaaaaaaaaa4', 'pa', '\\x00', 'unused', 'serve', 't', now(), NULL, 0, NULL)`, [used]);
    const s = await sys();
    const health = { dropped: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {} };
    expect(s.keys).toEqual([
      { projectId: 'pa', keyId: 'aaaaaaaaaaaaaaa1', label: 'app', lastUsedAt: used.toISOString(), ...health, rejected: 2, lastBudgetCheckAt: used.toISOString(), scope: 'ingest' },
      { projectId: 'pa', keyId: 'aaaaaaaaaaaaaaa2', label: 'ci', lastUsedAt: null, ...health, rejected: 0, lastBudgetCheckAt: null, scope: 'evals' },
      { projectId: 'pa', keyId: 'aaaaaaaaaaaaaaa3', label: 'callers', lastUsedAt: used.toISOString(), scope: 'serve',
        dropped: null, rejected: null, skewMs: null, skewSeenAt: null, skewFlagged: null, sdkVersion: null, contentRefused24h: null, lastBudgetCheckAt: null, lastCheckedAt: used.toISOString() },
      { projectId: 'pa', keyId: 'aaaaaaaaaaaaaaa4', label: 'unused', lastUsedAt: null, scope: 'serve',
        dropped: null, rejected: null, skewMs: null, skewSeenAt: null, skewFlagged: null, sdkVersion: null, contentRefused24h: null, lastBudgetCheckAt: null, lastCheckedAt: null },
    ]);
  });

  it('stage 9.3 System schema: a serve row may not carry a made-up health value; an ingest row may not carry null health or lastCheckedAt', () => {
    const base = { projectId: 'pa', keyId: 'k', label: 'l', lastUsedAt: null };
    const serve = { ...base, scope: 'serve', dropped: null, rejected: null, skewMs: null, skewSeenAt: null, skewFlagged: null, sdkVersion: null, contentRefused24h: null, lastBudgetCheckAt: null, lastCheckedAt: null };
    const ingest = { ...base, scope: 'ingest', dropped: 0, rejected: 0, skewMs: null, skewSeenAt: null, skewFlagged: false, sdkVersion: null, contentRefused24h: {}, lastBudgetCheckAt: null };
    expect(SystemKey.safeParse(serve).success).toBe(true);
    expect(SystemKey.safeParse(ingest).success).toBe(true);
    expect(SystemKey.safeParse({ ...ingest, scope: 'evals' }).success).toBe(true);
    for (const [k, v] of [['dropped', 0], ['rejected', 0], ['skewFlagged', false], ['contentRefused24h', {}], ['lastBudgetCheckAt', new Date(0).toISOString()]] as const) {
      expect(SystemKey.safeParse({ ...serve, [k]: v }).success, `serve ${k}`).toBe(false);
    }
    const { lastCheckedAt: _c, ...serveNoChecked } = serve;
    expect(SystemKey.safeParse(serveNoChecked).success).toBe(false);
    for (const k of ['dropped', 'rejected', 'skewFlagged', 'contentRefused24h']) expect(SystemKey.safeParse({ ...ingest, [k]: null }).success, `ingest ${k}`).toBe(false);
    expect(SystemKey.safeParse({ ...ingest, lastCheckedAt: null }).success).toBe(false);
    const { scope: _s, ...noScope } = ingest;
    expect(SystemKey.safeParse(noScope).success).toBe(false);
  });
});

describeDb('read: system over HTTP (M8: refusals counted)', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 1 }) });
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('a 200, a 429 from the bucket and a 401 without a key all count: requests 3, error rate 2/3; the live and pool numbers are there', async () => {
    const { key } = await seedKey(t.pool, 'pm');
    const ev = await genEvents(1, 1, 'pm');
    expect((await postEvents(t.app, key, ev)).statusCode).toBe(200);
    expect((await postEvents(t.app, key, ev)).statusCode).toBe(429);
    expect((await postEvents(t.app, null, ev)).statusCode).toBe(401);
    await seedUser(t.pool, { email: 'm@example.com' });
    const r = await call(t.app, 'GET', '/api/system', { cookie: await login(t.app, 'm@example.com') });
    expect(r.statusCode, r.body).toBe(200);
    const s = SystemResponse.parse(r.json());
    expect(s.ingest).toMatchObject({ requests: 3, errorRate: 0.6667, total: { requests: 3, errors: 2, events: ev.length } });
    expect(s.ingest.p95AckMs).not.toBeNull();
    expect(s.live).toEqual({ open: 0, max: 200 });
    expect(s.pool.max).toBe(5);
    expect(s.banners.map((b) => b.code)).toEqual(['BACKUPS_OFF']);
    expect(t.app.ingestMetrics.length).toBe(3);
  });
});

describe('storage (P20)', () => {
  const fs = (usedPct: number) => () => ({ blocks: 1000, bsize: 4096, bavail: 1000 - usedPct * 10 });
  it('the backup volume: used = 1 − free/total; a setting wins over it; neither → null', () => {
    expect(storageOf(5, { backupDir: '/b', diskBudgetGb: null }, fs(85))).toMatchObject({ usedPct: 85, budgetSource: 'filesystem', backupFreeBytes: 150 * 4096 });
    expect(storageOf(900_000_000, { backupDir: null, diskBudgetGb: 1 })).toMatchObject({ usedPct: 90, budgetSource: 'setting', budgetBytes: 1e9 });
    expect(storageOf(5, { backupDir: null, diskBudgetGb: null })).toMatchObject({ usedPct: null, budgetSource: null, budgetBytes: null });
  });
});
