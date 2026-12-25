/** The job runner: every minute (on the jobs-lock holder only) reads each job's state from `job_runs`, asks the
 *  schedule which job is due, and runs at most one job at a time (backup → restore check → retention order), so a
 *  restore check never races the dump it reads. Runs are not awaited by the tick; a slow dump never blocks a tick,
 *  a lead change or shutdown beyond `stop()`'s wait. */

import type { WebhookSender } from './webhooks.ts';
import type { Pool } from 'pg';
import type { Config } from '../config.ts';
import { runBackup } from './backup.ts';
import { createLeader, leaderClient, type Leader } from './leader.ts';
import { createEvalPurger, type EvalPurger } from './eval-purge.ts';
import type { ToolOptions } from './pg-tools.ts';
import { runRestoreCheck } from './restore-check.ts';
import { createRootSweeper, type RootSweeper } from '../otlp/sweep.ts';
import { createProjectPurger, type ProjectPurger } from './project-purge.ts';
import { runRetention } from './retention.ts';
import { closeInterrupted, jobState, recordRun, type JobName } from './runs.ts';
import { isDue } from './schedule.ts';

export const TICK_MS = 60_000;
/** the order a tick looks at the jobs in */
export const ORDER: readonly JobName[] = ['backup', 'restore_check', 'retention'];

export interface RunnerDeps {
  pool: Pool;
  config: Pick<Config, 'databaseUrl' | 'backupDir' | 'backupKeep'>;
  now?: () => Date;
  tools?: ToolOptions;
  log?: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
}

export interface JobRunner {
  /** one scheduling decision; resolves with the job started (its run is `running()`), or null */
  tick(): Promise<JobName | null>;
  /** the run in progress, if any */
  running(): Promise<void> | null;
  /** runs one job now, whatever the schedule says (tests, a future "run now" button) */
  runNow(job: JobName): Promise<void>;
}

export function createJobRunner(d: RunnerDeps): JobRunner {
  const now = d.now ?? (() => new Date());
  const log = d.log ?? (() => undefined);
  const backupsOn = d.config.backupDir !== null;
  let current: Promise<void> | null = null;

  const work = (job: JobName, at: Date) => {
    if (job === 'retention') return () => runRetention(d.pool, at);
    if (job === 'backup') return () => runBackup({ pool: d.pool, databaseUrl: d.config.databaseUrl, dir: d.config.backupDir!, keep: d.config.backupKeep, now: at, ...(d.tools ? { tools: d.tools } : {}) });
    return () => runRestoreCheck({ pool: d.pool, databaseUrl: d.config.databaseUrl, now: at, ...(d.tools ? { tools: d.tools } : {}) });
  };

  const start = (job: JobName): Promise<void> => {
    const at = now();
    current = recordRun(d.pool, job, now, work(job, at)).then(
      (r) => { log(r.result === 'failed' ? 'error' : 'info', `job ${job}: ${r.result}`, { job, result: r.result, details: r.details }); },
      (err: unknown) => { log('error', `job ${job}: could not record the run`, { job, error: (err as Error).message }); },
    ).finally(() => { current = null; });
    return current;
  };

  return {
    async tick() {
      if (current) return null;
      const t = now();
      for (const job of ORDER) {
        if (isDue(job, await jobState(d.pool, job), t, backupsOn)) { void start(job); return job; }
      }
      return null;
    },
    running: () => current,
    async runNow(job) {
      while (current) await current;
      await start(job);
    },
  };
}

export interface Jobs { leader: Leader; stop(): Promise<void> }

/** starts the jobs lock and, while this instance holds it, a tick every `tickMs` (first one at once) */
export function startJobs(d: RunnerDeps & { tickMs?: number; retryMs?: number; webhooks?: WebhookSender; evalPurger?: EvalPurger; evalPurgePollMs?: number; rootSweeper?: RootSweeper; projectPurger?: ProjectPurger }): Jobs {
  const runner = createJobRunner(d);
  // stage 9.2 (phase-9 D2): the OTLP root sweep is its own loop on the leader too (every 10 minutes)
  // stage 9.2 (phase-9 D19): the background project purge, its own loop on the leader
  const projectPurger = d.projectPurger ?? createProjectPurger({ pool: d.pool, log: (level, msg, extra) => (d.log ?? (() => undefined))(level, msg, extra) });
  const sweeper = d.rootSweeper ?? createRootSweeper({ pool: d.pool, log: (level, msg, extra) => (d.log ?? (() => undefined))(level, msg, extra) });
  // stage 8.2 (D10): the eval purge is its own loop on the leader (it drains a queue), not a job tick
  const purger = d.evalPurger ?? createEvalPurger({ pool: d.pool, log: (level, msg, extra) => (d.log ?? (() => undefined))(level, msg, extra), ...(d.evalPurgePollMs ? { pollMs: d.evalPurgePollMs } : {}) });
  const log = d.log ?? (() => undefined);
  let timer: ReturnType<typeof setInterval> | null = null;
  // a tick reads `job_runs` before it starts a job, so `runner.running()` is still null while that read is in flight:
  // `stop()` waits for the tick itself too, and no tick starts after `stop()` (a job row written after shutdown)
  let ticking: Promise<void> | null = null;
  let stopped = false;
  const tick = (): void => {
    if (stopped || ticking || !leader.leading()) return;
    ticking = runner.tick().then(
      () => undefined,
      (err: unknown) => log('warn', `job tick failed: ${(err as Error).message}`),
    ).finally(() => { ticking = null; });
  };
  const leader = createLeader({
    connect: leaderClient(d.config.databaseUrl),
    ...(d.retryMs ? { retryMs: d.retryMs } : {}),
    log: (m) => log('info', m),
    onLead: () => {
      void closeInterrupted(d.pool, (d.now ?? (() => new Date()))()).catch(() => undefined);
      if (!backupsOn(d)) log('info', 'backups are off (STEWARD_CONSOLE_BACKUP_DIR is not set): no backup or restore check is scheduled');
      d.webhooks?.start(); // stage 5.2 (R6): the sender is its own loop on the leader, not a job tick
      purger.start();
      sweeper.start();
      projectPurger.start();
      tick();
      timer = setInterval(tick, d.tickMs ?? TICK_MS);
      timer.unref();
    },
    onLose: (why) => { if (timer) clearInterval(timer); timer = null; void d.webhooks?.stop(); void purger.stop(); void sweeper.stop(); void projectPurger.stop(); log('warn', `gave up the jobs lock: ${why}`); },
  });
  leader.start();
  return {
    leader,
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      await ticking;
      await runner.running()?.catch(() => undefined);
      await d.webhooks?.stop();
      await purger.stop();
      await sweeper.stop();
      await projectPurger.stop();
      await leader.stop();
    },
  };
}

const backupsOn = (d: RunnerDeps): boolean => d.config.backupDir !== null;
