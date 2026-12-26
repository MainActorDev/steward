/** steward serve — the TypeScript client of the native run API (plan D20): `@mainactordev/steward/serve/client`.
 *
 *  Erasable TypeScript with no runtime imports (plain `node` loads it, a browser bundle stays small): `fetch` plus a
 *  WHATWG event-stream reader. Types follow `contracts/run-api/v1/` and `GET /v1/openapi.json`; the round trip of every
 *  fixture is tested (`test/serve-client.test.ts`). For the OpenAI-compatible routes use any OpenAI SDK.
 *
 *    import { serveClient } from '@mainactordev/steward/serve/client';
 *    const steward = serveClient({ baseUrl: 'http://127.0.0.1:8787', apiKey: process.env.STEWARD_SERVE_KEY });
 *    const { run } = await steward.createRun({ agent: 'support', input: 'Where is my order?', mode: 'wait' });
 *    for await (const e of steward.streamRun({ agent: 'support', input: 'hi' })) if (e.event === 'text.delta') … */

export type RunStatus = 'queued' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';

export interface RunUsage { input: number; cacheRead: number; cacheWrite: number; output: number }

export interface Run {
  id: string;
  /** null for an unstored run (`store: false`) */
  sessionId: string | null;
  agent: string;
  /** a Console agent's version (`"7"`, or `"fallback"`) */
  agentVersion?: string;
  status: RunStatus;
  stored: boolean;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  stopReason?: string;
  answer?: string;
  redactions?: number;
  error?: { code: string; message: string };
  usage?: RunUsage;
  cost?: { usd: number | null; priced: boolean };
  hops?: number;
  metadata?: Record<string, unknown>;
}

export interface Session { id: string; agent?: string; createdAt: string }
export interface SessionPage { sessions: Session[]; total: number; nextCursor: string | null }
export interface SessionMessage { role: 'user' | 'assistant'; content: string; createdAt: string }
export interface AgentInfo {
  name: string;
  description?: string;
  source: 'code' | 'console';
  /** a Console agent's current version */
  version?: string;
  fallback?: true;
  /** a newer Console version this server can't serve */
  refusedVersion?: string;
}

/** a run started in a session (the session names the agent) */
export interface SessionRunRequest {
  input: string;
  mode: 'wait' | 'background';
  /** `wait`: how long to hold before answering 202 (stored runs) */
  waitMs?: number;
  /** false: an unstored run (no session, no record) */
  store?: boolean;
  metadata?: Record<string, unknown>;
}
export interface RunRequest extends SessionRunRequest { agent: string }
export type StreamRequest = Omit<RunRequest, 'mode' | 'waitMs'>;
export type SessionStreamRequest = Omit<SessionRunRequest, 'mode' | 'waitMs'>;

/** a run answer: `httpStatus` 200 (finished, or the run as it is) or 202 (still going: poll `location`) */
export interface RunAnswer {
  run: Run;
  httpStatus: number;
  /** 202: where to wait for it (`GET /v1/runs/{id}/wait`) */
  location?: string;
  retryAfterS?: number;
}

/** one event of a run's stream (`run.start`, `text.delta`, `tool.start`, `run.end`, …); `id` is the last event id
 *  seen so far (pass it as `lastEventId` to re-join after a drop) */
export interface ServeEvent { event: string; data: unknown; id: string | null }

export interface ServeClientOptions {
  /** e.g. `http://127.0.0.1:8787` */
  baseUrl: string;
  /** a serve key (`Authorization: Bearer …`); omit for a loopback server without auth */
  apiKey?: string;
  /** default: the global `fetch` */
  fetch?: typeof fetch;
  /** extra headers on every request */
  headers?: Record<string, string>;
}

export interface CallOptions {
  /** `Idempotency-Key`: a retried create attaches to the first run (D9–D11) */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

/** a non-2xx answer: the problem body (`type`, `title`, `status`, `code`, `detail`), or `problem: null` and code
 *  `UNKNOWN` when the body was not problem JSON (a proxy's page) */
export class ServeApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problem: { type: string; title: string; status: number; code: string; detail: string } | null;
  /** from `Retry-After` (429 and 503 answers) */
  readonly retryAfterS: number | undefined;

  constructor(status: number, problem: ServeApiError['problem'], retryAfterS: number | undefined) {
    super(problem !== null ? `${problem.code}: ${problem.title}` : `HTTP ${status}`);
    this.name = 'ServeApiError';
    this.status = status;
    this.code = problem?.code ?? 'UNKNOWN';
    this.problem = problem;
    this.retryAfterS = retryAfterS;
  }
}

export interface ServeClient {
  listAgents(): Promise<AgentInfo[]>;
  createSession(body: { agent: string; metadata?: Record<string, unknown> }): Promise<Session>;
  getSession(id: string): Promise<Session>;
  listSessions(q?: { limit?: number; cursor?: string }): Promise<SessionPage>;
  deleteSession(id: string): Promise<void>;
  sessionMessages(id: string): Promise<SessionMessage[]>;
  createRun(body: RunRequest, o?: CallOptions): Promise<RunAnswer>;
  runInSession(sessionId: string, body: SessionRunRequest, o?: CallOptions): Promise<RunAnswer>;
  streamRun(body: StreamRequest, o?: CallOptions): AsyncGenerator<ServeEvent>;
  streamInSession(sessionId: string, body: SessionStreamRequest, o?: CallOptions): AsyncGenerator<ServeEvent>;
  getRun(id: string): Promise<Run>;
  waitRun(id: string, q?: { timeoutMs?: number; signal?: AbortSignal }): Promise<RunAnswer>;
  cancelRun(id: string): Promise<RunAnswer>;
  resumeRun(id: string): Promise<RunAnswer>;
  /** a run's events: from the start, or after `lastEventId` (re-join) / `after` */
  runEvents(id: string, q?: { lastEventId?: string; after?: number; signal?: AbortSignal }): AsyncGenerator<ServeEvent>;
  openapi(): Promise<Record<string, unknown>>;
}

const enc = encodeURIComponent;

/** read a `text/event-stream` body the way a browser's EventSource does (WHATWG HTML §9.2.6) */
async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ServeEvent> {
  const decoder = new TextDecoder();
  let buf = '';
  let lastId: string | null = null;
  let event = '';
  let data: string[] = [];
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buf += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.search(/\r\n|\r|\n/)) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + (buf.startsWith('\r\n', nl) ? 2 : 1));
        if (line === '') {
          if (data.length > 0) {
            const text = data.join('\n');
            let parsed: unknown;
            try { parsed = JSON.parse(text); } catch { parsed = text; }
            yield { event: event === '' ? 'message' : event, data: parsed, id: lastId };
          }
          event = ''; data = [];
          continue;
        }
        if (line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let v = colon < 0 ? '' : line.slice(colon + 1);
        if (v.startsWith(' ')) v = v.slice(1);
        if (field === 'data') data.push(v);
        else if (field === 'event') event = v;
        else if (field === 'id' && !v.includes('\0')) lastId = v;
      }
      if (done) return;
    }
  } finally {
    reader.releaseLock();
    await body.cancel().catch(() => {});
  }
}

/** a client for one serve process */
export function serveClient(o: ServeClientOptions): ServeClient {
  const baseUrl = o.baseUrl.replace(/\/+$/, '');
  const doFetch = o.fetch ?? fetch;

  async function send(method: string, path: string, body?: unknown, extra: Record<string, string> = {}, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { ...(o.headers ?? {}), ...extra };
    if (o.apiKey !== undefined) headers['authorization'] = `Bearer ${o.apiKey}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await doFetch(baseUrl + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), ...(signal !== undefined ? { signal } : {}) });
    if (res.ok) return res;
    const ra = res.headers.get('retry-after');
    let problem: ServeApiError['problem'] = null;
    try {
      const j = await res.json() as Record<string, unknown>;
      if (typeof j['code'] === 'string' && typeof j['title'] === 'string') problem = j as unknown as NonNullable<ServeApiError['problem']>;
    } catch { /* not JSON: a proxy's error page */ }
    throw new ServeApiError(res.status, problem, ra !== null && /^\d+$/.test(ra) ? Number(ra) : undefined);
  }
  const json = async <T>(method: string, path: string, body?: unknown, extra?: Record<string, string>, signal?: AbortSignal): Promise<T> =>
    await (await send(method, path, body, extra, signal)).json() as T;
  async function runAnswer(method: string, path: string, body?: unknown, extra?: Record<string, string>, signal?: AbortSignal): Promise<RunAnswer> {
    const res = await send(method, path, body, extra, signal);
    const { run } = await res.json() as { run: Run };
    const location = res.headers.get('location');
    const ra = res.headers.get('retry-after');
    return { run, httpStatus: res.status, ...(location !== null ? { location } : {}), ...(ra !== null && /^\d+$/.test(ra) ? { retryAfterS: Number(ra) } : {}) };
  }
  const idem = (c?: CallOptions): Record<string, string> => (c?.idempotencyKey !== undefined ? { 'idempotency-key': c.idempotencyKey } : {});
  async function* stream(method: string, path: string, body: unknown, extra: Record<string, string>, signal?: AbortSignal): AsyncGenerator<ServeEvent> {
    const res = await send(method, path, body, { accept: 'text/event-stream', ...extra }, signal);
    if (res.body === null) return;
    yield* readEvents(res.body);
  }

  return {
    listAgents: async () => (await json<{ agents: AgentInfo[] }>('GET', '/v1/agents')).agents,
    createSession: async (body) => (await json<{ session: Session }>('POST', '/v1/sessions', body)).session,
    getSession: async (id) => (await json<{ session: Session }>('GET', `/v1/sessions/${enc(id)}`)).session,
    listSessions: async (q = {}) => {
      const p = new URLSearchParams();
      if (q.limit !== undefined) p.set('limit', String(q.limit));
      if (q.cursor !== undefined) p.set('cursor', q.cursor);
      const qs = p.toString();
      return json<SessionPage>('GET', `/v1/sessions${qs === '' ? '' : `?${qs}`}`);
    },
    deleteSession: async (id) => { await send('DELETE', `/v1/sessions/${enc(id)}`); },
    sessionMessages: async (id) => (await json<{ messages: SessionMessage[] }>('GET', `/v1/sessions/${enc(id)}/messages`)).messages,
    createRun: (body, c) => runAnswer('POST', '/v1/runs', body, idem(c), c?.signal),
    runInSession: (sessionId, body, c) => runAnswer('POST', `/v1/sessions/${enc(sessionId)}/runs`, body, idem(c), c?.signal),
    streamRun: (body, c) => stream('POST', '/v1/runs', { ...body, mode: 'stream' }, idem(c), c?.signal),
    streamInSession: (sessionId, body, c) => stream('POST', `/v1/sessions/${enc(sessionId)}/runs`, { ...body, mode: 'stream' }, idem(c), c?.signal),
    getRun: async (id) => (await json<{ run: Run }>('GET', `/v1/runs/${enc(id)}`)).run,
    waitRun: (id, q = {}) => runAnswer('GET', `/v1/runs/${enc(id)}/wait${q.timeoutMs !== undefined ? `?timeoutMs=${q.timeoutMs}` : ''}`, undefined, {}, q.signal),
    cancelRun: (id) => runAnswer('POST', `/v1/runs/${enc(id)}/cancel`),
    resumeRun: (id) => runAnswer('POST', `/v1/runs/${enc(id)}/resume`),
    runEvents: (id, q = {}) => stream('GET', `/v1/runs/${enc(id)}/events${q.after !== undefined ? `?after=${q.after}` : ''}`, undefined,
      q.lastEventId !== undefined ? { 'last-event-id': q.lastEventId } : {}, q.signal),
    openapi: () => json<Record<string, unknown>>('GET', '/v1/openapi.json'),
  };
}
