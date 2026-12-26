/** steward serve — the hardened HTTP server (plan D22, §6.2a, §9, N3; `references/http-serving.md`).
 *
 *  - `requestTimeout` is set at Fastify's TOP level: under `http:` Fastify overrides it with its own default 0 (p7), and
 *    a client dripping a body would then hold its socket forever while no handler ever runs. It bounds RECEIVING the
 *    request only, so long answers (SSE, holds) are not cut by it (p7).
 *  - `headersTimeout` and `connectionsCheckingInterval` go to `http.createServer` (Node checks the headers deadline
 *    only on each interval tick; the 30 s default let a dripping client outlive a 3 s deadline, p5).
 *  - `server.maxConnections` caps open sockets per process (over it Node drops the socket, p7); a per-remote-address
 *    count caps each peer, skipped only for peers in `STEWARD_SERVE_TRUST_PROXY` (N3), with one warning per peer per
 *    minute when it closes a socket (an undeclared proxy otherwise caps the whole service silently).
 *  - Errors are problem JSON (RFC 9457) whose `title`/`detail` are fixed text per code, never input or library text.
 *  - Fastify's logger is off; serve logs its own lines (codes, ids, addresses), never headers or bodies. */

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Socket } from 'node:net';
import { SERVE_DEFAULTS, trustMatcher, type TrustEntry } from './config.ts';
import type { Authenticator, Principal } from './auth.ts';

/** every problem code the HTTP layer answers, with its status and fixed text (§13d) */
export const PROBLEMS = Object.freeze({
  UNAUTHENTICATED: { status: 401, title: 'Unauthenticated', detail: 'A valid key is required: send Authorization: Bearer <key>.' },
  AUTH_UNAVAILABLE: { status: 503, title: 'Auth unavailable', detail: 'The key could not be checked right now; retry after the Retry-After delay.' },
  SERVE_CONSOLE_AUTH: { status: 503, title: 'Auth misconfigured', detail: 'The server cannot check keys: its Console refused the server\'s own key. The operator must fix it.' },
  SERVE_CONSOLE_INCOMPATIBLE: { status: 503, title: 'Console too old', detail: 'Serve keys need Console 0.9.0 or newer (their budget and limits). The operator must upgrade the Console.' },
  SERVE_CONSOLE_PROJECT_MISMATCH: { status: 503, title: 'Console project mismatch', detail: 'The Console answered for another project than this server\'s STEWARD_CONSOLE_PROJECT. The operator must fix it.' },
  NOT_FOUND: { status: 404, title: 'Not found', detail: 'No such resource.' },
  VALIDATION: { status: 400, title: 'Invalid request', detail: 'The request is not valid for this route.' },
  BODY_TOO_LARGE: { status: 413, title: 'Body too large', detail: 'The request body is over the size limit.' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, title: 'Unsupported media type', detail: 'Send the body as application/json without Content-Encoding.' },
  RATE_LIMITED: { status: 429, title: 'Rate limited', detail: 'Too many runs for this key; retry after the Retry-After delay.' },
  SERVE_BUSY: { status: 429, title: 'Busy', detail: 'A concurrency limit is reached; retry after the Retry-After delay.' },
  BUDGET_EXCEEDED: { status: 429, title: 'Budget exceeded', detail: 'The hard budget is reached; new runs are refused until the period ends.' },
  IDEMPOTENCY_MISMATCH: { status: 422, title: 'Idempotency key reused', detail: 'This Idempotency-Key was used with a different request body.' },
  RUN_ACTIVE: { status: 409, title: 'Run active', detail: 'The session has a run that has not finished.' },
  RUN_FINISHED: { status: 409, title: 'Run finished', detail: 'The run has already finished.' },
  RUN_ANSWER_UNAVAILABLE: { status: 409, title: 'Answer not kept', detail: 'The answer of this unstored run is not kept, so it cannot be replayed; retry without the Idempotency-Key (or with a new one).' },
  SERVE_DRAINING: { status: 503, title: 'Shutting down', detail: 'The server is shutting down; retry after the Retry-After delay.' },
  MODEL_UNAVAILABLE: { status: 503, title: 'Model unavailable', detail: 'Every model of this agent that reads images is cooling down after failures; retry after the Retry-After delay.' },
  AGENT_UNAVAILABLE: { status: 503, title: 'Agent unavailable', detail: 'The agent is not loaded yet; retry after the Retry-After delay.' },
  SERVE_TIMEOUT: { status: 503, title: 'Timed out', detail: 'The server did not finish this request within its deadline; retry after the Retry-After delay.' },
  INTERNAL: { status: 500, title: 'Internal error', detail: 'The server failed to answer this request.' },
  // review L1: errors Node's HTTP parser raises before Fastify sees a request
  BAD_REQUEST: { status: 400, title: 'Bad request', detail: 'The request could not be parsed.' },
  REQUEST_TIMEOUT: { status: 408, title: 'Request timeout', detail: 'The whole request did not arrive within the deadline.' },
  HEADERS_TOO_LARGE: { status: 431, title: 'Headers too large', detail: 'The request headers are over the size limit.' },
} as const);

const REASON: Readonly<Record<number, string>> = Object.freeze({ 400: 'Bad Request', 408: 'Request Timeout', 431: 'Request Header Fields Too Large' });

/** the raw answer to a client error on the socket (no request object exists yet): fixed problem JSON, never a byte of
 *  the request, then the connection closes */
export function clientErrorResponse(errCode: string | undefined): string {
  const code: ProblemCode = errCode === 'HPE_HEADER_OVERFLOW' ? 'HEADERS_TOO_LARGE' : errCode === 'ERR_HTTP_REQUEST_TIMEOUT' ? 'REQUEST_TIMEOUT' : 'BAD_REQUEST';
  const p = PROBLEMS[code];
  const body = JSON.stringify({ type: 'about:blank', title: p.title, status: p.status, code, detail: p.detail });
  return `HTTP/1.1 ${p.status} ${REASON[p.status]!}\r\ncontent-type: application/problem+json; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`;
}
export type ProblemCode = keyof typeof PROBLEMS;

/** answer a problem; `headers` add e.g. `Retry-After` */
export function problem(reply: FastifyReply, code: ProblemCode, headers: Record<string, string> = {}): FastifyReply {
  const p = PROBLEMS[code];
  return reply.code(p.status).headers({ 'content-type': 'application/problem+json', 'cache-control': 'no-store', ...headers })
    .send(JSON.stringify({ type: 'about:blank', title: p.title, status: p.status, code, detail: p.detail }));
}

declare module 'fastify' {
  interface FastifyRequest {
    /** set by the auth hook on every `/v1` route */
    principal?: Principal;
    /** a holding route (§6.2a: wait creates, `GET …/wait`, streams) has its own stated maximum and is exempt from the
     *  handler deadline; the route sets it before its first slow step */
    holding?: boolean;
  }
}

export interface ServeHttpOptions {
  host: string;
  port: number;
  auth: Authenticator;
  trustProxy?: readonly TrustEntry[];
  corsOrigins?: readonly string[];
  requestTimeoutMs?: number;
  headersTimeoutMs?: number;
  connectionsCheckingIntervalMs?: number;
  connectionTimeoutMs?: number;
  keepAliveTimeoutMs?: number;
  maxRequestsPerSocket?: number;
  maxConnections?: number;
  perAddressMax?: number;
  bodyLimit?: number;
  /** D22: a `/v1` handler that has not answered by then gets 503 SERVE_TIMEOUT (default 30 s), holding routes excepted */
  handlerTimeoutMs?: number;
  log?: (line: string) => void;
  /** `/readyz`: true once the agents and stores are up */
  ready?: () => boolean;
  now?: () => number;
}

export interface ServeHttp {
  readonly app: FastifyInstance;
  /** open sockets per remote address (unmapped), for tests and stats */
  openByAddress(): ReadonlyMap<string, number>;
  listen(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

const CORS_HEADERS = 'authorization, content-type, idempotency-key, last-event-id';
const CORS_METHODS = 'GET, POST, DELETE, OPTIONS';
const WARN_SPACING_MS = 60_000;
const MAPPED_RE = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i;

export function createServeHttp(o: ServeHttpOptions): ServeHttp {
  const log = o.log ?? ((): void => {});
  const now = o.now ?? Date.now;
  const trusted = trustMatcher(o.trustProxy ?? []);
  const perAddressMax = o.perAddressMax ?? SERVE_DEFAULTS.perAddressMax;
  const requestTimeout = o.requestTimeoutMs ?? 30_000;
  const headersTimeout = o.headersTimeoutMs ?? SERVE_DEFAULTS.headersTimeoutMs;
  if (headersTimeout > requestTimeout) {
    // Node refuses the inversion only when both reach createServer; with requestTimeout top-level it is silent (p7b)
    throw new RangeError('serve: headersTimeoutMs must not exceed requestTimeoutMs');
  }
  const corsOrigins = new Set(o.corsOrigins ?? []);

  const app = Fastify({
    logger: false,
    requestTimeout,
    connectionTimeout: o.connectionTimeoutMs ?? SERVE_DEFAULTS.connectionTimeoutMs,
    keepAliveTimeout: o.keepAliveTimeoutMs ?? SERVE_DEFAULTS.keepAliveTimeoutMs,
    maxRequestsPerSocket: o.maxRequestsPerSocket ?? SERVE_DEFAULTS.maxRequestsPerSocket,
    bodyLimit: o.bodyLimit ?? SERVE_DEFAULTS.bodyLimit,
    http: { headersTimeout, connectionsCheckingInterval: o.connectionsCheckingIntervalMs ?? SERVE_DEFAULTS.connectionsCheckingIntervalMs },
    ...((o.trustProxy ?? []).length > 0 ? { trustProxy: (o.trustProxy ?? []).map((e) => e.cidr) } : {}),
    // serve answers its own 503 while closing (SERVE_DRAINING as problem+json, below); Fastify's would be a bare body
    return503OnClosing: false,
    routerOptions: { maxParamLength: 200 },
    clientErrorHandler: (err, socket) => {
      // as Node's own default: answer when nothing of a response has gone out on this socket yet
      const msg = (socket as Socket & { _httpMessage?: { headersSent?: boolean } | null })._httpMessage;
      if (socket.writable && (msg === undefined || msg === null || msg.headersSent !== true)) {
        socket.end(clientErrorResponse((err as { code?: string }).code));
      } else socket.destroy(err);
    },
    frameworkErrors: (err, _req, reply) => {
      const code = (err as { code?: string }).code;
      void problem(reply, code === 'FST_ERR_MAX_PARAM_LENGTH' ? 'NOT_FOUND' : code === 'FST_ERR_BAD_URL' ? 'VALIDATION' : 'INTERNAL');
    },
  });

  // ---- review L3: an empty body is no body, whatever its Content-Type (a bodiless POST such as cancel or resume, sent
  // by curl with -H 'Content-Type: application/json', must work); a route that needs a body refuses its absence itself.
  // Anything else goes through Fastify's own JSON parser (prototype poisoning refused, malformed JSON a 400).
  const jsonParser = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    if (body === '') { done(null, undefined); return; }
    jsonParser(req, String(body), done);
  });

  // ---- connection caps
  app.server.maxConnections = o.maxConnections ?? 1_024;
  const open = new Map<string, number>();
  const warned = new Map<string, number>();
  app.server.on('connection', (sock: Socket) => {
    const raw = sock.remoteAddress ?? '';
    const addr = MAPPED_RE.exec(raw)?.[1] ?? raw;
    if (trusted(addr)) return;
    const n = open.get(addr) ?? 0;
    if (n >= perAddressMax) {
      const t = now();
      const last = warned.get(addr);
      if (last === undefined || t - last >= WARN_SPACING_MS) {
        warned.set(addr, t);
        log(`serve: closed a connection from ${addr}: over ${perAddressMax} open connections per address; behind a reverse proxy, list it in STEWARD_SERVE_TRUST_PROXY`);
      }
      sock.destroy();
      return;
    }
    open.set(addr, n + 1);
    sock.once('close', () => {
      const m = (open.get(addr) ?? 1) - 1;
      if (m <= 0) open.delete(addr); else open.set(addr, m);
    });
  });

  // ---- the drain (§12b): from the first preClose on, every /v1 request is refused with SERVE_DRAINING and the
  // connection closed after the answer; /readyz turns not ready, /healthz stays live
  let draining = false;
  app.addHook('preClose', async () => { draining = true; });
  app.addHook('onRequest', async (req, reply) => {
    if (!draining || !req.url.startsWith('/v1')) return undefined;
    return problem(reply, 'SERVE_DRAINING', { 'retry-after': '1', connection: 'close' });
  });

  // ---- the handler deadline (D22): a non-holding /v1 route answers within it or gets 503 SERVE_TIMEOUT
  const handlerTimeoutMs = o.handlerTimeoutMs ?? 30_000;
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1')) return undefined;
    const t = setTimeout(() => {
      if (req.holding === true || reply.sent || reply.raw.headersSent) return;
      void problem(reply, 'SERVE_TIMEOUT', { 'retry-after': '1' });
    }, handlerTimeoutMs);
    reply.raw.once('close', () => { clearTimeout(t); });
    return undefined;
  });

  // ---- bodies: JSON only, no Content-Encoding
  app.removeContentTypeParser('text/plain');
  app.addHook('onRequest', async (req, reply) => {
    const enc = req.headers['content-encoding'];
    if (enc !== undefined && enc !== 'identity') return problem(reply, 'UNSUPPORTED_MEDIA_TYPE');
    return undefined;
  });

  // ---- CORS (off unless origins are listed; never `*`)
  if (corsOrigins.size > 0) {
    app.addHook('onRequest', async (req, reply) => {
      const origin = req.headers.origin;
      if (origin === undefined || !corsOrigins.has(origin)) return undefined;
      void reply.header('access-control-allow-origin', origin).header('vary', 'Origin');
      if (req.method === 'OPTIONS') {
        return reply.code(204).headers({ 'access-control-allow-methods': CORS_METHODS, 'access-control-allow-headers': CORS_HEADERS, 'access-control-max-age': '600' }).send();
      }
      return undefined;
    });
  }

  // ---- auth on every /v1 route
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.url.startsWith('/v1/') && req.url !== '/v1') return undefined;
    if (req.method === 'OPTIONS') return undefined;
    if (req.method === 'GET' && req.url.split('?')[0] === '/v1/openapi.json') return undefined; // static, generic, no auth
    const r = await o.auth.authenticate(req.headers.authorization);
    if (r.ok) { req.principal = r.principal; return undefined; }
    if (r.status === 503) return problem(reply, r.code, { 'retry-after': String(r.retryAfterS) });
    return problem(reply, 'UNAUTHENTICATED', { 'www-authenticate': 'Bearer' });
  });

  app.setNotFoundHandler((_req, reply) => problem(reply, 'NOT_FOUND'));
  app.setErrorHandler((err, _req, reply) => {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') return problem(reply, 'BODY_TOO_LARGE');
    if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || code === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH') return problem(reply, 'UNSUPPORTED_MEDIA_TYPE');
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 400 && status < 500) return problem(reply, 'VALIDATION');
    log(`serve: request failed (${code === '' ? (err instanceof Error ? err.name : 'error') : code})`);
    return problem(reply, 'INTERNAL');
  });

  app.get('/healthz', async (_req, reply) => reply.header('cache-control', 'no-store').send({ ok: true }));
  app.get('/readyz', async (_req, reply) => {
    // ready only when the app's parts are up AND keys can be checked (a Console never reached, or one refusing this
    // process's own key, keeps it not ready; /healthz stays live so an orchestrator doesn't restart-loop it)
    const ready = !draining && (o.ready ? o.ready() : true) && o.auth.ready();
    return reply.code(ready ? 200 : 503).header('cache-control', 'no-store').send({ ready });
  });

  return {
    app,
    openByAddress: () => open,
    async listen() {
      await app.listen({ host: o.host, port: o.port });
      const a = app.server.address();
      return { host: o.host, port: typeof a === 'object' && a !== null ? a.port : o.port };
    },
    close: () => app.close(),
  };
}
