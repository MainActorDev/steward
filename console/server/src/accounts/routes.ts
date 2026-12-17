/** `/api/auth/*`, `/api/users*`, `/api/sessions/revoke-all`, `/api/audit` (plan §5.9 route table). Auth bodies are
 *  capped before any hash or insert (E41) and the auth routes take at most 16 KiB. */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { tx, withClient } from '../db/pool.ts';
import { clientIp } from '../http/client-ip.ts';
import type { RouteCtx } from '../http/context.ts';
import { HttpProblem } from '../http/problem.ts';
import { parse } from '../http/validate.ts';
import { audit, listAudit, type Actor } from './audit.ts';
import { acceptInvite, issueInvite } from './invites.ts';
import { recordLoginEvent } from './login-events.ts';
import { dummyHash, hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from './passwords.ts';
import { useReset } from './resets.ts';
import {
  CLEAR_COOKIE_OPTIONS, createSession, deleteAllSessions, deleteSession, deleteSessionByToken, deleteUserSessions,
  SESSION_COOKIE, SESSION_COOKIE_OPTIONS,
} from './sessions.ts';
import { claim } from './setup.ts';
import { TOKEN_MAX } from './tokens.ts';
import { findUserByEmail, getUser, insertUser, listUsers, lockAdmins, otherEnabledAdmins, publicUser, setPassword } from './users.ts';

export const AUTH_BODY_LIMIT = 16 * 1024;

// E41 caps: checked before any hash or insert
const email = z.string().min(3).max(320);
const newEmail = email.regex(/^[^\s@]+@[^\s@]+$/, 'must be an email address');
const newPassword = z.string().min(PASSWORD_MIN).max(PASSWORD_MAX);
const anyPassword = z.string().min(1).max(PASSWORD_MAX);
const name = z.string().trim().min(1).max(200);
const token = z.string().min(1).max(TOKEN_MAX);
export const EMPTY_BODY = z.object({}).strict();

const LoginBody = z.object({ email, password: anyPassword }).strict();
const SetupBody = z.object({ token, email: newEmail, name, password: newPassword }).strict();
const TokenPasswordBody = z.object({ token, password: newPassword }).strict();
const PasswordBody = z.object({ currentPassword: anyPassword, newPassword }).strict();
const CreateUserBody = z.object({ email: newEmail, name, role: z.enum(['admin', 'member']).default('member') }).strict();
const PatchUserBody = z.object({ name: name.optional(), role: z.enum(['admin', 'member']).optional(), disabled: z.boolean().optional() }).strict()
  .refine((b) => b.name !== undefined || b.role !== undefined || b.disabled !== undefined, 'name, role or disabled is required');
const AuditQuery = z.object({ before: z.string().regex(/^\d{1,18}$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }).strict();

/** the actor on a route whose role is not `public` (set by the auth hook) */
export function actorOf(req: FastifyRequest): Actor {
  if (!req.actor) throw new HttpProblem(401, 'UNAUTHENTICATED', 'sign in first');
  return req.actor;
}

const LOGINS_OFF = (): HttpProblem => new HttpProblem(400, 'INVALID_REQUEST', 'logins are off (STEWARD_CONSOLE_LOGINS=off)');

export function accountRoutes(app: FastifyInstance, ctx: RouteCtx): void {
  const { pool } = ctx;
  const loginsOn = (): void => { if (!ctx.config.logins) throw LOGINS_OFF(); };
  const userActor = (req: FastifyRequest): Actor & { userId: string } => {
    const a = actorOf(req);
    if (a.kind !== 'user' || a.userId === null) throw LOGINS_OFF();
    return a as Actor & { userId: string };
  };
  const auth = { bodyLimit: AUTH_BODY_LIMIT } as const;

  app.post('/api/auth/login', { config: { role: 'public' }, ...auth }, async (req, reply) => {
    loginsOn();
    const b = parse(LoginBody, req.body);
    const ip = clientIp(req);
    const now = ctx.now();
    const wait = ctx.throttle.retryAfter(ip, b.email, now.getTime());
    if (wait !== null) throw new HttpProblem(429, 'RATE_LIMITED', 'too many failed sign-ins; retry later', { 'retry-after': String(wait) });
    const u = await findUserByEmail(pool, b.email);
    const ok = await verifyPassword(b.password, u?.passwordHash ?? (await dummyHash()));
    if (!u || !ok || u.disabled || u.passwordHash === null) {
      ctx.throttle.fail(ip, b.email, now.getTime());
      await recordLoginEvent(pool, { outcome: 'login_failed', userId: u?.id ?? null, emailTyped: b.email, ip, requestId: req.id });
      throw new HttpProblem(401, 'UNAUTHENTICATED', 'wrong email or password');
    }
    const old = req.cookies[SESSION_COOKIE];
    const session = await tx(pool, async (c) => {
      if (old) await deleteSessionByToken(c, old);
      const t = await createSession(c, u.id, now);
      await recordLoginEvent(c, { outcome: 'login', userId: u.id, emailTyped: b.email, ip, requestId: req.id });
      return t;
    });
    reply.setCookie(SESSION_COOKIE, session, SESSION_COOKIE_OPTIONS);
    return { user: publicUser(u) };
  });

  app.post('/api/auth/setup', { config: { role: 'public' }, ...auth }, async (req, reply) => {
    loginsOn();
    const b = parse(SetupBody, req.body);
    const user = await claim(pool, b, ctx.now(), req.id);
    return reply.code(201).send({ user });
  });

  app.post('/api/auth/accept-invite', { config: { role: 'public' }, ...auth }, async (req, reply) => {
    loginsOn();
    const b = parse(TokenPasswordBody, req.body);
    await acceptInvite(pool, b.token, b.password, ctx.now(), req.id);
    return reply.code(204).send();
  });

  app.post('/api/auth/reset', { config: { role: 'public' }, ...auth }, async (req, reply) => {
    loginsOn();
    const b = parse(TokenPasswordBody, req.body);
    await useReset(pool, b.token, b.password, ctx.now(), req.id);
    return reply.code(204).send();
  });

  app.post('/api/auth/logout', { config: { role: 'session' }, ...auth }, async (req, reply) => {
    const a = userActor(req);
    parse(EMPTY_BODY, req.body);
    if (req.sessionId) await deleteSession(pool, req.sessionId);
    await recordLoginEvent(pool, { outcome: 'logout', userId: a.userId, emailTyped: null, ip: clientIp(req), requestId: req.id });
    reply.setCookie(SESSION_COOKIE, '', CLEAR_COOKIE_OPTIONS);
    return reply.code(204).send();
  });

  app.get('/api/auth/me', { config: { role: 'session' } }, async (req) => {
    const a = actorOf(req);
    const u = a.userId ? await getUser(pool, a.userId) : null;
    return { logins: ctx.config.logins, actor: { kind: a.kind, label: a.label, role: a.role }, user: u ? publicUser(u) : null };
  });

  app.post('/api/auth/password', { config: { role: 'session' }, ...auth }, async (req, reply) => {
    const a = userActor(req);
    const b = parse(PasswordBody, req.body);
    const u = await getUser(pool, a.userId);
    if (!u?.passwordHash || !(await verifyPassword(b.currentPassword, u.passwordHash))) throw new HttpProblem(400, 'INVALID_REQUEST', 'the current password is wrong');
    const hash = await hashPassword(b.newPassword);
    await tx(pool, async (c) => {
      await setPassword(c, u.id, hash, ctx.now());
      const signedOut = await deleteUserSessions(c, u.id, req.sessionId);
      await audit(c, a, { action: 'password_changed', targetType: 'user', targetId: u.id, detail: { otherSessionsDeleted: signedOut }, requestId: req.id });
    });
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------------------------------------------------- users

  app.get('/api/users', { config: { role: 'member' } }, async () => ({ users: await listUsers(pool) }));

  app.post('/api/users', { config: { role: 'admin' } }, async (req, reply) => {
    const a = actorOf(req);
    const b = parse(CreateUserBody, req.body);
    const out = await tx(pool, async (c) => {
      const now = ctx.now();
      const u = await insertUser(c, b, now);
      await audit(c, a, { action: 'user_created', targetType: 'user', targetId: u.id, detail: { email: u.email, name: u.name, role: u.role }, requestId: req.id });
      const invite = await issueInvite(c, a, u.id, ctx.config.publicUrl, now, req.id);
      return { user: publicUser(u), invite };
    });
    return reply.code(201).send(out);
  });

  app.post<{ Params: { id: string } }>('/api/users/:id/invite', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    parse(EMPTY_BODY, req.body);
    return tx(pool, async (c) => {
      const u = await getUser(c, req.params.id, true);
      if (!u) throw new HttpProblem(404, 'NOT_FOUND', 'no such user');
      if (u.active) throw new HttpProblem(409, 'ALREADY_ACTIVE', 'the user has set a password; use steward-console admin reset <email>');
      return { invite: await issueInvite(c, a, u.id, ctx.config.publicUrl, ctx.now(), req.id) };
    });
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', { config: { role: 'admin' } }, async (req) => {
    const a = actorOf(req);
    const b = parse(PatchUserBody, req.body);
    return tx(pool, async (c) => {
      await lockAdmins(c);
      const u = await getUser(c, req.params.id, true);
      if (!u) throw new HttpProblem(404, 'NOT_FOUND', 'no such user');
      const role = b.role ?? u.role;
      const disabled = b.disabled ?? u.disabled;
      const nm = b.name ?? u.name;
      const stillEnabledAdmin = role === 'admin' && !disabled;
      if (u.role === 'admin' && !u.disabled && !stillEnabledAdmin && (await otherEnabledAdmins(c, u.id)) === 0) {
        throw new HttpProblem(409, 'LAST_ADMIN', 'the last enabled admin cannot be demoted or disabled');
      }
      const now = ctx.now();
      await c.query(
        'UPDATE users SET name = $2, role = $3, disabled_at = CASE WHEN $4::boolean THEN COALESCE(disabled_at, $5) ELSE NULL END, updated_at = $5 WHERE id = $1',
        [u.id, nm, role, disabled, now],
      );
      const target = { targetType: 'user' as const, targetId: u.id, requestId: req.id };
      if (role !== u.role) await audit(c, a, { action: 'role_changed', detail: { from: u.role, to: role }, ...target });
      if (nm !== u.name) await audit(c, a, { action: 'user_renamed', detail: { from: u.name, to: nm }, ...target });
      if (disabled && !u.disabled) {
        const signedOut = await deleteUserSessions(c, u.id);
        await audit(c, a, { action: 'user_disabled', detail: { sessionsDeleted: signedOut }, ...target });
      }
      if (!disabled && u.disabled) await audit(c, a, { action: 'user_enabled', ...target });
      return { user: publicUser((await getUser(c, u.id))!) };
    });
  });

  app.post('/api/sessions/revoke-all', { config: { role: 'admin' } }, async (req, reply) => {
    const a = actorOf(req);
    parse(EMPTY_BODY, req.body);
    const deleted = await tx(pool, async (c) => {
      const n = await deleteAllSessions(c);
      await audit(c, a, { action: 'sessions_revoked_all', targetType: 'sessions', detail: { deleted: n }, requestId: req.id });
      return n;
    });
    reply.setCookie(SESSION_COOKIE, '', CLEAR_COOKIE_OPTIONS);
    return { deleted };
  });

  app.get('/api/audit', { config: { role: 'member' } }, async (req) => {
    const q = parse(AuditQuery, req.query);
    const entries = await withClient(pool, (c) => listAudit(c, q.before === undefined ? { limit: q.limit } : { before: q.before, limit: q.limit }));
    return { entries, next: entries.length === q.limit ? entries.at(-1)!.id : null };
  });
}
