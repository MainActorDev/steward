/** steward serve — caller authentication (plan D3, D9, D17, §12b; `contracts/serve/v1/README.md`).
 *
 *  - `none`: one principal `local`; only allowed on a loopback bind (checked in ./config.ts, `SERVE_OPEN_BIND`).
 *  - `static`: one key from `STEWARD_SERVE_KEY`, compared as SHA-256 digests in constant time; principal `static`.
 *  - `console`: each presented serve key is checked with the released `POST /v1/serve/authorize`, sent with the serve
 *    process's OWN ingest key. Cache rules of the v1 contract: `active: true` ≤ 60 s, `active: false` ≤ 5 s, keyed by
 *    the SHA-256 of the presented key (never the key), no 4xx/503 answer cached as about the key, single-flight per
 *    key hash, a 10,000-entry LRU. Identity fails CLOSED (an unknown key while the Console is unreachable answers
 *    `503 AUTH_UNAVAILABLE`); a cached active key keeps working during an OUTAGE (no answer, timeout, 5xx, 429) for at
 *    most `staleIfErrorS` past its 60 s (RFC 5861 stale-if-error; D17), so the worst-case revocation delay during an
 *    outage is 60 s + that window. A 401/403 is about this process's OWN key (misconfigured or revoked), not an
 *    outage: no stale answer, callers get `503 SERVE_CONSOLE_AUTH`, and `ready()` is false until a good answer.
 *    `ready()` is also false until the first readable answer, so `/readyz` holds traffic off a process that has never
 *    reached its Console. Other 4xx (about the request) refuse without stale answers.
 *
 *  Console 0.9.0 (steward serve S4, plan §6.5): an active answer carries the key's own `keyBudget` (with `refusedUntil`
 *  while hard) and `limits`. Serve FAILS CLOSED without them (owner ruling, S4): an active answer that lacks either or
 *  carries an unreadable one (an older or mismatched Console) is never cached and never runs; the request answers
 *  `503 SERVE_CONSOLE_INCOMPATIBLE` ("requires Console 0.9.0 or newer"), `ready()` is false until a full answer, and
 *  the reason is logged at most once a minute. A key never runs without its budget.
 *
 *  Neither key is ever logged: log lines carry status codes and reason classes only. */

import { createHash, timingSafeEqual } from 'node:crypto';
import { parseBudgetBlock, type BudgetBlock } from '../console/budget.ts';
import { ServeStartupError, type ServeAuthMode } from './config.ts';

/** who is calling: `local` (mode none), `static`, or `key:<keyId>` for a Console serve key (D9) */
export interface Principal {
  id: string;
  keyId?: string;
  projectId?: string;
  /** the project budget block from the authorize answer (fail-open input for admission, D16) */
  budget?: BudgetBlock;
  /** epoch ms the authorize answer carrying `budget` and `keyBudget` came back (admission compares it with the
   *  exporter's budget guard: the newer project state wins) */
  budgetAt?: number;
  /** S4: the serve key's own month block (`refusedUntil` while hard); admission refuses on `hard` (D16) */
  keyBudget?: KeyBudgetBlock;
  /** S4: the limits set on the serve key in the Console (absent field = serve's per-caller value applies) */
  limits?: KeyLimits;
}

/** the key's budget block: the project block's fields, plus `refusedUntil` (ISO) while `state` is `hard` */
export type KeyBudgetBlock = BudgetBlock & { refusedUntil?: string };
export interface KeyLimits { runsPerMinute?: number; concurrentRuns?: number }

/** a readable `keyBudget` (a hard one must name `refusedUntil`), or null */
export function parseKeyBudget(v: unknown): KeyBudgetBlock | null {
  const b = parseBudgetBlock(v);
  if (b === null) return null;
  if (b.state !== 'hard') return b;
  const r = (v as Record<string, unknown>)['refusedUntil'];
  return typeof r === 'string' && !Number.isNaN(Date.parse(r)) ? { ...b, refusedUntil: r } : null;
}

const LIMIT_NAMES = new Set(['runsPerMinute', 'concurrentRuns']);
/** readable `limits`: an object of known limits, each a whole number ≥ 1 (`{}` = none set), or null */
export function parseKeyLimits(v: unknown): KeyLimits | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: KeyLimits = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (!LIMIT_NAMES.has(k) || typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null;
    out[k as keyof KeyLimits] = n;
  }
  return out;
}

export type AuthResult =
  | { ok: true; principal: Principal }
  | { ok: false; status: 401; code: 'UNAUTHENTICATED' }
  | { ok: false; status: 503; code: 'AUTH_UNAVAILABLE' | 'SERVE_CONSOLE_AUTH' | 'SERVE_CONSOLE_PROJECT_MISMATCH' | 'SERVE_CONSOLE_INCOMPATIBLE'; retryAfterS: number };

export interface Authenticator {
  readonly mode: ServeAuthMode;
  /** the raw `Authorization` header value */
  authenticate(authorization: string | undefined): Promise<AuthResult>;
  /** `/readyz`: false while keys can't be checked for a reason an operator must fix (Console mode only) */
  ready(): boolean;
}

const UNAUTH = Object.freeze({ ok: false, status: 401, code: 'UNAUTHENTICATED' } as const);

/** `Bearer <token>` (scheme case-insensitive, one token), else null */
export function bearerOf(header: string | undefined): string | null {
  if (header === undefined) return null;
  const m = /^Bearer ([^\s]+)$/i.exec(header);
  return m?.[1] ?? null;
}

const sha256 = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

export function noneAuth(): Authenticator {
  const principal: Principal = Object.freeze({ id: 'local' });
  return { mode: 'none', ready: () => true, authenticate: async () => ({ ok: true, principal: { ...principal } }) };
}

export function staticAuth(key: string): Authenticator {
  const want = sha256(key);
  return {
    mode: 'static',
    ready: () => true,
    authenticate: async (header) => {
      const token = bearerOf(header);
      if (token === null) return UNAUTH;
      return timingSafeEqual(sha256(token), want) ? { ok: true, principal: { id: 'static' } } : UNAUTH;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Console serve keys

export const AUTH_ACTIVE_TTL_MS = 60_000;
export const AUTH_INACTIVE_TTL_MS = 5_000;
export const AUTH_CACHE_MAX = 10_000;
export const AUTH_TIMEOUT_MS = 5_000;
/** the contract's body bound is 1,024 bytes; `{"key":""}` takes 10 of them */
export const AUTH_KEY_MAX_BYTES = 1_000;
const DEFAULT_RETRY_AFTER_S = 5;
const KEY_ID_RE = /^[0-9a-f]{16}$/;
const LOG_SPACING_MS = 60_000;
/** `SERVE_CONSOLE_AUTH`: the operator must fix the key, so callers back off longer than for an outage */
export const CONSOLE_AUTH_RETRY_AFTER_S = 30;
/** a well-formed key that can never be live (all-zero id): the startup probe asks about it */
const PROBE_KEY = `stw_0000000000000000_${'A'.repeat(43)}`;

export interface ConsoleAuthOptions {
  /** the Console base URL (`STEWARD_CONSOLE_URL`) */
  url: string;
  /** the serve process's own ingest key (`STEWARD_CONSOLE_KEY`) */
  key: string;
  /** D17: seconds a cached active key keeps working past its 60 s while the Console errors (0–3,600) */
  staleIfErrorS: number;
  /** `STEWARD_CONSOLE_PROJECT`: an answer for another project is refused (spend would be billed to the wrong project) */
  projectId?: string;
  timeoutMs?: number;
  cacheMax?: number;
  log?: (line: string) => void;
  /** test seams */
  now?: () => number;
  fetchImpl?: typeof fetch;
  beforeFetch?: () => Promise<void>;
}

interface CacheEntry {
  active: boolean;
  principal: Principal | null;
  freshUntil: number;
  /** active only: the stale-if-error bound, inclusive like `freshUntil` (review L4; RFC 5861 "up to N seconds") */
  staleUntil: number;
}

export interface ConsoleAuthenticator extends Authenticator {
  /** startup check: `SERVE_CONSOLE_TOO_OLD` on a 404 (no authorize route), `SERVE_CONFIG_INVALID` when the Console
   *  refuses this process's own key; an unreachable Console only logs (requests then answer 503 until it is back) */
  probe(): Promise<{ reachable: boolean }>;
  /** the cache's keys (SHA-256 hex), for tests and stats */
  cacheKeys(): string[];
}

type Asked =
  | { kind: 'active'; principal: Principal }
  | { kind: 'incompatible'; projectId: string }
  | { kind: 'inactive' }
  | { kind: 'error'; reason: string; status: number | null; retryAfterS: number };

export function consoleAuth(o: ConsoleAuthOptions): ConsoleAuthenticator {
  const now = o.now ?? Date.now;
  const fetchImpl = o.fetchImpl ?? fetch;
  const timeoutMs = o.timeoutMs ?? AUTH_TIMEOUT_MS;
  const cacheMax = o.cacheMax ?? AUTH_CACHE_MAX;
  const staleMs = o.staleIfErrorS * 1_000;
  const endpoint = `${o.url.replace(/\/+$/, '')}/v1/serve/authorize`;
  const cache = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<Asked>>();
  const lastLog = new Map<string, number>();
  /** a readable 200 has come back since start (the Console is reachable and accepts this process's key) */
  let contacted = false;
  /** the last error was a 401/403 about this process's own key */
  let refused = false;
  /** the last active answer named another project than `projectId` */
  let mismatched = false;
  /** S4: the last active answer had no readable `keyBudget` / `limits` (a Console before 0.9.0) */
  let incompatible = false;
  const log = (reason: string, line: string): void => {
    if (!o.log) return;
    const t = now();
    const prev = lastLog.get(reason);
    if (prev !== undefined && t - prev < LOG_SPACING_MS) return;
    lastLog.set(reason, t);
    o.log(line);
  };

  const touch = (h: string, e: CacheEntry): void => {
    cache.delete(h);
    cache.set(h, e);
    while (cache.size > cacheMax) {
      const oldest = cache.keys().next();
      if (oldest.done === true) break;
      cache.delete(oldest.value);
    }
  };

  async function ask(presented: string): Promise<Asked> {
    if (o.beforeFetch) await o.beforeFetch();
    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${o.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ key: presented }),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
      return { kind: 'error', reason: timedOut ? 'timeout' : 'network', status: null, retryAfterS: DEFAULT_RETRY_AFTER_S };
    }
    let body: unknown = null;
    try { body = await res.json(); } catch { body = null; }
    if (res.status !== 200) {
      const ra = Number(res.headers.get('retry-after'));
      const retryAfterS = Number.isInteger(ra) && ra >= 1 ? Math.min(ra, 3_600) : DEFAULT_RETRY_AFTER_S;
      const code = body !== null && typeof body === 'object' && typeof (body as Record<string, unknown>)['code'] === 'string'
        ? String((body as Record<string, unknown>)['code']).replace(/[^A-Z0-9_]/g, '').slice(0, 64) : '';
      return { kind: 'error', reason: `${res.status}${code === '' ? '' : ` ${code}`}`, status: res.status, retryAfterS };
    }
    if (body === null || typeof body !== 'object') return { kind: 'error', reason: 'unreadable answer', status: 200, retryAfterS: DEFAULT_RETRY_AFTER_S };
    const b = body as Record<string, unknown>;
    if (b['active'] === false) return { kind: 'inactive' };
    if (b['active'] !== true || typeof b['keyId'] !== 'string' || !KEY_ID_RE.test(b['keyId'])
      || typeof b['projectId'] !== 'string' || b['projectId'] === '') {
      return { kind: 'error', reason: 'unreadable answer', status: 200, retryAfterS: DEFAULT_RETRY_AFTER_S };
    }
    const budget = parseBudgetBlock(b['budget']);
    const keyBudget = parseKeyBudget(b['keyBudget']);
    const limits = parseKeyLimits(b['limits']);
    // S4 (owner ruling): never run a key without its own budget and limits
    if (keyBudget === null || limits === null) return { kind: 'incompatible', projectId: b['projectId'] };
    return {
      kind: 'active',
      principal: {
        id: `key:${b['keyId']}`, keyId: b['keyId'], projectId: b['projectId'], ...(budget !== null ? { budget } : {}),
        budgetAt: now(), keyBudget, limits,
      },
    };
  }

  function explain(a: Extract<Asked, { kind: 'error' }>): void {
    const why = a.status === 401 || a.status === 403
      ? `the Console refused this process's own STEWARD_CONSOLE_KEY (${a.reason}); every serve-key check answers 503 SERVE_CONSOLE_AUTH and /readyz reports not ready until it is fixed`
      : isOutage(a)
        ? `Console authorize failed (${a.reason}); unknown keys are refused, cached keys keep working for ${o.staleIfErrorS} s`
        : `Console authorize refused the request (${a.reason}); keys are refused until it answers`;
    log(a.reason, `serve: ${why}`);
  }

  return {
    mode: 'console',
    cacheKeys: () => [...cache.keys()],

    async authenticate(header) {
      const token = bearerOf(header);
      if (token === null || Buffer.byteLength(token, 'utf8') > AUTH_KEY_MAX_BYTES) return UNAUTH;
      const h = sha256(token).toString('hex');
      const t = now();
      const hit = cache.get(h);
      if (hit && t <= hit.freshUntil) {
        touch(h, hit);
        return hit.active && hit.principal ? { ok: true, principal: { ...hit.principal } } : UNAUTH;
      }
      let p = inflight.get(h);
      if (!p) {
        p = ask(token).finally(() => { inflight.delete(h); });
        inflight.set(h, p);
      }
      const a = await p;
      const at = now();
      if (a.kind !== 'error') { contacted = true; refused = false; }
      const answeredProject = a.kind === 'active' ? a.principal.projectId : a.kind === 'incompatible' ? a.projectId : undefined;
      if (answeredProject !== undefined && o.projectId !== undefined && answeredProject !== o.projectId) {
        // a misconfiguration (STEWARD_CONSOLE_PROJECT is not the ingest key's project): never cache, never serve
        mismatched = true;
        log('project mismatch', 'serve: SERVE_CONSOLE_PROJECT_MISMATCH: the Console answered a serve key for another project than STEWARD_CONSOLE_PROJECT; serve-key requests answer 503 and /readyz reports not ready until it is fixed');
        return { ok: false, status: 503, code: 'SERVE_CONSOLE_PROJECT_MISMATCH', retryAfterS: CONSOLE_AUTH_RETRY_AFTER_S };
      }
      if (a.kind === 'incompatible') {
        mismatched = false;
        incompatible = true;
        log('incompatible', 'serve: SERVE_CONSOLE_INCOMPATIBLE: serve keys need Console 0.9.0 or newer (the authorize answer carries no readable keyBudget and limits); serve-key requests answer 503 and /readyz reports not ready until the Console is upgraded');
        return { ok: false, status: 503, code: 'SERVE_CONSOLE_INCOMPATIBLE', retryAfterS: CONSOLE_AUTH_RETRY_AFTER_S };
      }
      if (a.kind === 'active') {
        mismatched = false;
        incompatible = false;
        const e: CacheEntry = { active: true, principal: a.principal, freshUntil: at + AUTH_ACTIVE_TTL_MS, staleUntil: at + AUTH_ACTIVE_TTL_MS + staleMs };
        touch(h, e);
        return { ok: true, principal: { ...a.principal } };
      }
      if (a.kind === 'inactive') {
        touch(h, { active: false, principal: null, freshUntil: at + AUTH_INACTIVE_TTL_MS, staleUntil: at + AUTH_INACTIVE_TTL_MS });
        return UNAUTH;
      }
      explain(a);
      if (a.status === 401 || a.status === 403) {
        // about this process's OWN key: a misconfiguration or a revoked ingest key, not an outage; never serve stale
        refused = true;
        return { ok: false, status: 503, code: 'SERVE_CONSOLE_AUTH', retryAfterS: CONSOLE_AUTH_RETRY_AFTER_S };
      }
      const known = cache.get(h);
      if (isOutage(a) && known && known.active && known.principal && at <= known.staleUntil) return { ok: true, principal: { ...known.principal } };
      return { ok: false, status: 503, code: 'AUTH_UNAVAILABLE', retryAfterS: a.retryAfterS };
    },

    ready: () => contacted && !refused && !mismatched && !incompatible,

    async probe() {
      const a = await ask(PROBE_KEY);
      if (a.kind !== 'error') { contacted = true; refused = false; return { reachable: true }; }
      if (a.status === 404) {
        throw new ServeStartupError('SERVE_CONSOLE_TOO_OLD', 'STEWARD_CONSOLE_URL: this Console has no POST /v1/serve/authorize (serve keys need Console 0.7.0 or later)');
      }
      if (a.status === 401 || a.status === 403) {
        throw new ServeStartupError('SERVE_CONFIG_INVALID', `STEWARD_CONSOLE_KEY: the Console refused this process's key (${a.reason}); use an ingest key of the project`);
      }
      log(`probe ${a.reason}`, `serve: could not reach the Console at startup (${a.reason}); serve-key checks answer 503 and /readyz reports not ready until it is reachable`);
      return { reachable: false };
    },
  };
}

/** stale-if-error covers outages only: no answer (network, timeout), 5xx, 429, or an unreadable 200 */
function isOutage(a: { status: number | null }): boolean {
  return a.status === null || a.status === 200 || a.status === 429 || a.status >= 500;
}
