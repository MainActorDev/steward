/** The content routes (phase-4 plan §9, K13, K16–K18, owner Q1 = yes): members read a span's content and the delete
 *  previews (C4; reads are not audited, D10 / Q2); admins save the redaction rules and delete content. Every change is
 *  audited and takes the project row `FOR UPDATE` first (K11). Deletes need `{ confirm: <the id> }`, as project deletes
 *  do. The dialogs (4.3) say that backups keep deleted content up to `STEWARD_CONSOLE_BACKUP_KEEP` days (D19). */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { actorOf } from '../accounts/routes.ts';
import { audit } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { getProject } from '../projects/projects.ts';
import { deleteRunContent, deleteSessionContent, previewProject, previewRun, previewSession, purgeProjectContent } from './delete.ts';
import { readSpanContent } from './read.ts';
import { parseRules, type RuleChecker } from './rules.ts';

const hex16 = z.string().regex(/^[0-9a-f]{16}$/, 'must be 16 lower-case hex digits');
const SpanParams = z.object({ id: z.string(), spanId: hex16 }).strict();
const RunParams = z.object({ id: z.string(), runId: hex16 }).strict();
const SessionParams = z.object({ id: z.string(), sessionId: z.string().min(1).max(256) }).strict();
const ContentQuery = z.object({ cursor: z.string().min(1).max(1024).optional() }).strict();
const NoQuery = z.object({}).strict();
const Confirm = z.object({ confirm: z.string().max(256) }).strict();
/** "Test a rule" (4.3): the rules to try (the form's rule) and a sample of at most 4,096 characters */
const RuleTest = z.object({ rules: z.array(z.unknown()), sample: z.string().min(1).max(4096) }).strict();

const NO_PROJECT = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such project');

export function contentRoutes(app: FastifyInstance, ctx: RouteCtx & { ruleChecker: RuleChecker }): void {
  const { pool } = ctx;
  // 4.3 (D19): the delete dialogs say how long backups keep deleted content, from STEWARD_CONSOLE_BACKUP_KEEP
  const keep = ctx.config.backupKeep;
  const must = async (id: string): Promise<void> => { if (!(await getProject(pool, id))) throw NO_PROJECT(); };
  const confirm = (body: unknown, want: string, what: string): void => {
    if (parse(Confirm, body).confirm !== want) throw new HttpProblem(400, 'INVALID_REQUEST', `confirm must equal the ${what}`);
  };

  app.get('/api/projects/:id/spans/:spanId/content', { config: { role: 'member' } }, async (req) => {
    const p = parse(SpanParams, req.params);
    const q = parse(ContentQuery, req.query);
    return readSpanContent(pool, p.id, p.spanId, q.cursor, ctx.now());
  });

  app.get('/api/projects/:id/runs/:runId/content/delete-preview', { config: { role: 'member' } }, async (req) => {
    const p = parse(RunParams, req.params);
    parse(NoQuery, req.query);
    await must(p.id);
    const r = await previewRun(pool, p.id, p.runId);
    if (!r) throw new HttpProblem(404, 'NOT_FOUND', 'no such run in this project');
    return { ...r, backupKeepDays: keep };
  });

  app.get('/api/projects/:id/sessions/:sessionId/content/delete-preview', { config: { role: 'member' } }, async (req) => {
    const p = parse(SessionParams, req.params);
    parse(NoQuery, req.query);
    await must(p.id);
    return { ...(await previewSession(pool, p.id, p.sessionId)), backupKeepDays: keep };
  });

  app.get('/api/projects/:id/content/delete-preview', { config: { role: 'member' } }, async (req) => {
    const id = (req.params as { id: string }).id;
    parse(NoQuery, req.query);
    await must(id);
    return { ...(await previewProject(pool, id)), backupKeepDays: keep };
  });

  app.delete('/api/projects/:id/runs/:runId/content', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const p = parse(RunParams, req.params);
    confirm(req.body, p.runId, 'run id');
    return tx(pool, async (c) => {
      if (!(await getProject(c, p.id, true))) throw NO_PROJECT();
      const d = await deleteRunContent(c, p.id, p.runId, ctx.now(), a.label);
      if (!d) throw new HttpProblem(404, 'NOT_FOUND', 'no such run in this project');
      await audit(c, a, { action: 'content_deleted', targetType: 'run', targetId: p.runId, detail: { projectId: p.id, runIds: d.runIds, items: d.items, bytes: d.bytes }, requestId: req.id });
      return { items: d.items, bytes: d.bytes, runs: d.runs };
    });
  });

  app.delete('/api/projects/:id/sessions/:sessionId/content', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const p = parse(SessionParams, req.params);
    confirm(req.body, p.sessionId, 'session id');
    return tx(pool, async (c) => {
      if (!(await getProject(c, p.id, true))) throw NO_PROJECT();
      const d = await deleteSessionContent(c, p.id, p.sessionId, ctx.now(), a.label);
      await audit(c, a, { action: 'content_deleted', targetType: 'session', targetId: p.sessionId, detail: { projectId: p.id, runIds: d.runIds, items: d.items, bytes: d.bytes }, requestId: req.id });
      return { items: d.items, bytes: d.bytes, runs: d.runs };
    });
  });

  // owner Q1 = yes: "Delete all content" of a project (type the project id)
  app.delete('/api/projects/:id/content', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const id = (req.params as { id: string }).id;
    confirm(req.body, id, 'project id');
    return tx(pool, async (c) => {
      if (!(await getProject(c, id, true))) throw NO_PROJECT();
      const d = await purgeProjectContent(c, id, ctx.now(), a.label);
      await audit(c, a, { action: 'content_purged', targetType: 'project', targetId: id, detail: { projectId: id, items: d.items, bytes: d.bytes, runs: d.runs }, requestId: req.id });
      return d;
    });
  });

  // 4.3, the pick draws "Test a rule": the sample through the built-ins and the given rules on the rule-check worker;
  // stores nothing and audits nothing (no change); the same K13 codes as a save
  app.post('/api/projects/:id/redaction-rules/test', { config: { role: 'admin' } }, async (req) => {
    const id = (req.params as { id: string }).id;
    const b = parse(RuleTest, req.body);
    const rules = parseRules({ rules: b.rules });
    await must(id);
    const r = await ctx.ruleChecker.test(rules, b.sample);
    if ('code' in r) throw new HttpProblem(400, r.code, r.message);
    return r;
  });

  // K13: the full list; checked on the rule-check worker before anything is written
  app.put('/api/projects/:id/redaction-rules', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const id = (req.params as { id: string }).id;
    const rules = parseRules(req.body);
    await must(id);
    const bad = await ctx.ruleChecker.check(rules);
    if (bad) throw new HttpProblem(400, bad.code, bad.message);
    return tx(pool, async (c) => {
      const old = await getProject(c, id, true);
      if (!old) throw NO_PROJECT();
      const now = ctx.now();
      await c.query(`UPDATE projects SET redaction_rules = $2::jsonb, redaction_failed_at = NULL, redaction_failed_rule = NULL, redaction_rules_saved_at = $3, updated_at = $3 WHERE id = $1`,
        [id, JSON.stringify(rules), now]);
      await audit(c, a, { action: 'redaction_rules_changed', targetType: 'project', targetId: id, detail: { projectId: id, old: old.redactionRules, new: rules }, requestId: req.id });
      return { project: (await getProject(c, id))! };
    });
  });
}
