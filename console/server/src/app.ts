/** The HTTP app: Fastify with problem-JSON errors, a 1 MiB body limit, logs without auth headers or cookies, health
 *  routes, a startup guard that refuses any `/api` route without a declared role, and (stage 1.3) one `onRequest` hook
 *  that runs, in order, the logins-off Host check (E9), CSRF, session lookup and the route's role check.
 *  Stage 3.1: the read API, the live stream (`GET /api/live`) with its publisher, the ingest metrics ring,
 *  `x-request-id` on every answer, `requestId` in every problem and `cache-control: no-store` under /api (phase-3 plan
 *  §9). */

import { randomUUID } from 'node:crypto';
import { evalsV1Routes } from './evals/routes-v1.ts';
import { evalsApiRoutes } from './evals/routes-api.ts';
import { evalsWriteRoutes } from './evals/gates.ts';
import type { EvalPurger } from './jobs/eval-purge.ts';
import type { PostHooks } from './evals/store.ts';
import type { RouteKeyScope } from './projects/keys.ts';
import type { AddressInfo } from 'node:net';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import type { Pool } from 'pg';
import { DEFAULT_OTLP, type Config } from './config.ts';
import { HttpProblem, PROBLEM_CONTENT_TYPE, ProblemWith, problemBody } from './http/problem.ts';
import { toDbProblem } from './db/pool.ts';
import { ROUTING_OPTIONS } from './http/framework-errors.ts';
import { listMigrations, MIGRATIONS_DIR } from './db/migrate.ts';
import { readiness } from './health.ts';
import { LOCAL_ACTOR, userLabel, type Actor } from './accounts/audit.ts';
import { accountRoutes } from './accounts/routes.ts';
import { findSession, SESSION_COOKIE, SESSION_COOKIE_OPTIONS, touchSession } from './accounts/sessions.ts';
import { trustProxyOption } from './http/client-ip.ts';
import { checkCsrf } from './http/csrf.ts';
import { hostCheckApplies, isLoopbackHostHeader } from './http/local-host.ts';
import { isRouteRole, requireRole, ROLES, type RouteRole } from './http/roles.ts';
import { LoginThrottle } from './http/throttle.ts';
import { projectRoutes } from './projects/routes.ts';
import { TokenBucket } from './ingest/bucket.ts';
import { otlpRoutes } from './otlp/routes.ts';
import { priceRoutes } from './prices/routes.ts';
import type { RootSweeper } from './otlp/sweep.ts';
import { createDecodePool, type DecodePool } from './otlp/decode-pool.ts';
import { evaluateAlerts } from './budget/alerts.ts';
import { readSpend } from './budget/spend.ts';
import { ingestHooks } from './ingest/hooks.ts';
import { ingestRoute } from './ingest/route.ts';
import { IngestMetrics, ingestMetricsHook } from './ingest/metrics.ts';
import { BudgetQueryMetrics, budgetV1Route, type ReadSpend } from './budget/routes.ts';
import { approvalsV1Routes } from './approvals/routes-v1.ts';
import { agentsV1Routes } from './agents/routes-v1.ts';
import { serveInvalid, serveV1Routes } from './serve/routes-v1.ts';
import { agentsApiRoutes } from './agents/routes-api.ts';
import { approvalsApiRoutes } from './approvals/routes-api.ts';
import { ApprovalWaiters, DEFAULT_APPROVAL_WAITS } from './approvals/waiters.ts';
import type { WebhookSender } from './jobs/webhooks.ts';
import type { SendDeps } from './webhooks/send.ts';
import { webhookRoutes } from './webhooks/routes.ts';
import { canRead as defaultCanRead, type CanRead } from './live/access.ts';
import { LIVE_HEARTBEAT_MS, LivePublisher } from './live/publisher.ts';
import { liveRoute } from './live/route.ts';
import { readRoutes } from './read/routes.ts';
import { RedactionScheduler, type SchedulerOptions } from './content/scheduler.ts';
import { RuleChecker } from './content/rules.ts';
import { contentRoutes } from './content/routes.ts';
import { webRoutes } from './web.ts';

export { ROLES, type RouteRole };

/** every registered route and its declared role (the A7 matrix and the allow-list test read it) */
export interface RouteEntry { method: string; url: string; role: RouteRole | undefined }

declare module 'fastify' {
  interface FastifyContextConfig {
    role?: RouteRole;
    /** `/v1` routes: the project-key scope the route takes (default `ingest`; `POST /v1/evals` takes only `evals`, phase-8 D14) */
    keyScope?: RouteKeyScope;
  }
  interface FastifyInstance { routeTable: RouteEntry[]; live: LivePublisher; ingestMetrics: IngestMetrics; budgetMetrics: BudgetQueryMetrics; webhookSender: WebhookSender | null; evalPurger: EvalPurger | null; rootSweeper: RootSweeper | null; otlpDecode: DecodePool; redaction: RedactionScheduler; ruleChecker: RuleChecker; approvalWaiters: ApprovalWaiters }
  interface FastifyRequest {
    /** who is calling: a signed-in user, `local` (logins off) or null (no session) */
    actor: Actor | null;
    /** sha256 of the session cookie, when the caller has a live session */
    sessionId: Buffer | null;
    /** the session cookie value when this request slid its expiry (the live route re-sends it after the hijack) */
    sessionRefresh: string | null;
  }
}

export interface AppDeps {
  config: Config;
  pool: Pool;
  now?: () => Date;
  /** default: console/server/migrations */
  migrationsDir?: string;
  /** test seam: where log lines go (default stdout) */
  logStream?: { write(line: string): void };
  /** test seam: the login throttle (default 5 per IP+email, 50 per IP, 15 min) */
  throttle?: LoginThrottle;
  /** test seam: the per-key ingest bucket (default 20/s, burst 40, on `now`) */
  ingestBucket?: TokenBucket;
  /** the live publisher (default: one per app, 200 streams) */
  live?: LivePublisher;
  /** test seam: live stream cap (default 200) */
  liveMaxStreams?: number;
  /** test seam: live heartbeat (default 25 s) */
  liveHeartbeatMs?: number;
  /** stage 8.2 test seams inside the eval post transaction (lock order and race tests) */
  evalHooks?: PostHooks;
  /** test seam: which projects a stream may see (default `canRead`, src/live/access.ts) */
  liveCanRead?: CanRead;
  /** the ingest metrics ring (default: one per app) */
  ingestMetrics?: IngestMetrics;
  /** stage 5.2: the budget query counters (default: one per app) */
  budgetMetrics?: BudgetQueryMetrics;
  /** test seam (D15): the month-to-date spend query */
  readSpend?: ReadSpend;
  /** stage 5.2: the webhook sender (main.ts starts it on the jobs leader); absent = webhooks off on this instance */
  webhookSender?: WebhookSender;
  /** stage 8.2 (D10): the eval purge loop (main.ts hands it to the jobs leader); its lastError shows on System */
  evalPurger?: EvalPurger;
  /** stage 9.2: the OTLP root sweep (main.ts hands it to the jobs leader); its last run shows on System */
  rootSweeper?: RootSweeper;
  /** tests: a decode pool of another size or queue (decode-pool.ts) */
  otlpDecode?: DecodePool;
  /** test seam: the save-time URL check's resolver and address rule (default: system DNS, `addressAllowed`) */
  webhookSend?: SendDeps;
  /** stage 4.2: the redaction pool (default: one per app from `config.redact`; closed with the app) */
  redaction?: RedactionScheduler;
  /** stage 4.2: the rule-check worker (default: one per app) */
  ruleChecker?: RuleChecker;
  /** stage 6.2: the approval waiter registry (default: one per app from `config.approvalWaits`) */
  approvalWaiters?: ApprovalWaiters;
  /** test seam: options merged into the default redaction pool's (window, crash seam, events) */
  redactionOptions?: Partial<SchedulerOptions>;
}

export const BODY_LIMIT = 1024 * 1024;

/** header paths removed from any log line (defence in depth: the default serializers do not log headers) */
export const REDACT_PATHS = [
  'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]',
  'headers.authorization', 'headers.cookie', 'headers["set-cookie"]',
  'request.headers.authorization', 'request.headers.cookie', 'reply.headers["set-cookie"]',
];

export function isApiRoute(url: string): boolean { return url === '/api' || url.startsWith('/api/'); }

/** K20 (phase-4 plan, N3): a PostgreSQL error is logged by its SQLSTATE code only — its message, `detail` and `where`
 *  can quote stored values (a failed cast's primary message quotes its input); anything else with its stack */
export function isDbError(err: unknown): err is { code: string } {
  const e = err as { code?: unknown; severity?: unknown } | null;
  return typeof e?.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) && typeof e.severity === 'string';
}

function logInternal(req: { log: { error: (o: object, m: string) => void } }, err: unknown): void {
  if (isDbError(err)) req.log.error({ code: err.code }, 'database error; request failed');
  else req.log.error({ err }, 'request failed');
}

export function toProblem(err: unknown): HttpProblem {
  if (err instanceof HttpProblem) return err;
  const db = toDbProblem(err);
  if (db) return db;
  const status = (err as FastifyError).statusCode;
  const code = (err as FastifyError).code;
  if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') return new HttpProblem(413, 'BODY_TOO_LARGE', 'the body is larger than this route accepts');
  if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') return new HttpProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'unsupported content type');
  if (typeof status === 'number' && status >= 400 && status < 500) return new HttpProblem(status, status === 404 ? 'NOT_FOUND' : 'INVALID_REQUEST', (err as Error).message);
  return new HttpProblem(500, 'INTERNAL', 'internal error');
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, pool } = deps;
  const now = deps.now ?? (() => new Date());
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
      ...(deps.logStream ? { stream: deps.logStream } : {}),
    },
    bodyLimit: BODY_LIMIT,
    genReqId: () => randomUUID(),
    trustProxy: trustProxyOption(config.trustProxy),
    // stage 7.2 (phase-7 plan §6.3): path parts up to 128 characters; Fastify's own routing errors as problem bodies
    ...ROUTING_OPTIONS,
  });

  const routeTable: RouteEntry[] = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (route) => {
    for (const m of [route.method].flat()) routeTable.push({ method: String(m), url: route.url, role: route.config?.role });
    if (!isApiRoute(route.url)) return;
    const role = route.config?.role;
    if (role === undefined || !isRouteRole(role)) {
      throw new Error(`route ${String(route.method)} ${route.url} has no role: every /api route declares config.role (${ROLES.join(' | ')})`);
    }
  });

  app.setErrorHandler((err, req, reply) => {
    const p = toProblem(err);
    if (p.status >= 500 && p.code === 'INTERNAL') logInternal(req, err);
    else if (p.status >= 500) req.log.warn({ code: p.code }, p.message);
    return reply.code(p.status).headers(p.headers).type(PROBLEM_CONTENT_TYPE).send(problemBody(p, req.id));
  });

  // stage 3.2 (P13): the built web app and its SPA fallback; with no build, the API only
  const web = webRoutes(app, config.webDir, (msg) => app.log.warn(msg));
  app.setNotFoundHandler((req, reply) => {
    if (web.fallback(req, reply)) return reply;
    const p = new HttpProblem(404, 'NOT_FOUND', `no route ${req.method} ${req.url.split('?')[0]}`);
    return reply.code(404).type(PROBLEM_CONTENT_TYPE).send(problemBody(p, req.id));
  });

  // P19: every answer names its request; nothing under /api may sit in a shared cache (the hijacked live stream sets
  // both itself: onSend does not run for it)
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (isApiRoute(req.url.split('?')[0]!)) reply.header('cache-control', 'no-store');
  });

  const live = deps.live ?? new LivePublisher({ ...(deps.liveMaxStreams !== undefined ? { maxStreams: deps.liveMaxStreams } : {}) });
  const ingestMetrics = deps.ingestMetrics ?? new IngestMetrics();
  const budgetMetrics = deps.budgetMetrics ?? new BudgetQueryMetrics();
  const sender = deps.webhookSender ?? null;
  const budget = { metrics: budgetMetrics, wake: () => sender?.wake(), ...(deps.readSpend ? { readSpend: deps.readSpend } : {}) };
  app.decorate('live', live);
  app.decorate('ingestMetrics', ingestMetrics);
  app.decorate('budgetMetrics', budgetMetrics);
  app.decorate('webhookSender', sender);
  app.decorate('evalPurger', deps.evalPurger ?? null);
  app.decorate('rootSweeper', deps.rootSweeper ?? null);
  // stage 6.2 (D4): the parked approval polls (no DB client each)
  const waiters = deps.approvalWaiters ?? new ApprovalWaiters(config.approvalWaits ?? DEFAULT_APPROVAL_WAITS);
  app.decorate('approvalWaiters', waiters);
  // P10: open streams would hold `close()` (and SIGTERM's drain) open; end them first. V7: so would parked approval
  // polls (p8: 75 s with 50 parked); each answers 503 SHUTTING_DOWN + Retry-After
  app.addHook('preClose', async () => { live.endAll('shutdown'); waiters.endAll('shutdown'); });
  // stage 4.2 (K12): the redaction pool and the rule-check worker; one log line per worker failure (project and rule,
  // never text)
  const redaction = deps.redaction ?? new RedactionScheduler({ ...config.redact, log: (msg, extra) => app.log.warn(extra, msg), ...deps.redactionOptions });
  const ruleChecker = deps.ruleChecker ?? new RuleChecker();
  app.decorate('redaction', redaction);
  app.decorate('ruleChecker', ruleChecker);
  app.addHook('onClose', async () => { await redaction.close(); await ruleChecker.close(); });

  app.register(cookie);
  app.decorateRequest('actor', null);
  app.decorateRequest('sessionId', null);
  app.decorateRequest('sessionRefresh', null);
  app.decorateRequest('ingestKey', null);
  app.decorateRequest('ingestAccepted', 0);
  app.decorateRequest('ingestSanitized', 0);

  const publicOrigin = config.publicUrl;
  const port = (): number => config.port || ((app.server.address() as AddressInfo | null)?.port ?? 0);

  app.addHook('onRequest', async (req, reply) => {
    if (!config.logins && hostCheckApplies(req.url) && !isLoopbackHostHeader(req.headers.host, port())) {
      throw new HttpProblem(421, 'MISDIRECTED', 'logins are off: the Console answers /api only to a loopback Host (localhost, 127.0.0.1, [::1])');
    }
    if (!isApiRoute(req.url.split('?')[0]!)) return;
    checkCsrf(req.method, req.headers, publicOrigin);
    if (!config.logins) {
      req.actor = LOCAL_ACTOR;
    } else {
      const token = req.cookies[SESSION_COOKIE];
      if (token) {
        const t = now();
        const s = await findSession(pool, token, t);
        if (s) {
          req.actor = { kind: 'user', userId: s.userId, label: userLabel(s), role: s.role };
          req.sessionId = s.sessionId;
          if (await touchSession(pool, s, t)) { reply.setCookie(SESSION_COOKIE, token, SESSION_COOKIE_OPTIONS); req.sessionRefresh = token; }
        }
      }
    }
    const role = req.routeOptions.config?.role;
    if (role !== undefined) requireRole(role, req.actor);
  });

  // phase-9 D19 (sites 2, 5, 8 and every other project route): a project queued for the background purge answers as a
  // missing one on every `/api/projects/:id…` route, whatever the route reads. The marker read is the purge queue (a
  // primary-key lookup on a table that is empty nearly always; its row exists exactly while `deleting_at` is set), so
  // the projects and agents tables still see no query for a malformed path part (phase-7 rule).
  // 9.4 (owner ruling, a narrowing of D19 for the picked design, S1 "This project is being deleted"): only
  // `GET /api/projects/:id` answers `404 PROJECT_DELETING` with the extension members `name` and `queuedAt`; it runs
  // after the session and role check (onRequest), so only a caller who may read projects sees them. Every other route
  // keeps the plain 404.
  app.addHook('preHandler', async (req) => {
    const url = req.routeOptions.url ?? '';
    if (!url.startsWith('/api/projects/:id')) return;
    const id = (req.params as { id?: unknown } | null)?.id;
    if (typeof id !== 'string') return;
    const q = await pool.query<{ queued_at: Date }>('SELECT queued_at FROM project_purge WHERE project_id = $1', [id]);
    const row = q.rows[0];
    if (!row) return;
    if (req.method === 'GET' && url === '/api/projects/:id') {
      const name = (await pool.query<{ name: string }>('SELECT name FROM projects WHERE id = $1', [id])).rows[0]?.name;
      if (name !== undefined) throw new ProblemWith(404, 'PROJECT_DELETING', 'this project is being deleted', { name, queuedAt: row.queued_at.toISOString() });
    }
    throw new HttpProblem(404, 'NOT_FOUND', 'no such project');
  });

  const knownIds = listMigrations(deps.migrationsDir ?? MIGRATIONS_DIR).map((m) => m.id);
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => ({ status: 'ready', ...(await readiness(pool, knownIds)) }));

  const ctx = { config, pool, now, throttle: deps.throttle ?? new LoginThrottle() };
  accountRoutes(app, ctx);
  projectRoutes(app, ctx);
  readRoutes(app, { ...ctx, live, ingestMetrics });
  contentRoutes(app, { ...ctx, ruleChecker });
  webhookRoutes(app, { ...ctx, sender, ...(deps.webhookSend ? { send: deps.webhookSend } : {}) });
  // stage 6.2 (D12): every committed approval change publishes the SSE `approvals` event (project id only)
  const approvalChanged = (projectId: string): void => { live.publishApprovals(projectId); };
  approvalsApiRoutes(app, { ...ctx, waiters, onChange: approvalChanged });
  // stage 7.2 (phase-7 plan §6.4): members read, admins create versions and move aliases
  agentsApiRoutes(app, ctx);
  // stage 8.2 (phase-8 plan §6.4): members read every eval route
  evalsApiRoutes(app, ctx);
  evalsWriteRoutes(app, ctx);
  // stage 9.2 (phase-9 plan §6.5): the install-wide price table; members read, admins edit and import
  priceRoutes(app, ctx);
  liveRoute(app, { pool, now, live, canRead: deps.liveCanRead ?? defaultCanRead, heartbeatMs: deps.liveHeartbeatMs ?? LIVE_HEARTBEAT_MS });

  // /v1: project keys, no sessions (E32: key auth, bucket and encoding checks run before the body is read)
  const bucket = deps.ingestBucket ?? new TokenBucket(() => now().getTime());
  app.register(async (v1) => {
    v1.setErrorHandler((err, req, reply) => {
      const fst = (err as FastifyError).code ?? '';
      const p = (err as FastifyError).statusCode === 400 && fst.startsWith('FST_ERR_CTP_')
        ? (req.url.startsWith('/v1/serve/') ? serveInvalid() : new HttpProblem(400, req.url.startsWith('/v1/approvals') ? 'APPROVAL_INVALID' : 'INVALID_BATCH', 'the body is not valid JSON'))
        : toProblem(err);
      if (p.status >= 500 && p.code === 'INTERNAL') logInternal(req, err);
      return reply.code(p.status).headers(p.headers).type(PROBLEM_CONTENT_TYPE).send(problemBody(p, req.id));
    });
    ingestMetricsHook(v1, ingestMetrics);
    ingestHooks(v1, { pool, bucket });
    ingestRoute(v1, { ...ctx, live, content: { scheduler: redaction, log: (msg, extra) => app.log.warn(extra, msg) }, budget });
    budgetV1Route(v1, { pool, ...budget });
    // stage 6.2: inside the scope, so key auth, the per-key bucket and the media-type hook cover it (p5)
    approvalsV1Routes(v1, { pool, scheduler: redaction, now, waiters, onChange: approvalChanged, publicUrl: config.publicUrl, wakeSender: () => sender?.wake() });
    // stage 7.2 (phase-7 plan §6.3): inside the scope for the same reason; not counted by the ingest metrics hook
    agentsV1Routes(v1, { pool });
    // stage 8.2 (phase-8 plan §6.3, D14): only keys of scope `evals`; not counted by the ingest metrics hook
    evalsV1Routes(v1, { pool, publicUrl: config.publicUrl, ...(deps.evalHooks ? { hooks: deps.evalHooks } : {}) });
    // stage 9.3 (phase-9 plan §6.4, D13): the caller's `ingest` key and bucket through the scope's hooks; the checked
    // serve key in the body (1 KiB); not counted by the ingest metrics hook
    serveV1Routes(v1, { pool, budget });
  }, { prefix: '/v1' });

  // stage 9.2 (phase-9 plan D1, §6.3): the OTLP receiver in its own scope; the same per-key bucket as /v1
  // OQ6 (c): OTLP spend counts toward the soft alert, so OTLP ingest evaluates the alerts too — at most once a minute per
  // project (the budget query is the ack's; an OTLP exporter sends every few seconds)
  const otlpAlertAt = new Map<string, number>();
  const otlpAlerts = async (projectId: string): Promise<void> => {
    const t = now().getTime();
    if (t - (otlpAlertAt.get(projectId) ?? -Infinity) < 60_000) return;
    otlpAlertAt.set(projectId, t);
    const s = await (deps.readSpend ?? readSpend)(pool, projectId);
    if (!s) return;
    const created = await evaluateAlerts(pool, projectId, s, now());
    if (created.some((a) => a.deliveryId !== null)) sender?.wake();
  };
  // the decode pool: workers start on the first OTLP batch, so an app that never receives one starts none
  const otlpDecode = deps.otlpDecode ?? createDecodePool({ capBytes: (config.otlp ?? DEFAULT_OTLP).maxBytes });
  app.decorate('otlpDecode', otlpDecode);
  app.addHook('onClose', async () => { await otlpDecode.close(); });
  otlpRoutes(app, {
    pool, bucket, now, live, config: config.otlp ?? DEFAULT_OTLP, onUsage: otlpAlerts, decode: otlpDecode,
    content: { scheduler: redaction, log: (msg, extra) => app.log.warn(extra, msg) },
  });

  return app;
}
