/** `/api` eval reads (phase-8 plan §6.4, D11, D12, D28, D29; screen contract §20; owner-approved additions 3, 4, 5, 8,
 *  11). Members read every route (C4); a project the viewer cannot read, or that does not exist, is 404 (phase-7 rule).
 *  Path parts are checked in the handler before any SQL (a malformed suite → 404 SUITE_NOT_FOUND, a malformed run id →
 *  404 EVAL_RUN_NOT_FOUND); the case id is a QUERY parameter (p9: a legal 128-emoji id 404s as a path part).
 *  - `GET /api/projects/:id/evals` — suites with gate, last run, `runs30d`, `total`.
 *  - `GET …/evals/:suite?range=30|90|365&agent=&version=` — gate (+ `gateEtag`, `gateUpdatedAt`, `gateUpdatedBy`),
 *    `runs30d`, `total`, the trend (D29: ≤ 500 runs in the range → one point per run, `mode: 'runs'`; more → one bucket
 *    per UTC day with mean/min/max pass rate and pass/fail counts, `mode: 'daily'`) and the version comparison.
 *  - `GET …/evals/:suite/runs?cursor=&range=&agent=&version=&limit=` — 25 per page (`limit` 1–100), newest first
 *    (keyset on received_at, id), filtered as the trend (owner-approved G4), `total` of the filtered runs; each row with
 *    its baseline run's time (G1).
 *  - `GET …/evals/:suite/runs/:runId` — the run with its stored verdict, reasons, gate snapshot and baseline (with the
 *    baseline run's time, G2) and the alias's version at post time (`aliasVersion`, G3).
 *  - `GET …/evals/:suite/runs/:runId/cases?cursor=&failing=1` — 50 per page, failing first, each with `newlyFailing`,
 *    `runStored` (ONE grouped primary-key read on spans per page, D12/p8) and the run link (D28).
 *  - `GET …/evals/:suite/cases?id=` — one case's last 30 runs with `agentVersion`, `gitSha`, `gitRef`. */

import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { EVAL_SUITE_RE } from '@mainactordev/steward/console/eval-contract';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { getProject, type Project } from '../projects/projects.ts';
import { decodeCursor, encodeCursor, filterHash } from '../read/cursor.ts';
import { passRate, type Verdict } from './verdict.ts';
import type { VerdictDetail } from './store.ts';

export const RUNS_PAGE = 25;
export const CASES_PAGE = 50;
export const CASE_HISTORY = 30;
/** D29: above this many runs in the range the trend answers daily buckets */
export const TREND_MAX_POINTS = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const projectNotFound = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such project');
const suiteNotFound = (): HttpProblem => new HttpProblem(404, 'SUITE_NOT_FOUND', 'no such eval suite in this project');
const runNotFound = (): HttpProblem => new HttpProblem(404, 'EVAL_RUN_NOT_FOUND', 'no such eval run in this suite');
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const codePoints = (s: string): number => { let n = 0; for (const _ of s) n++; return n; };

const SuiteQuery = z.object({
  range: z.enum(['30', '90', '365']).default('90'),
  agent: z.string().min(1).max(128).optional(),
  version: z.string().min(1).max(128).optional(),
}).strict().refine((q) => q.version === undefined || q.agent !== undefined, 'version needs agent');
/** owner-approved sketch addition G4 (8.3): the runs list filtered as the trend (range, agent + version), with a page
 *  size for the trend's text table ("20 of 640 runs"); no range = every run of the suite */
export const RUNS_MAX_LIMIT = 100;
const RunsQuery = z.object({
  cursor: z.string().min(1).max(1024).optional(),
  range: z.enum(['30', '90', '365']).optional(),
  agent: z.string().min(1).max(128).optional(),
  version: z.string().min(1).max(128).optional(),
  limit: z.string().regex(/^\d{1,3}$/).transform(Number).refine((n) => n >= 1 && n <= RUNS_MAX_LIMIT, `limit is 1 to ${RUNS_MAX_LIMIT}`).optional(),
}).strict().refine((q) => q.version === undefined || q.agent !== undefined, 'version needs agent');
const CasesQuery = z.object({ cursor: z.string().min(1).max(1024).optional(), failing: z.enum(['1', '0']).optional() }).strict();
const CaseQuery = z.object({ id: z.string().min(1).max(512) }).strict();

type PS = { Params: { id: string; suite: string } };
type PR = { Params: { id: string; suite: string; runId: string } };

interface RunRow {
  id: string; received_at: Date; git_sha: string | null; git_ref: string | null; agent_id: string | null; agent_version: string | null;
  agent_alias: string | null; verdict: Verdict; cases: number; passed: number; baseline_run_id: string | null; t_us: string;
  baseline_received_at: Date | null;
}
// owner-approved sketch addition G1 (8.3): the baseline run's time by one primary-key lookup per row (a page is ≤ 100)
const RUN_COLS = `id, received_at, git_sha, git_ref, agent_id, agent_version, agent_alias, verdict, cases, passed, baseline_run_id,
  (extract(epoch FROM received_at) * 1000000)::bigint::text AS t_us,
  (SELECT b.received_at FROM eval_runs b WHERE b.project_id = eval_runs.project_id AND b.id = eval_runs.baseline_run_id) AS baseline_received_at`;
const runOf = (r: RunRow) => ({
  id: r.id, receivedAt: r.received_at.toISOString(), gitSha: r.git_sha, gitRef: r.git_ref, agentId: r.agent_id,
  agentVersion: r.agent_version, agentAlias: r.agent_alias, verdict: r.verdict, passRate: passRate(r), cases: r.cases,
  passed: r.passed, baselineRunId: r.baseline_run_id, baselineReceivedAt: iso(r.baseline_received_at),
});

/** whether the viewer may read `projectId` (every member reads every project today, C4; kept as one check so a later
 *  per-project role keeps the eval links and 404s right, D28) */
export async function canReadProject(pool: Pool, projectId: string): Promise<Project | null> {
  return getProject(pool, projectId);
}

/** case details follow the approvals rule (D9): the project's content retention capped at 30 days, 30 when off */
export const detailRetentionDays = (p: Project): number => (p.contentEnabled ? Math.min(30, p.retentionContentDays) : 30);

export function evalsApiRoutes(app: FastifyInstance, ctx: RouteCtx): void {
  const { pool } = ctx;
  const mustProject = async (id: string): Promise<Project> => (await canReadProject(pool, id)) ?? (() => { throw projectNotFound(); })();
  const checkSuite = (s: string): void => { if (!EVAL_SUITE_RE.test(s)) throw suiteNotFound(); };
  const mustSuite = async (projectId: string, suite: string) => {
    const s = (await pool.query<{ gate: unknown; gate_etag: string; gate_updated_at: Date | null; gate_updated_by_label: string | null; last_run_at: Date | null; created_at: Date }>(
      'SELECT gate, gate_etag, gate_updated_at, gate_updated_by_label, last_run_at, created_at FROM eval_suites WHERE project_id = $1 AND suite = $2', [projectId, suite])).rows[0];
    if (!s) throw suiteNotFound();
    return s;
  };
  const counts = async (projectId: string, suite: string): Promise<{ runs30d: number; total: number }> => {
    const r = (await pool.query<{ runs30d: number; total: number }>(
      `SELECT count(*) FILTER (WHERE received_at >= now() - interval '30 days')::int AS runs30d, count(*)::int AS total
         FROM eval_runs WHERE project_id = $1 AND suite = $2`, [projectId, suite])).rows[0]!;
    return r;
  };

  app.get<{ Params: { id: string } }>('/api/projects/:id/evals', { config: { role: 'member' } }, async (req) => {
    const p = await mustProject(req.params.id);
    const r = await pool.query<{ suite: string; gate: unknown; gate_etag: string; gate_updated_at: Date | null; gate_updated_by_label: string | null; last_run_at: Date | null;
      runs30d: number; total: number; last_id: string | null; last_verdict: Verdict | null; last_cases: number | null; last_passed: number | null; last_at: Date | null }>(
      `SELECT s.suite, s.gate, s.gate_etag, s.gate_updated_at, s.gate_updated_by_label, s.last_run_at, c.runs30d, c.total,
              l.id AS last_id, l.verdict AS last_verdict, l.cases AS last_cases, l.passed AS last_passed, l.received_at AS last_at
         FROM eval_suites s
         LEFT JOIN LATERAL (SELECT id, verdict, cases, passed, received_at FROM eval_runs r
                             WHERE r.project_id = s.project_id AND r.suite = s.suite ORDER BY received_at DESC, id DESC LIMIT 1) l ON true
         CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE received_at >= now() - interval '30 days')::int AS runs30d, count(*)::int AS total
                               FROM eval_runs r WHERE r.project_id = s.project_id AND r.suite = s.suite) c
        WHERE s.project_id = $1
        ORDER BY coalesce(s.last_run_at, s.created_at) DESC, s.suite`, [p.id]);
    return {
      suites: r.rows.map((s) => ({
        suite: s.suite, gate: s.gate, gateEtag: s.gate_etag, gateUpdatedAt: iso(s.gate_updated_at), gateUpdatedBy: s.gate_updated_by_label,
        lastRunAt: iso(s.last_run_at), runs30d: s.runs30d, total: s.total,
        last: s.last_id ? { id: s.last_id, verdict: s.last_verdict, passRate: passRate({ cases: s.last_cases!, passed: s.last_passed! }), receivedAt: s.last_at!.toISOString() } : null,
      })),
    };
  });

  app.get<PS>('/api/projects/:id/evals/:suite', { config: { role: 'member' } }, async (req) => {
    const { id, suite } = req.params;
    checkSuite(suite);
    const q = parse(SuiteQuery, req.query);
    const p = await mustProject(id);
    const s = await mustSuite(p.id, suite);
    const c = await counts(p.id, suite);
    const days = Number(q.range);
    const filt: unknown[] = [p.id, suite, days, q.agent ?? null, q.version ?? null];
    const where = `project_id = $1 AND suite = $2 AND received_at >= now() - make_interval(days => $3::int)
      AND ($4::text IS NULL OR agent_id = $4) AND ($5::text IS NULL OR agent_version = $5)`;
    const inRange = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM eval_runs WHERE ${where}`, filt)).rows[0]!.n;
    let trend;
    if (inRange <= TREND_MAX_POINTS) {
      const pts = await pool.query<{ id: string; received_at: Date; verdict: Verdict; cases: number; passed: number; agent_version: string | null; git_ref: string | null }>(
        `SELECT id, received_at, verdict, cases, passed, agent_version, git_ref FROM eval_runs WHERE ${where} ORDER BY received_at, id`, filt);
      trend = { range: days, runs: inRange, mode: 'runs' as const, points: pts.rows.map((x) => ({ runId: x.id, receivedAt: x.received_at.toISOString(), passRate: passRate(x), verdict: x.verdict, agentVersion: x.agent_version, gitRef: x.git_ref })), buckets: [] };
    } else {
      const b = await pool.query<{ day: string; runs: number; mean: number; min: number; max: number; pass: number; fail: number; none: number }>(
        `SELECT to_char(date_trunc('day', received_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, count(*)::int AS runs,
                avg(passed::float8 / nullif(cases, 0)) AS mean, min(passed::float8 / nullif(cases, 0)) AS min, max(passed::float8 / nullif(cases, 0)) AS max,
                count(*) FILTER (WHERE verdict = 'pass')::int AS pass, count(*) FILTER (WHERE verdict = 'fail')::int AS fail, count(*) FILTER (WHERE verdict = 'none')::int AS none
           FROM eval_runs WHERE ${where} GROUP BY 1 ORDER BY 1`, filt);
      trend = { range: days, runs: inRange, mode: 'daily' as const, points: [], buckets: b.rows.map((x) => ({ day: x.day, runs: x.runs, meanPassRate: x.mean, minPassRate: x.min, maxPassRate: x.max, pass: x.pass, fail: x.fail, none: x.none })) };
    }
    // D11 version comparison over every run of the suite (run rows are forever; p2 Q2)
    const v = await pool.query<{ agent_id: string | null; agent_version: string | null; runs: number; mean: number; last_at: Date; score_means: Record<string, number> | null }>(
      `SELECT r.agent_id, r.agent_version, count(*)::int AS runs, avg(r.passed::float8 / nullif(r.cases, 0)) AS mean, max(r.received_at) AS last_at,
              (SELECT jsonb_object_agg(k, m) FROM (SELECT e.key AS k, avg(e.value::text::float8) AS m FROM eval_runs x, jsonb_each(x.score_means) e
                 WHERE x.project_id = r.project_id AND x.suite = r.suite AND x.agent_id IS NOT DISTINCT FROM r.agent_id AND x.agent_version IS NOT DISTINCT FROM r.agent_version GROUP BY e.key) sm) AS score_means
         FROM eval_runs r WHERE r.project_id = $1 AND r.suite = $2
        GROUP BY r.project_id, r.suite, r.agent_id, r.agent_version ORDER BY max(r.received_at) DESC LIMIT 100`, [p.id, suite]);
    return {
      suite, gate: s.gate, gateEtag: s.gate_etag, gateUpdatedAt: iso(s.gate_updated_at), gateUpdatedBy: s.gate_updated_by_label,
      lastRunAt: iso(s.last_run_at), runs30d: c.runs30d, total: c.total,
      trend,
      versions: v.rows.map((x) => ({ agentId: x.agent_id, agentVersion: x.agent_version, runs: x.runs, meanPassRate: x.mean, lastRunAt: x.last_at.toISOString(), scoreMeans: x.score_means ?? {} })),
    };
  });

  app.get<PS>('/api/projects/:id/evals/:suite/runs', { config: { role: 'member' } }, async (req) => {
    const { id, suite } = req.params;
    checkSuite(suite);
    const q = parse(RunsQuery, req.query);
    const p = await mustProject(id);
    await mustSuite(p.id, suite);
    const f = filterHash({ suite, ...(q.range ? { range: q.range } : {}), ...(q.agent ? { agent: q.agent } : {}), ...(q.version ? { version: q.version } : {}) });
    const cur = q.cursor !== undefined ? decodeCursor(q.cursor, 'eval_runs', f) : null;
    if (cur && (cur.d !== 'older' || !UUID_RE.test(cur.id))) throw new HttpProblem(400, 'INVALID_CURSOR', 'the cursor is not valid; start again from the first page');
    const limit = q.limit ?? RUNS_PAGE;
    const filt: unknown[] = [p.id, suite, q.range ? Number(q.range) : null, q.agent ?? null, q.version ?? null];
    const where = `project_id = $1 AND suite = $2 AND ($3::int IS NULL OR received_at >= now() - make_interval(days => $3::int))
      AND ($4::text IS NULL OR agent_id = $4) AND ($5::text IS NULL OR agent_version = $5)`;
    const r = await pool.query<RunRow>(
      `SELECT ${RUN_COLS} FROM eval_runs
        WHERE ${where}
          AND ($6::bigint IS NULL OR (received_at, id) < ('epoch'::timestamptz + $6::bigint * interval '1 microsecond', $7::uuid))
        ORDER BY received_at DESC, id DESC LIMIT $8`, [...filt, cur ? cur.t : null, cur ? cur.id : null, limit + 1]);
    const more = r.rows.length > limit;
    const page = r.rows.slice(0, limit);
    const last = page.at(-1);
    const total = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM eval_runs WHERE ${where}`, filt)).rows[0]!.n;
    return { runs: page.map(runOf), total, next: more && last ? encodeCursor({ k: 'eval_runs', d: 'older', t: last.t_us, id: last.id, f }) : null };
  });

  const mustRun = async (projectId: string, suite: string, runId: string) => {
    if (!UUID_RE.test(runId)) throw runNotFound();
    const r = (await pool.query<RunRow & { started_at: Date | null; ended_at: Date | null; trace_project: string | null; score_means: Record<string, number>; verdict_detail: VerdictDetail }>(
      `SELECT ${RUN_COLS}, started_at, ended_at, trace_project, score_means, verdict_detail FROM eval_runs WHERE project_id = $1 AND suite = $2 AND id = $3`, [projectId, suite, runId])).rows[0];
    if (!r) throw runNotFound();
    return r;
  };

  app.get<PR>('/api/projects/:id/evals/:suite/runs/:runId', { config: { role: 'member' } }, async (req) => {
    const { id, suite, runId } = req.params;
    checkSuite(suite);
    const p = await mustProject(id);
    const r = await mustRun(p.id, suite, runId);
    const d = r.verdict_detail;
    return {
      run: {
        ...runOf(r), startedAt: iso(r.started_at), endedAt: iso(r.ended_at), traceProject: r.trace_project, scoreMeans: r.score_means,
        reasons: d.reasons ?? [], gate: d.gate ?? null, gateSetAt: d.gateSetAt ?? null,
        // owner-approved sketch additions G2, G3 (8.3): the baseline run's time; the alias's version at post time
        baseline: d.baseline ? { ...d.baseline, receivedAt: iso(r.baseline_received_at) } : null, aliasVersion: d.aliasVersion ?? null,
        failing: r.cases - r.passed, newlyFailing: (d.newlyFailing ?? []).length,
      },
      detailRetentionDays: detailRetentionDays(p),
    };
  });

  app.get<PR>('/api/projects/:id/evals/:suite/runs/:runId/cases', { config: { role: 'member' } }, async (req) => {
    const { id, suite, runId } = req.params;
    checkSuite(suite);
    const q = parse(CasesQuery, req.query);
    const p = await mustProject(id);
    const run = await mustRun(p.id, suite, runId);
    const onlyFailing = q.failing === '1';
    const f = filterHash({ runId, ...(onlyFailing ? { failing: true } : {}) });
    const cur = q.cursor !== undefined ? decodeCursor(q.cursor, 'eval_cases', f) : null;
    if (cur && (cur.d !== 'older' || (cur.t !== '0' && cur.t !== '1'))) throw new HttpProblem(400, 'INVALID_CURSOR', 'the cursor is not valid; start again from the first page');
    // failing first (pass = false sorts first), then by case id; keyset on (pass, case_id)
    const r = await pool.query<{ case_id: string; pass: boolean; scores: Record<string, number>; trace_id: string | null; run_span_id: string | null; metric: string | null; detail: string | null; has_detail: boolean }>(
      `SELECT x.case_id, x.pass, x.scores, x.trace_id, x.run_span_id, d.metric, d.detail, d.case_id IS NOT NULL AS has_detail
         FROM eval_results x LEFT JOIN eval_case_details d ON d.project_id = x.project_id AND d.run_id = x.run_id AND d.case_id = x.case_id
        WHERE x.project_id = $1 AND x.run_id = $2 AND (NOT $3::boolean OR NOT x.pass)
          AND ($4::int IS NULL OR (x.pass::int, x.case_id COLLATE "C") > ($4::int, $5::text COLLATE "C"))
        ORDER BY x.pass::int, x.case_id COLLATE "C" LIMIT $6`,
      [p.id, run.id, onlyFailing, cur ? Number(cur.t) : null, cur ? cur.id : null, CASES_PAGE + 1]);
    const more = r.rows.length > CASES_PAGE;
    const page = r.rows.slice(0, CASES_PAGE);
    // D28: the cases' traces live in traceProject when it exists and the viewer can read it
    const traceProjectId = run.trace_project ?? p.id;
    const traceProject = traceProjectId === p.id ? p : await canReadProject(pool, traceProjectId);
    const ids = page.map((x) => x.run_span_id).filter((x): x is string => x !== null);
    // D12 (p8): ONE grouped primary-key read for the page, never one query per case
    const stored = traceProject && ids.length > 0
      ? new Set((await pool.query<{ span_id: string }>(`SELECT span_id FROM spans WHERE project_id = $1 AND span_id = ANY($2::text[]) AND kind = 'run'`, [traceProject.id, ids])).rows.map((x) => x.span_id))
      : new Set<string>();
    const newly = new Set(run.verdict_detail.newlyFailing ?? []);
    const failTotal = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM eval_results WHERE project_id = $1 AND run_id = $2 AND NOT pass`, [p.id, run.id])).rows[0]!.n;
    const last = page.at(-1);
    return {
      total: onlyFailing ? failTotal : run.cases, failing: failTotal,
      detailRetentionDays: detailRetentionDays(p),
      /** the project holding the cases' runs; null when it does not exist or the viewer cannot read it (D28) */
      traceProject: traceProject ? traceProject.id : null,
      cases: page.map((x) => ({
        id: x.case_id, pass: x.pass, scores: x.scores, metric: x.metric, detail: x.detail,
        /** no detail row for a failing case whose run is older than the detail retention: "detail deleted after N days" */
        detailDeleted: !x.has_detail && !x.pass && Date.now() - run.received_at.getTime() > detailRetentionDays(p) * 86_400_000,
        traceId: x.trace_id, runId: x.run_span_id,
        runStored: x.run_span_id !== null && stored.has(x.run_span_id),
        /** owner-approved addition 3: passes in the baseline run, fails here (stored with the verdict) */
        newlyFailing: !x.pass && newly.has(x.case_id),
      })),
      next: more && last ? encodeCursor({ k: 'eval_cases', d: 'older', t: last.pass ? '1' : '0', id: last.case_id, f }) : null,
    };
  });

  app.get<PS>('/api/projects/:id/evals/:suite/cases', { config: { role: 'member' } }, async (req) => {
    const { id, suite } = req.params;
    checkSuite(suite);
    const q = parse(CaseQuery, req.query);
    if (codePoints(q.id) > 128) throw new HttpProblem(400, 'INVALID_REQUEST', 'id must be at most 128 code points');
    const p = await mustProject(id);
    await mustSuite(p.id, suite);
    const r = await pool.query<{ id: string; received_at: Date; agent_id: string | null; agent_version: string | null; git_sha: string | null; git_ref: string | null; verdict: Verdict; pass: boolean }>(
      `SELECT r.id, r.received_at, r.agent_id, r.agent_version, r.git_sha, r.git_ref, r.verdict, x.pass
         FROM eval_runs r JOIN eval_results x ON x.project_id = r.project_id AND x.run_id = r.id AND x.case_id = $3
        WHERE r.project_id = $1 AND r.suite = $2 ORDER BY r.received_at DESC, r.id DESC LIMIT $4`, [p.id, suite, q.id, CASE_HISTORY]);
    return {
      caseId: q.id,
      runs: r.rows.map((x) => ({ runId: x.id, receivedAt: x.received_at.toISOString(), agentId: x.agent_id, agentVersion: x.agent_version, gitSha: x.git_sha, gitRef: x.git_ref, verdict: x.verdict, pass: x.pass })),
    };
  });
}
