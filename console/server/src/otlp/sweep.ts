/** The OTLP root sweep (phase-9 plan D2, §5.1 D2; stage 9.2): a loop on the jobs leader (every 10 minutes, like the
 *  eval purge it is not a job tick) that re-points rows left under `otlp:<trace>` although their run is now known —
 *  after a crash between the writer's statements, or when a parent stored by a batch that held no root reached its
 *  run later. Per project with waiting rows (the `spans_otlp_waiting` partial index), in one transaction under the
 *  project's `otlp:` advisory lock (the writer's lock, so the sweep never races a batch), with a 60 s statement
 *  timeout: (1) waiting spans whose parent has a run follow it, repeated down the chain; (2) waiting spans of traces
 *  that have a root go under the smallest root; (2b) in those traces, orphans (parent never stored, or none) under a
 *  bigger root move to the smallest one with their descendants — the backstop for the owner's two-roots ruling (the
 *  writer does it in the late root's own transaction, so this sees only rows that predate it); (3) usage and content
 *  of every span that has a run follow it (in those traces, also of spans that moved between roots).
 *  Traces whose root never comes stay waiting (System counts them) and leave with span retention. */

import type { Pool } from 'pg';
import { errorCode, type PurgeError } from '../jobs/eval-purge.ts';

export const SWEEP_EVERY_MS = 10 * 60_000;
const STATEMENT_TIMEOUT_MS = 60_000;

/** `waiting` (9.4, S6 "M still waiting"): spans still under an `otlp:` placeholder after the pass, projects being
 *  deleted left out (as on System's per-project rows); read through `spans_otlp_waiting` */
export interface SweepResult { projects: number; spans: number; usage: number; content: number; waiting: number }

/** one pass over every project with waiting rows */
export async function sweepOnce(pool: Pool): Promise<SweepResult> {
  const total: SweepResult = { projects: 0, spans: 0, usage: 0, content: 0, waiting: 0 };
  const projects = (await pool.query<{ project_id: string }>(`SELECT DISTINCT s.project_id FROM spans s WHERE s.run_id LIKE 'otlp:%'
      AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = s.project_id) ORDER BY s.project_id` /* D19: never re-point rows of a project being purged (an UPDATE's new version could land behind the purge's block cursor) */)).rows.map((r) => r.project_id);
  for (const project of projects) {
    const c = await pool.connect();
    let broken = false;
    try {
      await c.query('BEGIN');
      await c.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
      await c.query('SET LOCAL log_parameter_max_length_on_error = 0');
      await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('otlp:' || $1, 0))`, [project]);
      const traces = (await c.query<{ trace_id: string }>(`SELECT DISTINCT trace_id FROM spans WHERE project_id = $1 AND run_id LIKE 'otlp:%' ORDER BY trace_id`, [project])).rows.map((r) => r.trace_id);
      for (let i = 0; i < 1_000; i++) {
        const n = (await c.query(
          `UPDATE spans x SET run_id = p.run_id FROM spans p
            WHERE x.project_id = $1 AND x.run_id LIKE 'otlp:%' AND p.project_id = $1 AND p.trace_id = x.trace_id
              AND p.span_id = x.parent_span_id AND p.run_id NOT LIKE 'otlp:%'`, [project])).rowCount ?? 0;
        total.spans += n;
        if (n === 0) break;
      }
      total.spans += (await c.query(
        `UPDATE spans x SET run_id = r.root
           FROM (SELECT DISTINCT ON (trace_id) trace_id, span_id AS root FROM spans
                  WHERE project_id = $1 AND kind = 'run' AND parent_span_id IS NULL
                    AND trace_id IN (SELECT trace_id FROM spans WHERE project_id = $1 AND run_id LIKE 'otlp:%')
                  ORDER BY trace_id, span_id) r
          WHERE x.project_id = $1 AND x.trace_id = r.trace_id AND x.run_id = 'otlp:' || r.trace_id`, [project])).rowCount ?? 0;
      // (2b) orphans under a bigger root → the smallest root, then their descendants (OTLP non-Steward rows only)
      const orphans = (await c.query(
        `WITH smallest AS (SELECT DISTINCT ON (trace_id) trace_id, span_id AS root FROM spans
                            WHERE project_id = $1 AND trace_id = ANY($2::text[]) AND kind = 'run' AND parent_span_id IS NULL
                            ORDER BY trace_id, span_id)
         UPDATE spans x SET run_id = m.root FROM smallest m
          WHERE x.project_id = $1 AND x.trace_id = m.trace_id AND x.run_id <> m.root AND x.run_id NOT LIKE 'otlp:%'
            AND x.kind <> 'run' AND x.attrs->>'source' = 'otlp' AND NOT (x.attrs ? 'steward.run.id')
            AND (x.parent_span_id IS NULL OR NOT EXISTS (SELECT 1 FROM spans p WHERE p.project_id = $1 AND p.span_id = x.parent_span_id))`,
        [project, traces])).rowCount ?? 0;
      total.spans += orphans;
      for (let i = 0; orphans > 0 && i < 1_000; i++) {
        const n = (await c.query(
          `UPDATE spans x SET run_id = p.run_id FROM spans p
            WHERE x.project_id = $1 AND x.trace_id = ANY($2::text[]) AND p.project_id = $1 AND p.trace_id = x.trace_id
              AND p.span_id = x.parent_span_id AND x.run_id <> p.run_id AND p.run_id NOT LIKE 'otlp:%'
              AND x.kind <> 'run' AND x.attrs->>'source' = 'otlp' AND NOT (x.attrs ? 'steward.run.id')`, [project, traces])).rowCount ?? 0;
        total.spans += n;
        if (n === 0) break;
      }
      for (const table of ['usage', 'content'] as const) {
        const n = (await c.query(
          `UPDATE ${table} x SET run_id = s.run_id FROM spans s
            WHERE x.project_id = $1 AND x.trace_id = ANY($2::text[]) AND x.run_id NOT LIKE 'otlp:%' AND s.project_id = $1
              AND s.span_id = x.span_id AND x.run_id <> s.run_id AND s.attrs->>'source' = 'otlp'`, [project, traces])).rowCount ?? 0;
        if (table === 'usage') total.usage += n; else total.content += n;
      }
      total.usage += (await c.query(
        `UPDATE usage u SET run_id = s.run_id FROM spans s
          WHERE u.project_id = $1 AND u.run_id LIKE 'otlp:%' AND s.project_id = $1 AND s.span_id = u.span_id AND s.run_id NOT LIKE 'otlp:%'`, [project])).rowCount ?? 0;
      total.content += (await c.query(
        `UPDATE content x SET run_id = s.run_id FROM spans s
          WHERE x.project_id = $1 AND x.run_id LIKE 'otlp:%' AND s.project_id = $1 AND s.span_id = x.span_id AND s.run_id NOT LIKE 'otlp:%'`, [project])).rowCount ?? 0;
      await c.query('COMMIT');
      total.projects += 1;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => { broken = true; });
      throw err;
    } finally {
      c.release(broken);
    }
  }
  total.waiting = Number((await pool.query<{ n: string }>(`SELECT count(*) AS n FROM spans s WHERE s.run_id LIKE 'otlp:%'
      AND NOT EXISTS (SELECT 1 FROM project_purge q WHERE q.project_id = s.project_id)`)).rows[0]!.n);
  return total;
}

export interface RootSweeper {
  start(): void;
  stop(): Promise<void>;
  /** the last failed pass (error code only, never message text); cleared by the next pass that commits */
  lastError(): PurgeError | null;
  /** when the last pass finished, or null (System: "root sweep last run") */
  lastRun(): string | null;
  /** 9.4 (S6 "re-pointed N spans, M still waiting"): the last committed pass's counts, or null before the first */
  lastPass(): { repointed: number; stillWaiting: number } | null;
  runOnce(): Promise<SweepResult>;
}

export function createRootSweeper(o: { pool: Pool; log?: (level: 'info' | 'warn', msg: string, extra?: Record<string, unknown>) => void; everyMs?: number }): RootSweeper {
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let busy: Promise<unknown> = Promise.resolve();
  let lastError: PurgeError | null = null;
  let lastRun: string | null = null;
  let lastPass: { repointed: number; stillWaiting: number } | null = null;
  const runOnce = async (): Promise<SweepResult> => {
    try {
      const r = await sweepOnce(o.pool);
      lastError = null;
      lastRun = new Date().toISOString();
      lastPass = { repointed: r.spans, stillWaiting: r.waiting };
      return r;
    } catch (err) {
      lastError = { at: new Date().toISOString(), code: errorCode(err) };
      throw err;
    }
  };
  const loop = (): void => {
    if (!running) return;
    busy = runOnce().then((r) => { if (r.spans + r.usage + r.content > 0) o.log?.('info', 'otlp root sweep: rows re-pointed', { ...r }); },
      (err: unknown) => o.log?.('warn', `otlp root sweep failed (retried next pass): ${errorCode(err)}`))
      .finally(() => { if (running) { timer = setTimeout(loop, o.everyMs ?? SWEEP_EVERY_MS); timer.unref(); } });
  };
  return {
    start: () => { if (running) return; running = true; loop(); },
    stop: async () => { running = false; if (timer) clearTimeout(timer); timer = null; await busy.catch(() => undefined); },
    lastError: () => lastError,
    lastRun: () => lastRun,
    lastPass: () => lastPass,
    runOnce,
  };
}
