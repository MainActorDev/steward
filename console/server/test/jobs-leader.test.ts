/** A11 (second instance, done-when 5): two job runners on one database — only the jobs-lock holder runs jobs; when its
 *  connection goes, the other takes the lock within one retry interval. Also: a crashed run's `running` row is closed. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { Client, type Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { createLeader, leaderClient, type Leader } from '../src/jobs/leader.ts';
import { startJobs, type Jobs } from '../src/jobs/runner.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const RETRY = 200;
const until = async (what: string | (() => string), ok: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> => {
  const t0 = Date.now();
  while (!(await ok())) { if (Date.now() - t0 > ms) throw new Error(`timed out: ${typeof what === 'string' ? what : what()}`); await new Promise((r) => setTimeout(r, 20)); }
};

describeDb('the jobs lock', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => { db = await createTestDb(); pool = createPool(db.url, { max: 4 }); });
  afterAll(async () => { await pool.end(); await db.drop(); });

  it('only one of two leaders holds the lock; terminating its connection hands the lock over within one retry interval', async () => {
    const events: string[] = [];
    const mk = (name: string): Leader => createLeader({ connect: leaderClient(db.url), retryMs: RETRY, onLead: () => events.push(`${name}:lead`), onLose: () => events.push(`${name}:lose`) });
    const a = mk('a');
    const b = mk('b');
    try {
      a.start();
      await until('a leads', () => a.leading());
      b.start();
      await new Promise((r) => setTimeout(r, 3 * RETRY));
      expect([a.leading(), b.leading()]).toEqual([true, false]);
      const admin = new Client({ connectionString: db.url });
      await admin.connect();
      const t0 = Date.now();
      await admin.query('SELECT pg_terminate_backend($1)', [a.pid()]);
      await admin.end();
      await until(() => `b leads (${events.join(',')}; a=${a.leading()} b=${b.leading()} apid=${a.pid()} bpid=${b.pid()})`, () => b.leading(), 3 * RETRY + 1_000);
      expect(Date.now() - t0).toBeLessThan(2 * RETRY + 500);
      await until('a lost the lead', () => !a.leading(), 2 * RETRY + 1_000);
      expect(events.slice(0, 1)).toEqual(['a:lead']);
      expect(events).toContain('a:lose');
      expect(events).toContain('b:lead');
      await new Promise((r) => setTimeout(r, 3 * RETRY));
      expect([a.leading(), b.leading()]).toEqual([false, true]);
    } finally {
      await a.stop(); await b.stop();
    }
  });

  it('two job runners: only the lock holder writes job_runs; stopping it hands the jobs to the other', async () => {
    await pool.query('TRUNCATE job_runs');
    const config = { databaseUrl: db.url, backupDir: null, backupKeep: 14 };
    const logs: string[] = [];
    const mk = (name: string): Jobs => startJobs({ pool, config, retryMs: RETRY, tickMs: 50, log: (_l, m) => logs.push(`${name}: ${m}`) });
    const one = mk('one');
    await until('one leads', () => one.leader.leading());
    const two = mk('two');
    try {
      await until('a retention run', async () => (await pool.query(`SELECT 1 FROM job_runs WHERE result = 'ok'`)).rowCount! > 0);
      await new Promise((r) => setTimeout(r, 4 * RETRY));
      expect(two.leader.leading()).toBe(false);
      expect(logs.filter((l) => l.startsWith('two: job'))).toEqual([]);
      expect(logs.filter((l) => l.startsWith('one: job retention'))).toHaveLength(1);
      await one.stop();
      await until('two leads', () => two.leader.leading(), 3 * RETRY + 1_000);
    } finally {
      await one.stop(); await two.stop();
    }
  });

  it('a runner that does not hold the lock runs nothing, even with a job due on every tick', async () => {
    await pool.query('TRUNCATE job_runs');
    const holder = createLeader({ connect: leaderClient(db.url), retryMs: RETRY });
    holder.start();
    await until('the holder leads', () => holder.leading());
    const jobs = startJobs({ pool, config: { databaseUrl: db.url, backupDir: null, backupKeep: 14 }, retryMs: RETRY, tickMs: 50 });
    try {
      await new Promise((r) => setTimeout(r, 6 * RETRY));
      expect(jobs.leader.leading()).toBe(false);
      expect((await pool.query('SELECT count(*)::int AS n FROM job_runs')).rows[0].n).toBe(0); // retention was due all along
      await holder.stop();
      await until('the runner leads and runs retention', async () => (await pool.query(`SELECT 1 FROM job_runs WHERE job = 'retention'`)).rowCount === 1, 3 * RETRY + 2_000);
    } finally { await holder.stop(); await jobs.stop(); }
  });

  it('stop() during a tick that is still reading job_runs: nothing is written after stop() resolves', async () => {
    await pool.query('TRUNCATE job_runs');
    // the tick's first read (a job's state) is held for 300 ms, so stop() lands while it is in flight and before the
    // runner has started a job (runner.running() is still null then)
    let reading: (() => void) | null = null;
    const readStarted = new Promise<void>((r) => { reading = r; });
    let held = false;
    const slow = new Proxy(pool, {
      get(t, k, r) {
        if (k !== 'query') return Reflect.get(t, k, r);
        return async (text: unknown, ...rest: unknown[]) => {
          if (!held && typeof text === 'string' && text.includes('FROM job_runs WHERE job = $1')) {
            held = true; reading!();
            await new Promise((res) => setTimeout(res, 300));
          }
          return (t.query as (...a: unknown[]) => unknown)(text, ...rest);
        };
      },
    });
    const jobs = startJobs({ pool: slow, config: { databaseUrl: db.url, backupDir: null, backupKeep: 14 }, retryMs: RETRY, tickMs: 60_000 });
    let stopped = false;
    try {
      await readStarted;
      await jobs.stop();
      stopped = true;
      const after = (await pool.query('SELECT count(*)::int AS n FROM job_runs')).rows[0].n;
      await new Promise((r) => setTimeout(r, 1_000));
      expect((await pool.query('SELECT count(*)::int AS n FROM job_runs')).rows[0].n).toBe(after);
    } finally { if (!stopped) await jobs.stop(); }
  });

  it('a run left `running` by a crash is closed as failed by the next lock holder', async () => {
    await pool.query('TRUNCATE job_runs');
    await pool.query(`INSERT INTO job_runs (job, started_at, result) VALUES ('backup', now() - interval '2 hours', 'running')`);
    const jobs = startJobs({ pool, config: { databaseUrl: db.url, backupDir: null, backupKeep: 14 }, retryMs: RETRY, tickMs: 60_000 });
    try {
      await until('closed', async () => (await pool.query(`SELECT 1 FROM job_runs WHERE job = 'backup' AND result = 'failed'`)).rowCount === 1);
      const d = (await pool.query(`SELECT details FROM job_runs WHERE job = 'backup'`)).rows[0].details;
      expect(d.error).toMatch(/interrupted/);
    } finally { await jobs.stop(); }
  });
});
