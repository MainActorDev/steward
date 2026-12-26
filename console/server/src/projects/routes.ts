/** `/api/projects*` (plan §5.9 route table): members read, admins change; every change is audited. */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PROJECT_ID_RE } from '@mainactordev/steward/telemetry/hooks';
import { actorOf, EMPTY_BODY } from '../accounts/routes.ts';
import { audit } from '../accounts/audit.ts';
import { tx } from '../db/pool.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { insertKey, KEY_SCOPES, listKeys, listKeysWithHealth, lockKey, revokeKey, updateKeyLimits } from './keys.ts';
import { LIMIT_FIELDS, mergeKeyLimits, onlyServeKeys, parseKeyLimits, withKeyState } from './key-limits.ts';
import { projectOtlp } from '../otlp/stats.ts';
import { DEFAULT_OTLP } from '../config.ts';
import { approxEvalCases, BACKGROUND_DELETE_ROWS, deleteProject, getProject, queueProjectDelete, insertProject, listProjectsWithStats, projectRowCounts, updateProject, type Project, type ProjectChange } from './projects.ts';

const name = z.string().trim().min(1).max(200);
const days = z.number().int().min(1).max(36_500);
const CreateBody = z.object({ id: z.string().regex(PROJECT_ID_RE, 'must be lower-case letters, digits, _ or - (max 64)'), name, retentionSpansDays: days.optional(), retentionUsageDays: days.nullable().optional(), retentionContentDays: days.optional() }).strict();
const PatchBody = z.object({ name: name.optional(), retentionSpansDays: days.optional(), retentionUsageDays: days.nullable().optional(), retentionContentDays: days.optional(), contentEnabled: z.boolean().optional() }).strict()
  .refine((b) => Object.keys(b).length > 0, 'name, retentionSpansDays, retentionUsageDays, retentionContentDays or contentEnabled is required');
const DeleteBody = z.object({ confirm: z.string().max(64) }).strict();
// phase-8 D14: `scope` is optional and defaults to `ingest` (the released body stays valid)
const KeyBody = z.object({ label: name, scope: z.enum(KEY_SCOPES).optional() }).strict();

type P = { Params: { id: string } };
type PK = { Params: { id: string; keyId: string } };

const NO_PROJECT = (): HttpProblem => new HttpProblem(404, 'NOT_FOUND', 'no such project');

export function projectRoutes(app: FastifyInstance, ctx: RouteCtx): void {
  const { pool } = ctx;
  const must = async (id: string): Promise<Project> => (await getProject(pool, id)) ?? (() => { throw NO_PROJECT(); })();

  // stage 3.1 adds `lastEventAt` and `activeKeys` (additive)
  app.get('/api/projects', { config: { role: 'member' } }, async () => ({ projects: await listProjectsWithStats(pool) }));

  app.get<P>('/api/projects/:id', { config: { role: 'member' } }, async (req) => ({ project: await must(req.params.id) }));

  // stage 9.2 + 9.4 (phase-9 §6.5, S1; owner ruling 9.4): the OpenTelemetry numbers have their own read, so S1 loads and
  // fails on its own (the 9.2 build carried them as `otlp` on the project answer; never released)
  app.get<P>('/api/projects/:id/otlp', { config: { role: 'member' } }, async (req) => {
    const project = await must(req.params.id);
    return projectOtlp(pool, project.id, { config: ctx.config.otlp ?? DEFAULT_OTLP, publicUrl: ctx.config.publicUrl, now: ctx.now() });
  });

  app.get<P>('/api/projects/:id/keys', { config: { role: 'member' } }, async (req) => {
    await must(req.params.id);
    // stage 3.1 adds `health` per key (additive, P23)
    // S4 (steward serve §12d): limits, budgetState and refusedUntil per key (one spend read for the serve keys)
    return { keys: await withKeyState(pool, req.params.id, await listKeysWithHealth(pool, req.params.id, ctx.now())) };
  });

  // what DELETE would remove, shown before confirming (phase-3 plan §9.5); a member read, nothing changes
  app.get<P>('/api/projects/:id/delete-preview', { config: { role: 'member' } }, async (req) => {
    const p = await must(req.params.id);
    const keys = (await listKeys(pool, p.id)).map((k) => ({ id: k.id, label: k.label }));
    // phase-8 D10: eval case rows as `sum(cases)` over the project's runs ("about N case rows")
    return { rows: await projectRowCounts(pool, p.id), keys, approxEvalCases: await approxEvalCases(pool, p.id) };
  });

  app.post('/api/projects', { config: { role: 'admin' } }, async (req, reply) => {
    const a = actorOf(req);
    const b = parse(CreateBody, req.body);
    const project = await tx(pool, async (c) => {
      const p = await insertProject(c, b, ctx.now());
      await audit(c, a, { action: 'project_created', targetType: 'project', targetId: p.id, detail: { name: p.name, retentionSpansDays: p.retentionSpansDays, retentionUsageDays: p.retentionUsageDays, retentionContentDays: p.retentionContentDays }, requestId: req.id });
      return p;
    });
    return reply.code(201).send({ project });
  });

  app.patch<P>('/api/projects/:id', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const b = parse(PatchBody, req.body);
    return tx(pool, async (c) => {
      const old = await getProject(c, req.params.id, true);
      if (!old) throw NO_PROJECT();
      const next: ProjectChange = {
        name: b.name ?? old.name, retentionSpansDays: b.retentionSpansDays ?? old.retentionSpansDays,
        retentionUsageDays: b.retentionUsageDays === undefined ? old.retentionUsageDays : b.retentionUsageDays,
        retentionContentDays: b.retentionContentDays ?? old.retentionContentDays, contentEnabled: b.contentEnabled ?? old.contentEnabled,
      };
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of ['name', 'retentionSpansDays', 'retentionUsageDays', 'retentionContentDays', 'contentEnabled'] as const) if (next[k] !== old[k]) changes[k] = { from: old[k], to: next[k] };
      if (Object.keys(changes).length === 0) return { project: old };
      const project = await updateProject(c, old.id, next, ctx.now());
      await audit(c, a, { action: 'project_updated', targetType: 'project', targetId: old.id, detail: { changes }, requestId: req.id });
      return { project };
    });
  });

  app.delete<P>('/api/projects/:id', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const b = parse(DeleteBody, req.body);
    if (b.confirm !== req.params.id) throw new HttpProblem(400, 'INVALID_REQUEST', 'confirm must equal the project id');
    return tx(pool, async (c) => {
      const p = await getProject(c, req.params.id, true);
      if (!p) throw NO_PROJECT();
      const keys = (await listKeys(c, p.id)).map((k) => ({ id: k.id, label: k.label }));
      const rows = await projectRowCounts(c, p.id);
      // phase-9 D19: a large project is deleted in the background (the cascade would pass the 10 s request limit)
      const purgeRows = (rows['spans'] ?? 0) + (rows['usage'] ?? 0) + (rows['content'] ?? 0);
      if (purgeRows > BACKGROUND_DELETE_ROWS) {
        await queueProjectDelete(c, p.id, purgeRows);
        await audit(c, a, { action: 'project_delete_queued', targetType: 'project', targetId: p.id, detail: { name: p.name, keys, rows }, requestId: req.id });
        return { deleted: p.id, rows, queued: true };
      }
      await deleteProject(c, p.id);
      await audit(c, a, { action: 'project_deleted', targetType: 'project', targetId: p.id, detail: { name: p.name, keys, rows }, requestId: req.id });
      return { deleted: p.id, rows };
    });
  });

  app.post<P>('/api/projects/:id/keys', { config: { role: 'admin' } }, async (req, reply) => {
    const a = actorOf(req);
    const b = parse(KeyBody, req.body);
    const out = await tx(pool, async (c) => {
      const p = await getProject(c, req.params.id, true);
      if (!p) throw NO_PROJECT();
      const created = await insertKey(c, p.id, b.label, { userId: a.userId, label: a.label }, ctx.now(), b.scope ?? 'ingest');
      await audit(c, a, { action: 'key_created', targetType: 'key', targetId: created.key.id, detail: { projectId: p.id, label: created.key.label, scope: created.key.scope }, requestId: req.id });
      return { ...created, key: (await withKeyState(c, p.id, [created.key]))[0]! };
    });
    // the secret is shown here once and never again (only its SHA-256 is stored)
    return reply.code(201).send(out);
  });

  app.post<PK>('/api/projects/:id/keys/:keyId/revoke', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    parse(EMPTY_BODY, req.body);
    return tx(pool, async (c) => {
      const r = await revokeKey(c, req.params.id, req.params.keyId, ctx.now());
      if (!r) throw new HttpProblem(404, 'NOT_FOUND', 'no such key in this project');
      if (r.changed) await audit(c, a, { action: 'key_revoked', targetType: 'key', targetId: r.key.id, detail: { projectId: r.key.projectId, label: r.key.label }, requestId: req.id });
      return { key: (await withKeyState(c, r.key.projectId, [r.key]))[0]! };
    });
  });

  // S4 (steward serve §12d; screen contract §22.4): a serve key's limits. The body is checked before any SQL (400
  // VALIDATION naming the fields); the key row is locked, so a revoke racing the save gives 409 KEY_REVOKED or a saved
  // key that is then revoked, never a half state. One key_limits_updated audit row with the changed fields from → to.
  app.patch<PK>('/api/projects/:id/keys/:keyId', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const patch = parseKeyLimits(req.body);
    return tx(pool, async (c) => {
      const locked = await lockKey(c, req.params.id, req.params.keyId);
      if (!locked) throw new HttpProblem(404, 'NOT_FOUND', 'no such key in this project');
      if (locked.key.scope !== 'serve') throw onlyServeKeys();
      if (locked.key.revokedAt !== null) throw new HttpProblem(409, 'KEY_REVOKED', 'this key was revoked; a revoked key\'s limits can\'t be changed');
      const next = mergeKeyLimits(locked.limits, patch);
      const num = (v: string | number | null): number | null => (v === null ? null : Number(v));
      const changes: Record<string, { from: number | null; to: number | null }> = {};
      for (const k of LIMIT_FIELDS) if (num(next[k]) !== num(locked.limits[k])) changes[k] = { from: num(locked.limits[k]), to: num(next[k]) };
      let key = locked.key;
      if (Object.keys(changes).length > 0) {
        key = await updateKeyLimits(c, locked.key.projectId, locked.key.id, next);
        await audit(c, a, { action: 'key_limits_updated', targetType: 'key', targetId: key.id, detail: { projectId: key.projectId, label: key.label, changes }, requestId: req.id });
      }
      return { key: (await withKeyState(c, key.projectId, [key]))[0]! };
    });
  });
}
