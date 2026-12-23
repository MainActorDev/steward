/** Eval gate and suite writes (phase-8 plan D5, D15, D25, D27; §13 items 12, 19; owner-approved additions 1, 5, 6).
 *  Admin routes under the global CSRF hook; every write takes the post's `evals:` + project advisory lock FIRST
 *  (D17), so a gate write and a `POST /v1/evals` serialise: a post's snapshot is the old gate or the new one, never a
 *  mix. Audited in the same transaction as the change; the audit detail carries gate rules only (no free text).
 *  - `PUT /api/projects/:id/evals/:suite/gate` `{ gate: Gate | null }`: an existing suite needs `If-Match: "<etag>"`
 *    (missing → `428 PRECONDITION_REQUIRED`, stale → `412 GATE_CHANGED` with the current gate, its ETag, who and
 *    when); creating a suite by its first gate needs `If-None-Match: *` (RFC 9110 §13.1.2; the suite exists by then →
 *    412). A save equal to the current gate changes nothing and writes no audit row. ETag = md5 of the canonical gate
 *    (`null` → md5('null'), the column default).
 *  - `POST …/evals/:suite/gate/test` `{ gate }` ("Test this gate", E2): read-only; the SAME `computeVerdict` as the
 *    post, for the suite's last run and the 30 runs before it (each judged with its own baseline: the newest passing
 *    run on the gate's ref and the alias's CURRENT version, received before that run).
 *  - `GET …/evals/:suite/delete-preview` → `{ runs, approxCases }` (D10: `sum(cases)`, never `count(*)` over case rows).
 *  - `DELETE …/evals/:suite` with `If-Match`: queues the suite's runs in `eval_purge_runs`, deletes the suite (its runs
 *    cascade), audits `eval_suite_deleted`; the case rows are purged by the jobs leader (D10). */

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { AGENT_ALIAS_RE, EVAL_SCORE_NAME_RE, EVAL_SUITE_RE } from '@mainactordev/steward/console/eval-contract';
import { actorOf } from '../accounts/routes.ts';
import { audit } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem, ProblemWith } from '../http/problem.ts';
import { getProject } from '../projects/projects.ts';
import { MAX_SUITES, resolveBaseline, storedGate } from './store.ts';
import { computeVerdict, DEFAULT_BASELINE_REF, gateEtag, type Gate, type RunFacts, type Verdict } from './verdict.ts';

export const GATE_TEST_PREVIOUS = 30;

const unit = z.number().finite().min(0).max(1);
const GateSchema = z.object({
  minPassRate: unit.optional(),
  minScores: z.record(z.string().regex(EVAL_SCORE_NAME_RE, 'a score name: lower-case letters, digits, . _ - (max 32)'), unit)
    .refine((m) => Object.keys(m).length >= 1 && Object.keys(m).length <= 8, 'between 1 and 8 scores').optional(),
  baseline: z.object({
    alias: z.string().regex(AGENT_ALIAS_RE, 'an alias name: lower-case letter first, then letters, digits or - (max 32)'),
    ref: z.string().min(6).max(200).regex(/^refs\/[^\s\u0000-\u001f\u007f]+$/, 'a git ref starting with refs/ (e.g. refs/heads/main)').optional(),
    maxPassRateDrop: unit.optional(),
    noNewFailures: z.boolean().optional(),
  }).strict().optional(),
  onMissingBaseline: z.enum(['pass', 'fail']).optional(),
}).strict().refine((g) => g.minPassRate !== undefined || g.minScores !== undefined || g.baseline !== undefined, 'a gate needs at least one rule: minPassRate, minScores or baseline');
const GATE_FIELDS = new Set(['minPassRate', 'minScores', 'baseline', 'alias', 'ref', 'maxPassRateDrop', 'noNewFailures', 'onMissingBaseline']);
const PutBody = z.object({ gate: z.unknown() }).strict();
const TestBody = z.object({ gate: z.unknown() }).strict();

/** D5: the request's gate → the normalised gate (defaults filled), or `400 GATE_INVALID` with the field's path */
export function parseGate(v: unknown): Gate {
  const r = GateSchema.safeParse(v);
  if (!r.success) {
    const i = r.error.issues[0]!;
    // the path names D5 fields only and stops at anything else (a score name or an unknown key is never echoed: it may
    // hold a pasted secret); an unknown field gets a fixed text instead of zod's, which lists the key names
    const parts: string[] = [];
    for (const p of i.path) { if (typeof p === 'string' && GATE_FIELDS.has(p)) parts.push(p); else break; }
    const path = parts.join('.');
    const msg = i.code === 'unrecognized_keys' ? `unknown field; a gate has ${parts.includes('baseline') ? 'alias, ref, maxPassRateDrop and noNewFailures' : 'minPassRate, minScores, baseline and onMissingBaseline'}`
      : i.code === 'invalid_key' || (parts.at(-1) === 'minScores' && i.path.length > parts.length) ? 'a score name: lower-case letters, digits, . _ - (max 32), with a value from 0 to 1' : i.message;
    throw new ProblemWith(400, 'GATE_INVALID', `gate${path ? `.${path}` : ''}: ${msg}`, { path: path ? `gate.${path}` : 'gate' });
  }
  const g = r.data;
  return {
    ...(g.minPassRate !== undefined ? { minPassRate: g.minPassRate } : {}),
    ...(g.minScores !== undefined ? { minScores: Object.fromEntries(Object.keys(g.minScores).sort().map((k) => [k, g.minScores![k]!])) } : {}),
    ...(g.baseline !== undefined ? { baseline: { alias: g.baseline.alias, ref: g.baseline.ref ?? DEFAULT_BASELINE_REF, maxPassRateDrop: g.baseline.maxPassRateDrop ?? 0, noNewFailures: g.baseline.noNewFailures ?? false } } : {}),
    onMissingBaseline: g.onMissingBaseline ?? 'pass',
  };
}

/** RFC 9110 strong comparison of an `If-Match` / `If-None-Match` list against a bare 32-hex ETag */
function listMatches(header: string, etag: string | null): boolean {
  for (const raw of header.split(',')) {
    const t = raw.trim();
    if (t === '*') return etag !== null;
    if (etag !== null && t === `"${etag}"`) return true;
  }
  return false;
}

interface SuiteHead { gate: unknown; gate_etag: string; gate_updated_at: Date | null; gate_updated_by_label: string | null }
const current = (s: SuiteHead | undefined) => ({
  gate: s?.gate ?? null, gateEtag: s?.gate_etag ?? null, gateUpdatedAt: s?.gate_updated_at ? s.gate_updated_at.toISOString() : null, gateUpdatedBy: s?.gate_updated_by_label ?? null,
});
const gateChanged = (s: SuiteHead | undefined, why: string): ProblemWith =>
  new ProblemWith(412, 'GATE_CHANGED', why, { current: current(s) });

const lockEvals = async (c: PoolClient, projectId: string): Promise<void> => {
  await c.query('SET LOCAL log_parameter_max_length_on_error = 0');
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('evals:' || $1::text, 0))`, [projectId]);
};

type PS = { Params: { id: string; suite: string } };

export function evalsWriteRoutes(app: FastifyInstance, ctx: RouteCtx): void {
  const { pool } = ctx;
  const mustProject = async (id: string): Promise<void> => { if (!(await getProject(pool, id))) throw new HttpProblem(404, 'NOT_FOUND', 'no such project'); };
  const checkSuite = (s: string): void => { if (!EVAL_SUITE_RE.test(s)) throw new HttpProblem(404, 'SUITE_NOT_FOUND', 'no such eval suite in this project'); };

  app.put<PS>('/api/projects/:id/evals/:suite/gate', { config: { role: 'admin' } }, async (req, reply: FastifyReply) => {
    const a = actorOf(req);
    const { id, suite } = req.params;
    checkSuite(suite);
    const body = PutBody.safeParse(req.body);
    if (!body.success) throw new ProblemWith(400, 'GATE_INVALID', 'the body must be { "gate": <gate> | null }', { path: '' });
    const gate = body.data.gate === null ? null : parseGate(body.data.gate);
    const etag = gateEtag(gate);
    const ifMatch = req.headers['if-match'];
    const ifNone = req.headers['if-none-match'];
    await mustProject(id);
    const out = await tx(pool, async (c) => {
      await lockEvals(c, id);
      const s = (await c.query<SuiteHead>('SELECT gate, gate_etag, gate_updated_at, gate_updated_by_label FROM eval_suites WHERE project_id = $1 AND suite = $2', [id, suite])).rows[0];
      if (!s) {
        if (ifNone === undefined || ifNone.trim() !== '*') {
          if (ifMatch !== undefined) throw gateChanged(undefined, 'the suite does not exist (it was deleted or never posted); create it with If-None-Match: *');
          throw new HttpProblem(428, 'PRECONDITION_REQUIRED', 'creating a suite by its first gate needs If-None-Match: *');
        }
        const n = (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM eval_suites WHERE project_id = $1', [id])).rows[0]!.n;
        if (n >= MAX_SUITES) throw new ProblemWith(409, 'EVAL_LIMIT', `this project already has ${MAX_SUITES} eval suites, the most it can hold; delete a suite first`, { cap: 'suites', limit: MAX_SUITES });
        let row: SuiteHead;
        try {
          row = (await c.query<SuiteHead>(`INSERT INTO eval_suites (project_id, suite, gate, gate_etag, gate_updated_at, gate_updated_by_label)
            VALUES ($1, $2, $3, $4, now(), $5) RETURNING gate, gate_etag, gate_updated_at, gate_updated_by_label`, [id, suite, gate === null ? null : JSON.stringify(gate), etag, a.label])).rows[0]!;
        } catch (err) {
          if ((err as { code?: string }).code === '23503') throw new HttpProblem(404, 'NOT_FOUND', 'no such project');
          throw err;
        }
        await audit(c, a, { action: 'eval_gate_changed', targetType: 'eval_suite', targetId: `${id}/${suite}`, detail: { projectId: id, suite, from: null, to: gate, created: true }, requestId: req.id });
        return { status: 201, row };
      }
      if (ifNone !== undefined && listMatches(ifNone, s.gate_etag)) throw gateChanged(s, 'the suite exists already; reload it and save with If-Match');
      if (ifMatch === undefined) throw new HttpProblem(428, 'PRECONDITION_REQUIRED', 'changing a gate needs If-Match with the gate ETag you loaded');
      if (!listMatches(ifMatch, s.gate_etag)) throw gateChanged(s, `the gate was changed${s.gate_updated_by_label ? ` by ${s.gate_updated_by_label}` : ''} after you loaded it; review it and save again`);
      if (s.gate_etag === etag) return { status: 200, row: s }; // unchanged: no write, no audit row
      const row = (await c.query<SuiteHead>(`UPDATE eval_suites SET gate = $3, gate_etag = $4, gate_updated_at = now(), gate_updated_by_label = $5
        WHERE project_id = $1 AND suite = $2 RETURNING gate, gate_etag, gate_updated_at, gate_updated_by_label`, [id, suite, gate === null ? null : JSON.stringify(gate), etag, a.label])).rows[0]!;
      await audit(c, a, { action: 'eval_gate_changed', targetType: 'eval_suite', targetId: `${id}/${suite}`, detail: { projectId: id, suite, from: s.gate ?? null, to: gate }, requestId: req.id });
      return { status: 200, row };
    });
    return reply.code(out.status).header('etag', `"${out.row.gate_etag}"`).send({ suite, ...current(out.row) });
  });

  app.post<PS>('/api/projects/:id/evals/:suite/gate/test', { config: { role: 'admin' } }, async (req) => {
    const { id, suite } = req.params;
    checkSuite(suite);
    const body = TestBody.safeParse(req.body);
    if (!body.success) throw new ProblemWith(400, 'GATE_INVALID', 'the body must be { "gate": <gate> }', { path: '' });
    const gate = parseGate(body.data.gate);
    await mustProject(id);
    const c = await pool.connect();
    try {
      // one snapshot for the whole read (REPEATABLE READ, read only): a post landing meanwhile is not half-seen
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      if ((await c.query('SELECT 1 FROM eval_suites WHERE project_id = $1 AND suite = $2', [id, suite])).rowCount === 0) throw new HttpProblem(404, 'SUITE_NOT_FOUND', 'no such eval suite in this project');
      const runs = (await c.query<{ id: string; received_at: Date; agent_id: string | null; cases: number; passed: number; score_means: Record<string, number>; verdict: Verdict }>(
        `SELECT id, received_at, agent_id, cases, passed, score_means, verdict FROM eval_runs WHERE project_id = $1 AND suite = $2
          ORDER BY received_at DESC, id DESC LIMIT $3`, [id, suite, GATE_TEST_PREVIOUS + 1])).rows;
      const judge = async (r: (typeof runs)[number]) => {
        const failing = (await c.query<{ case_id: string }>('SELECT case_id FROM eval_results WHERE project_id = $1 AND run_id = $2 AND NOT pass ORDER BY case_id', [id, r.id])).rows.map((x) => x.case_id);
        const facts: RunFacts = { cases: r.cases, passed: r.passed, scoreMeans: r.score_means, failing };
        const base = await resolveBaseline(c, id, suite, gate, r.agent_id, { at: r.received_at, id: r.id });
        return computeVerdict(gate, facts, base);
      };
      const last = runs[0];
      const lastV = last ? await judge(last) : null;
      let pass = 0;
      let fail = 0;
      for (const r of runs.slice(1)) { if ((await judge(r)).verdict === 'pass') pass++; else fail++; }
      await c.query('COMMIT');
      return {
        gate,
        lastRun: last && lastV ? { runId: last.id, receivedAt: last.received_at.toISOString(), storedVerdict: last.verdict, verdict: lastV.verdict, reasons: lastV.reasons, baseline: lastV.baseline } : null,
        previous: { runs: Math.max(0, runs.length - 1), wouldPass: pass, wouldFail: fail },
      };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  });

  app.get<PS>('/api/projects/:id/evals/:suite/delete-preview', { config: { role: 'admin' } }, async (req) => {
    const { id, suite } = req.params;
    checkSuite(suite);
    await mustProject(id);
    const s = (await pool.query<{ gate_etag: string }>('SELECT gate_etag FROM eval_suites WHERE project_id = $1 AND suite = $2', [id, suite])).rows[0];
    if (!s) throw new HttpProblem(404, 'SUITE_NOT_FOUND', 'no such eval suite in this project');
    const r = (await pool.query<{ runs: number; cases: string }>('SELECT count(*)::int AS runs, coalesce(sum(cases), 0)::bigint AS cases FROM eval_runs WHERE project_id = $1 AND suite = $2', [id, suite])).rows[0]!;
    return { suite, runs: r.runs, approxCases: Number(r.cases), gateEtag: s.gate_etag };
  });

  app.delete<PS>('/api/projects/:id/evals/:suite', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const { id, suite } = req.params;
    checkSuite(suite);
    const ifMatch = req.headers['if-match'];
    await mustProject(id);
    return tx(pool, async (c) => {
      await lockEvals(c, id);
      const s = (await c.query<SuiteHead>('SELECT gate, gate_etag, gate_updated_at, gate_updated_by_label FROM eval_suites WHERE project_id = $1 AND suite = $2', [id, suite])).rows[0];
      if (!s) throw new HttpProblem(404, 'SUITE_NOT_FOUND', 'no such eval suite in this project');
      if (ifMatch === undefined) throw new HttpProblem(428, 'PRECONDITION_REQUIRED', 'deleting a suite needs If-Match with the gate ETag you loaded');
      if (!listMatches(ifMatch, s.gate_etag)) throw gateChanged(s, `the gate was changed${s.gate_updated_by_label ? ` by ${s.gate_updated_by_label}` : ''} after you loaded it; review it before deleting`);
      const q = (await c.query<{ runs: number; cases: string }>(
        `WITH queued AS (INSERT INTO eval_purge_runs (project_id, run_id, cases) SELECT project_id, id, cases FROM eval_runs WHERE project_id = $1 AND suite = $2
           ON CONFLICT DO NOTHING RETURNING cases)
         SELECT count(*)::int AS runs, coalesce(sum(cases), 0)::bigint AS cases FROM queued`, [id, suite])).rows[0]!;
      await c.query('DELETE FROM eval_suites WHERE project_id = $1 AND suite = $2', [id, suite]); // runs cascade; case rows are loose
      const approxCases = Number(q.cases);
      await audit(c, a, { action: 'eval_suite_deleted', targetType: 'eval_suite', targetId: `${id}/${suite}`, detail: { projectId: id, suite, runs: q.runs, approxCases, gate: s.gate ?? null }, requestId: req.id });
      return { deleted: suite, runs: q.runs, approxCases };
    });
  });
}
