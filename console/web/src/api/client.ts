/** The API client (phase-3 plan §10.3): `fetch` with the session cookie (same origin), JSON with
 *  `content-type: application/json` on every write (CSRF passes only for JSON, `src/http/csrf.ts`), problem JSON parsed
 *  into `ApiProblem` (incl. `requestId` and `Retry-After`), and a 401 on any call → `/login?next=…&expired=1`. */

import { noteServerDate } from '../lib/serverClock';

export interface ProblemJson { type?: string; title?: string; status: number; code: string; detail?: string; requestId?: string }

export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string | null;
  readonly requestId: string | null;
  /** seconds from `Retry-After` (429, 503) */
  readonly retryAfter: number | null;
  /** the whole problem body (a route's extra fields, e.g. a 409's `state`, `decidedBy`, `decidedAt`) */
  readonly body: Record<string, unknown>;
  constructor(p: { status: number; code: string; detail?: string | null; requestId?: string | null; retryAfter?: number | null; body?: Record<string, unknown> }) {
    super(p.detail ?? p.code);
    this.name = 'ApiProblem';
    this.status = p.status;
    this.code = p.code;
    this.detail = p.detail ?? null;
    this.requestId = p.requestId ?? null;
    this.retryAfter = p.retryAfter ?? null;
    this.body = p.body ?? {};
  }
}

/** called once per 401 on a call that expects a session (default: go to the sign-in page, see `setUnauthorizedHandler`) */
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void { onUnauthorized = fn; }
/** the live stream said the session is gone (401 or `bye` `signed-out`): same as a 401 on a call */
export function notifyUnauthorized(): void { onUnauthorized?.(); }

/** `Retry-After` in whole seconds (delta-seconds or an HTTP date), null when absent or unreadable */
export function parseRetryAfter(v: string | null, now = Date.now()): number | null {
  if (!v) return null;
  if (/^\d+$/.test(v.trim())) return Number(v.trim());
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - now) / 1000));
}

export async function toProblem(res: Response): Promise<ApiProblem> {
  let body: Partial<ProblemJson> = {};
  try { body = (await res.json()) as Partial<ProblemJson>; } catch { /* not JSON (a proxy page) */ }
  return new ApiProblem({
    status: res.status,
    code: typeof body.code === 'string' ? body.code : res.status >= 500 ? 'INTERNAL' : 'INVALID_REQUEST',
    detail: typeof body.detail === 'string' ? body.detail : null,
    requestId: typeof body.requestId === 'string' ? body.requestId : res.headers.get('x-request-id'),
    retryAfter: parseRetryAfter(res.headers.get('retry-after')),
    body: body as Record<string, unknown>,
  });
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** false: a 401 is the answer itself (sign-in, `me` on first load), not an expired session */
  sessionExpected?: boolean;
  signal?: AbortSignal;
  /** 8.3: conditional-write headers (`If-Match: "<etag>"`) */
  headers?: Record<string, string>;
  /** 9.4: a file sent as it is (the price import's LiteLLM JSON), with the JSON content type the CSRF check needs */
  rawBody?: Blob;
}

export async function api<T>(path: string, o: RequestOptions = {}): Promise<T> {
  const method = o.method ?? 'GET';
  const write = method !== 'GET';
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { ...(write ? { 'content-type': 'application/json', accept: 'application/json' } : { accept: 'application/json' }), ...o.headers },
    // every write sends a JSON body (the server's CSRF check needs application/json; `{}` for bodyless actions)
    ...(write ? { body: o.rawBody ?? JSON.stringify(o.body ?? {}) } : {}),
    ...(o.signal ? { signal: o.signal } : {}),
  });
  noteServerDate(res.headers?.get('date') ?? null); // the server's clock for answers without a `now` (D24)
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    const p = await toProblem(res);
    if (p.status === 401 && o.sessionExpected !== false) onUnauthorized?.();
    throw p;
  }
  return (await res.json()) as T;
}

/** the sign-in URL for the page the person was on (`expired` adds the "You were signed out" callout) */
export function loginUrl(next: string, expired: boolean): string {
  const q = new URLSearchParams();
  if (next && next !== '/' && !next.startsWith('/login')) q.set('next', next);
  if (expired) q.set('expired', '1');
  const s = q.toString();
  return `/login${s ? `?${s}` : ''}`;
}

/** only same-app paths are followed after sign-in (no open redirect through `next`) */
export function safeNext(next: unknown): string {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}
