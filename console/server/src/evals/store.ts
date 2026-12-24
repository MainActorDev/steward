/** Eval runs: the `POST /v1/evals` write (phase-8 plan D3, D6, D16–D19, D26). One transaction, statements in the D17
 *  order:
 *   1. `SET LOCAL log_parameter_max_length_on_error = 0` — a failing write never logs its bind parameters (D18, p1 f);
 *   2. `pg_advisory_xact_lock(hashtextextended('evals:' || project, 0))` — the `evals:` namespace cannot equal the
 *      released keys (`agents:` + project, `<project>/<run>` content tombstones, ADMINS/MIGRATION/JOBS/PRESENCE
 *      integer keys); the gate `PUT` and the suite delete take the same lock (chunk D);
 *   3. the `run_key` lookup → replay (same raw-body sha256: 200 with the stored verdict) or `422 EVAL_RUN_MISMATCH`;
 *   4. caps (D16): 100 suites (only when the suite row is new), 2,000 runs per project per UTC day → `409 EVAL_LIMIT`;
 *   5. the suite upsert (the column DEFAULT gives a new suite the ETag of `null`, D25);
 *   6. the gate, then alias → version and the baseline run — read BEFORE this run's insert, so a run never compares
 *      with itself (D26);
 *   7. the run, results and details inserts (immutable rows, D19);
 *   8. `last_run_at`.
 *  Every check that a cap or the replay depends on runs after step 2 (pitfall: checks outside the lock). */

import type { Pool, PoolClient } from 'pg';
import { tx } from '../db/pool.ts';
import { HttpProblem, ProblemWith } from '../http/problem.ts';
import type { ValidRun } from './validate.ts';
import { computeVerdict, DEFAULT_BASELINE_REF, passRate, runFacts, type Baseline, type Gate, type Verdict } from './verdict.ts';

export const MAX_SUITES = 100;
export const MAX_RUNS_PER_DAY = 2_000;

export interface EvalAnswer {
  id: string;
  suite: string;
  verdict: Verdict;
  reasons: string[];
  passRate: number;
  cases: number;
  passed: number;
  scoreMeans: Record<string, number>;
  /** the run compared with (D26); `ref` is additive to the 8.1 contract (the SDK reader ignores extra fields) */
  baseline: { runId: string; alias: string; version: string; ref: string; passRate: number } | null;
  url: string;
  replayed: boolean;
  /** when the gate this verdict used was last set (from the run's snapshot); null without a gate */
  gateSetAt: string | null;
}

/** what the run row keeps about its verdict (`verdict_detail`, server-made; never rewritten, D6/D19) */
export interface VerdictDetail {
  gate: Gate | null;
  gateEtag: string;
  gateSetAt: string | null;
  reasons: string[];
  baseline: EvalAnswer['baseline'];
  /** the alias's version when the run was posted (null without a baseline rule or when unresolvable) */
  aliasVersion: string | null;
  newlyFailing: string[];
}

/** a stored gate (written by the gate `PUT`, which validates and normalises it) with D5's defaults applied */
export function storedGate(v: unknown): Gate | null {
  if (v === null || v === undefined || typeof v !== 'object') return null;
  const g = v as Record<string, unknown>;
  const b = g['baseline'] as Record<string, unknown> | undefined;
  return {
    ...(typeof g['minPassRate'] === 'number' ? { minPassRate: g['minPassRate'] } : {}),
    ...(g['minScores'] && typeof g['minScores'] === 'object' ? { minScores: g['minScores'] as Record<string, number> } : {}),
    ...(b && typeof b === 'object' ? {
      baseline: {
        alias: String(b['alias']),
        ref: typeof b['ref'] === 'string' ? b['ref'] : DEFAULT_BASELINE_REF,
        maxPassRateDrop: typeof b['maxPassRateDrop'] === 'number' ? b['maxPassRateDrop'] : 0,
        noNewFailures: b['noNewFailures'] === true,
      },
    } : {}),
    onMissingBaseline: g['onMissingBaseline'] === 'fail' ? 'fail' : 'pass',
  };
}

export const runUrl = (publicUrl: string, projectId: string, suite: string, id: string): string =>
  new URL(`/p/${encodeURIComponent(projectId)}/evals/${encodeURIComponent(suite)}/runs/${id}`, publicUrl).toString();

/** D26: the alias's current version for the run's own agent, and that suite's newest PASSING run on the gate's ref and
 *  that version. Reads only (the caller holds the `evals:` lock, and runs before its own insert). */
export async function resolveBaseline(c: Pick<PoolClient, 'query'>, projectId: string, suite: string, gate: Gate, agentId: string | null,
  /** "Test this gate": judge a stored run against the runs received before it (never itself or later ones); compared
   *  in SQL by the run's id, so the stored microseconds decide (a JS Date would drop them, and a baseline received in
   *  the same millisecond would vanish) */
  before: { id: string } | null = null): Promise<Baseline> {
  const b = gate.baseline;
  if (!b) return { kind: 'none' };
  if (agentId === null) return { kind: 'unresolvable', why: 'the run has no agent id' };
  const agent = await c.query('SELECT 1 FROM agents WHERE project_id = $1 AND agent_id = $2', [projectId, agentId]);
  if (agent.rowCount === 0) return { kind: 'unresolvable', why: `agent ${agentId} not found` };
  const al = (await c.query<{ version: number }>('SELECT version FROM agent_aliases WHERE project_id = $1 AND agent_id = $2 AND alias = $3', [projectId, agentId, b.alias])).rows[0];
  if (!al) return { kind: 'unresolvable', why: `alias ${b.alias} not found on agent ${agentId}` };
  const version = String(al.version);
  const row = (await c.query<{ id: string; cases: number; passed: number }>(
    `SELECT id, cases, passed FROM eval_runs
      WHERE project_id = $1 AND suite = $2 AND agent_id = $3 AND agent_version = $4 AND git_ref = $5 AND verdict = 'pass'
        AND ($6::uuid IS NULL OR (received_at, id) < (SELECT j.received_at, j.id FROM eval_runs j WHERE j.project_id = $1 AND j.id = $6::uuid))
      ORDER BY received_at DESC, id DESC LIMIT 1`, [projectId, suite, agentId, version, b.ref, before?.id ?? null])).rows[0];
  if (!row) return { kind: 'missing', agentId, alias: b.alias, version, ref: b.ref };
  const passing = (await c.query<{ case_id: string }>('SELECT case_id FROM eval_results WHERE project_id = $1 AND run_id = $2 AND pass', [projectId, row.id])).rows.map((r) => r.case_id);
  // OQ3: a baseline whose case rows retention already removed counts as missing (its per-case comparison is gone)
  if (passing.length === 0 && row.passed > 0) return { kind: 'missing', agentId, alias: b.alias, version, ref: b.ref };
  return { kind: 'found', runId: row.id, alias: b.alias, version, ref: b.ref, cases: row.cases, passed: row.passed, passing: new Set(passing) };
}

interface StoredRun { id: string; suite: string; body_sha256: string; verdict: Verdict; verdict_detail: VerdictDetail; cases: number; passed: number; score_means: Record<string, number> }

function answerOf(r: StoredRun, publicUrl: string, projectId: string, replayed: boolean): EvalAnswer {
  return {
    id: r.id, suite: r.suite, verdict: r.verdict, reasons: r.verdict_detail.reasons,
    passRate: passRate(r), cases: r.cases, passed: r.passed, scoreMeans: r.score_means,
    baseline: r.verdict_detail.baseline, url: runUrl(publicUrl, projectId, r.suite, r.id), replayed,
    gateSetAt: r.verdict_detail.gateSetAt,
  };
}

/** test seams: run inside the transaction (after the lock / before the run insert) */
export interface PostHooks { afterLock?: (c: PoolClient) => Promise<void>; beforeInsert?: (c: PoolClient) => Promise<void> }

/** `POST /v1/evals` after validation: `{ created, answer }` (201 when created, 200 for a replay) */
export async function postEvalRun(pool: Pool, o: { projectId: string; bodySha256: string; run: ValidRun; publicUrl: string; hooks?: PostHooks }): Promise<{ created: boolean; answer: EvalAnswer }> {
  const { projectId, run } = o;
  return tx(pool, async (c) => {
    await c.query('SET LOCAL log_parameter_max_length_on_error = 0');
    await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1::text, 0))`, [projectId]);
    await o.hooks?.afterLock?.(c);

    const prior = (await c.query<StoredRun>(
      'SELECT id, suite, body_sha256, verdict, verdict_detail, cases, passed, score_means FROM eval_runs WHERE project_id = $1 AND run_key = $2',
      [projectId, run.runKey])).rows[0];
    if (prior) {
      // D3: compared by the raw request bytes' hash, never by re-serialising stored jsonb
      if (prior.body_sha256 !== o.bodySha256) throw new HttpProblem(422, 'EVAL_RUN_MISMATCH', 'this runKey was already used for a different eval run; a retry must send the same body, a new run needs a new runKey');
      return { created: false, answer: answerOf(prior, o.publicUrl, projectId, true) };
    }

    const suite = (await c.query<{ gate: unknown; gate_etag: string; gate_updated_at: Date | null }>(
      'SELECT gate, gate_etag, gate_updated_at FROM eval_suites WHERE project_id = $1 AND suite = $2', [projectId, run.suite])).rows[0];
    if (!suite) {
      const n = Number((await c.query<{ n: string }>('SELECT count(*) AS n FROM eval_suites WHERE project_id = $1', [projectId])).rows[0]!.n);
      if (n >= MAX_SUITES) throw new ProblemWith(409, 'EVAL_LIMIT', `this project already has ${MAX_SUITES} eval suites, the most it can hold; delete a suite first`, { cap: 'suites', limit: MAX_SUITES });
    }
    const today = Number((await c.query<{ n: string }>(
      `SELECT count(*) AS n FROM eval_runs WHERE project_id = $1 AND received_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`, [projectId])).rows[0]!.n);
    if (today >= MAX_RUNS_PER_DAY) throw new ProblemWith(409, 'EVAL_LIMIT', `this project already received ${MAX_RUNS_PER_DAY} eval runs today (UTC), the most it accepts per day`, { cap: 'runsPerDay', limit: MAX_RUNS_PER_DAY });

    let s = suite;
    if (!s) {
      try {
        s = (await c.query<{ gate: unknown; gate_etag: string; gate_updated_at: Date | null }>(
          'INSERT INTO eval_suites (project_id, suite) VALUES ($1, $2) RETURNING gate, gate_etag, gate_updated_at', [projectId, run.suite])).rows[0]!;
      } catch (err) {
        // the key's project was deleted meanwhile (FK): the key is gone with it
        if ((err as { code?: string }).code === '23503') throw new HttpProblem(404, 'NOT_FOUND', 'no such project');
        throw err;
      }
    }

    const gate = storedGate(s.gate);
    const base = gate ? await resolveBaseline(c, projectId, run.suite, gate, run.agentId) : { kind: 'none' } as const;
    const facts = runFacts(run.cases);
    const v = computeVerdict(gate, facts, base);
    const detail: VerdictDetail = {
      gate, gateEtag: s.gate_etag, gateSetAt: gate && s.gate_updated_at ? s.gate_updated_at.toISOString() : null,
      reasons: v.reasons, baseline: v.baseline,
      aliasVersion: base.kind === 'found' || base.kind === 'missing' ? base.version : null,
      newlyFailing: v.newlyFailing,
    };
    await o.hooks?.beforeInsert?.(c);
    const row = (await c.query<StoredRun & { received_at: Date }>(
      `INSERT INTO eval_runs (project_id, suite, run_key, body_sha256, git_sha, git_ref, agent_id, agent_version, agent_alias, trace_project,
         started_at, ended_at, cases, passed, score_means, verdict, verdict_detail, baseline_run_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       RETURNING id, suite, body_sha256, verdict, verdict_detail, cases, passed, score_means, received_at`,
      [projectId, run.suite, run.runKey, o.bodySha256, run.gitSha, run.gitRef, run.agentId, run.agentVersion, run.agentAlias, run.traceProject,
        run.startedAt, run.endedAt, facts.cases, facts.passed, JSON.stringify(facts.scoreMeans), v.verdict, JSON.stringify(detail), v.baseline?.runId ?? null])).rows[0]!;
    const cs = run.cases;
    await c.query(
      `INSERT INTO eval_results (project_id, run_id, case_id, pass, scores, trace_id, run_span_id, received_at)
       SELECT $1, $2, x.case_id, x.pass, x.scores::jsonb, x.trace_id, x.run_span_id, $8
         FROM unnest($3::text[], $4::boolean[], $5::text[], $6::text[], $7::text[]) AS x (case_id, pass, scores, trace_id, run_span_id)`,
      [projectId, row.id, cs.map((x) => x.id), cs.map((x) => x.pass), cs.map((x) => JSON.stringify(x.scores)), cs.map((x) => x.traceId), cs.map((x) => x.runId), row.received_at]);
    const withText = cs.filter((x) => x.metric !== null || x.detail !== null);
    if (withText.length > 0) {
      await c.query(
        `INSERT INTO eval_case_details (project_id, run_id, case_id, metric, detail, received_at)
         SELECT $1, $2, x.case_id, x.metric, x.detail, $6 FROM unnest($3::text[], $4::text[], $5::text[]) AS x (case_id, metric, detail)`,
        [projectId, row.id, withText.map((x) => x.id), withText.map((x) => x.metric), withText.map((x) => x.detail), row.received_at]);
    }
    await c.query('UPDATE eval_suites SET last_run_at = $3 WHERE project_id = $1 AND suite = $2', [projectId, run.suite, row.received_at]);
    return { created: true, answer: answerOf(row, o.publicUrl, projectId, false) };
  });
}
