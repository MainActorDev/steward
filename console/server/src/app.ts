/** The HTTP app: Fastify with problem-JSON errors, a 1 MiB body limit, logs without auth headers or cookies, health
 *  routes, and a startup guard that refuses any `/api` route without a declared role (roles arrive in stage 1.3). */

import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Config } from './config.ts';
import { HttpProblem, PROBLEM_CONTENT_TYPE } from './http/problem.ts';
import { toDbProblem } from './db/pool.ts';
import { listMigrations, MIGRATIONS_DIR } from './db/migrate.ts';
import { readiness } from './health.ts';

/** who may call a route: no one logged in, any session, a member (or admin), an admin (plan §5.9) */
export const ROLES = ['public', 'session', 'member', 'admin'] as const;
export type RouteRole = (typeof ROLES)[number];

declare module 'fastify' {
  interface FastifyContextConfig { role?: RouteRole }
}

export interface AppDeps {
  config: Config;
  pool: Pool;
  now?: () => Date;
  /** default: console/server/migrations */
  migrationsDir?: string;
  /** test seam: where log lines go (default stdout) */
  logStream?: { write(line: string): void };
}

export const BODY_LIMIT = 1024 * 1024;

/** header paths removed from any log line (defence in depth: the default serializers do not log headers) */
export const REDACT_PATHS = [
  'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]',
  'headers.authorization', 'headers.cookie', 'headers["set-cookie"]',
  'request.headers.authorization', 'request.headers.cookie', 'reply.headers["set-cookie"]',
];

export function isApiRoute(url: string): boolean { return url === '/api' || url.startsWith('/api/'); }

function toProblem(err: unknown): HttpProblem {
  if (err instanceof HttpProblem) return err;
  const db = toDbProblem(err);
  if (db) return db;
  const status = (err as FastifyError).statusCode;
  const code = (err as FastifyError).code;
  if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') return new HttpProblem(413, 'BODY_TOO_LARGE', `the body is larger than ${BODY_LIMIT} bytes`);
  if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return new HttpProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'unsupported content type');
  if (typeof status === 'number' && status >= 400 && status < 500) return new HttpProblem(status, status === 404 ? 'NOT_FOUND' : 'INVALID_REQUEST', (err as Error).message);
  return new HttpProblem(500, 'INTERNAL', 'internal error');
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, pool } = deps;
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
      ...(deps.logStream ? { stream: deps.logStream } : {}),
    },
    bodyLimit: BODY_LIMIT,
  });

  app.addHook('onRoute', (route) => {
    if (!isApiRoute(route.url)) return;
    const role = route.config?.role;
    if (role === undefined || !(ROLES as readonly string[]).includes(role)) {
      throw new Error(`route ${String(route.method)} ${route.url} has no role: every /api route declares config.role (${ROLES.join(' | ')})`);
    }
  });

  app.setErrorHandler((err, req, reply) => {
    const p = toProblem(err);
    if (p.status >= 500 && p.code === 'INTERNAL') req.log.error({ err }, 'request failed');
    else if (p.status >= 500) req.log.warn({ code: p.code }, p.message);
    return reply.code(p.status).headers(p.headers).type(PROBLEM_CONTENT_TYPE).send(p.body);
  });

  app.setNotFoundHandler((req, reply) => {
    const p = new HttpProblem(404, 'NOT_FOUND', `no route ${req.method} ${req.url.split('?')[0]}`);
    return reply.code(404).type(PROBLEM_CONTENT_TYPE).send(p.body);
  });

  const knownIds = listMigrations(deps.migrationsDir ?? MIGRATIONS_DIR).map((m) => m.id);
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => ({ status: 'ready', ...(await readiness(pool, knownIds)) }));

  return app;
}
