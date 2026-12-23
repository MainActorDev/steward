/** Console agent loader (Console stage 7.1, plan 20261223T041615Z-butler-console-v1-phase-7, §6.2, §8, D1, D11–D13).
 *
 *  Reads the version an alias points at from the Console (`GET {url}/v1/agents/{agentId}/aliases/{alias}`, project key)
 *  and hands it out as ONE deep-frozen snapshot that holds the config and its `agentRef` together, so a run's prompt and
 *  its stamped `agent.version` always come from one read (V1). The loader does not apply the config: the app passes
 *  `systemPrompt`, picks `model`, filters its tools with `allowTools` and reads `params`.
 *  - `ready()`: one read (5 s). No usable answer → the app's `fallback` (version `"fallback"`), else `AgentLoadError`
 *    (D11). `current()` is `null` before that.
 *  - After `ready()` a refresh every `refreshMs` (default 60 s, clamped to [15 s, 2³¹−1 ms], ±10 % jitter, `unref`)
 *    with `If-None-Match`: 304 keeps the same object; a valid 200 replaces it; anything else (network, timeout, 5xx,
 *    429 with `Retry-After`, 401/403/404, an invalid answer) keeps the last snapshot and logs once per class (D12).
 *  - Never logs the key or the config. Only memory: no cache file (OQ2 (a)). No create-version API (OQ1 (a)).
 *  - Off means off: without a loader nothing here runs; the exporter never creates one. */

import type { AgentRef } from '../telemetry/events.ts';
import { clampMs, MAX_TIMER_MS } from '../telemetry/hooks.ts';

/** D1: the fixed shape of a version's config */
export interface AgentConfig {
  readonly systemPrompt: string;
  readonly model: string;
  /** the allow-list of tool names */
  readonly tools: readonly string[];
  /** flat: string, finite number, boolean or null values */
  readonly params: Readonly<Record<string, string | number | boolean | null>>;
}

export interface AgentSnapshot {
  readonly agentId: string;
  readonly alias: string;
  /** the version number as a decimal string (`"7"`), or `"fallback"` */
  readonly version: string;
  readonly config: AgentConfig;
  /** `{ id: agentId, version }` of this same config: pass it as `runLoop(…, { trace: { agent: snap.agentRef } })` */
  readonly agentRef: Readonly<Required<AgentRef>>;
  readonly source: 'console' | 'fallback';
  /** epoch ms when this snapshot was made */
  readonly loadedAt: number;
}

/** why `ready()` found no version (D11) */
export type AgentLoadErrorCode = 'UNREACHABLE' | 'ALIAS_NOT_FOUND' | 'AGENT_NOT_FOUND' | 'KEY_INVALID' | 'AGENTS_UNSUPPORTED' | 'INVALID_ANSWER';
/** the class of a failed read, as counted in `stats().errors` and logged once per outage. `SERVER_ERROR` (5xx) and
 *  `RATE_LIMITED` (429) surface from `ready()` as `UNREACHABLE` (no answer was given). */
export type AgentErrorClass = AgentLoadErrorCode | 'SERVER_ERROR' | 'RATE_LIMITED';

export class AgentLoadError extends Error {
  override readonly name = 'AgentLoadError';
  constructor(
    readonly code: AgentLoadErrorCode,
    /** the HTTP status of the answer, or null when none came (network error, timeout) */
    readonly status: number | null,
    readonly agentId: string,
    readonly alias: string,
  ) {
    super(`agent loader ${agentId}@${alias}: no version loaded (${code}${status !== null ? `, HTTP ${status}` : ''})`);
  }
}

export interface AgentLoaderOptions {
  /** the Console base URL (`https://console.example.com`, optionally with a path prefix); not the `/v1/events` URL */
  url: string;
  /** a project key (ingest scope) */
  key: string;
  /** `^[a-z0-9][a-z0-9._-]{0,127}$` */
  agentId: string;
  /** `^[a-z][a-z0-9-]{0,31}$` */
  alias: string;
  /** used by `ready()` when the Console gives no usable answer (D11); validated like an answer */
  fallback?: AgentConfig;
  /** refresh period in ms (default 60,000; clamped to [15,000, 2³¹−1]; a non-finite value throws) */
  refreshMs?: number;
  /** tests and custom transports */
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** jitter source, [0, 1) */
  random?: () => number;
  /** one line per event worth a person's attention (default `console.warn`); never the key or the config */
  log?: (line: string) => void;
}

export interface AgentLoaderStats {
  /** 200 answers that passed validation */
  loads: number;
  /** 304 answers */
  notModified: number;
  /** failed reads by class */
  errors: Record<AgentErrorClass, number>;
  /** epoch ms of the last 200/304; null = never */
  lastOkAt: number | null;
  /** where `current()` comes from */
  source: 'none' | 'console' | 'fallback';
}

export interface AgentLoader {
  /** the first snapshot: one read, then the fallback, else rejects with `AgentLoadError` (D11) */
  ready(): Promise<AgentSnapshot>;
  /** the cached snapshot (deep-frozen; take it ONCE per run), or null before `ready()` resolved */
  current(): AgentSnapshot | null;
  stats(): AgentLoaderStats;
  /** stops the refresh timer and aborts a read in flight; `ready()` after (or during) it rejects; `current()` keeps
   *  the last snapshot, so runs already started finish as they began */
  close(): Promise<void>;
}

export const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const AGENT_ALIAS_RE = /^[a-z][a-z0-9-]{0,31}$/;
export const AGENT_REFRESH_DEFAULT_MS = 60_000;
export const AGENT_REFRESH_MIN_MS = 15_000;
export const AGENT_REQUEST_TIMEOUT_MS = 5_000;
/** a `Retry-After` longer than this is read as this (a broken header must not stop refreshes for weeks) */
export const AGENT_RETRY_AFTER_MAX_MS = 3_600_000;
/** answers larger than this are refused unread (a valid answer is ≤ 64 KiB of config plus a small envelope) */
export const AGENT_ANSWER_MAX_BYTES = 262_144;
/** D1 limits */
export const AGENT_LIMITS = Object.freeze({
  systemPromptBytes: 32_768, modelChars: 200, tools: 128, toolChars: 128, paramsBytes: 4_096, paramKeyChars: 64, paramStringChars: 1_000, configBytes: 65_536,
});

const CONFIG_KEYS = ['systemPrompt', 'model', 'tools', 'params'] as const;
const ZERO_ERRORS: Record<AgentErrorClass, number> = Object.freeze({
  UNREACHABLE: 0, SERVER_ERROR: 0, RATE_LIMITED: 0, KEY_INVALID: 0, AGENT_NOT_FOUND: 0, ALIAS_NOT_FOUND: 0, AGENTS_UNSUPPORTED: 0, INVALID_ANSWER: 0,
});

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');
/** lengths other than byte limits count code points (as the note limit, D1) */
const chars = (s: string): number => { let n = 0; for (const _ of s) n += 1; return n; };
/** U+0000 and lone surrogates are refused (D1; the server never stores them) */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
const cleanText = (s: string): boolean => !LONE_SURROGATE.test(s) && !s.includes('\u0000');
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** D1: a config of exactly the four keys within the limits → a fresh deep-frozen copy; anything else → null */
export function parseAgentConfig(v: unknown): AgentConfig | null {
  if (!isPlainObject(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== CONFIG_KEYS.length || !CONFIG_KEYS.every((k) => Object.hasOwn(v, k))) return null;
  const { systemPrompt, model, tools, params } = v as Record<(typeof CONFIG_KEYS)[number], unknown>;
  if (typeof systemPrompt !== 'string' || !cleanText(systemPrompt) || bytes(systemPrompt) > AGENT_LIMITS.systemPromptBytes) return null;
  if (typeof model !== 'string' || !cleanText(model) || model.length === 0 || chars(model) > AGENT_LIMITS.modelChars) return null;
  if (!Array.isArray(tools) || tools.length > AGENT_LIMITS.tools) return null;
  const seen = new Set<string>();
  for (const t of tools as unknown[]) {
    if (typeof t !== 'string' || t.length === 0 || !cleanText(t) || chars(t) > AGENT_LIMITS.toolChars || seen.has(t)) return null;
    seen.add(t);
  }
  if (!isPlainObject(params)) return null;
  const entries: Array<[string, string | number | boolean | null]> = [];
  for (const k of Object.keys(params)) {
    const val = params[k];
    if (k.length === 0 || !cleanText(k) || chars(k) > AGENT_LIMITS.paramKeyChars) return null;
    if (typeof val === 'string') { if (!cleanText(val) || chars(val) > AGENT_LIMITS.paramStringChars) return null; }
    else if (typeof val === 'number') { if (!Number.isFinite(val)) return null; }
    else if (typeof val !== 'boolean' && val !== null) return null;
    entries.push([k, val as string | number | boolean | null]);
  }
  // Object.fromEntries defines own data properties: a `__proto__` key stays a key and never sets the prototype
  const p = Object.freeze(Object.fromEntries(entries)) as Readonly<Record<string, string | number | boolean | null>>;
  if (bytes(JSON.stringify(p)) > AGENT_LIMITS.paramsBytes) return null;
  const config: AgentConfig = Object.freeze({ systemPrompt, model, tools: Object.freeze([...(tools as string[])]), params: p });
  if (bytes(JSON.stringify(config)) > AGENT_LIMITS.configBytes) return null;
  return config;
}

/** keeps only the app's tools the snapshot allows (`config.tools`), in the app's order; a new array */
export function allowTools<T extends { readonly name: string }>(tools: readonly T[], snapshot: Pick<AgentSnapshot, 'config'>): T[] {
  const allowed = new Set(snapshot.config.tools);
  return tools.filter((t) => allowed.has(t.name));
}

/** the base URL as `…/` (so `new URL('v1/…', base)` keeps a path prefix); TypeError for any other shape */
function checkBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw new TypeError('agentLoader: url must be the Console base URL (a string)');
  let u: URL;
  try { u = new URL(raw); } catch { throw new TypeError('agentLoader: url must be the Console base URL, e.g. https://console.example.com'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new TypeError('agentLoader: url must be http or https');
  if (u.username !== '' || u.password !== '') throw new TypeError('agentLoader: url must not carry credentials (the key goes in `key`)');
  if (u.search !== '' || u.hash !== '') throw new TypeError('agentLoader: url must not carry a query or a fragment');
  const path = u.pathname.replace(/\/+$/, '');
  if (/\/v1(\/events)?$/.test(path)) throw new TypeError('agentLoader: url must be the Console base URL, not the /v1/events URL');
  u.pathname = `${path}/`;
  return u.href;
}

function checkOptions(o: AgentLoaderOptions): { base: string; refreshMs: number; fallback: AgentConfig | null } {
  if (o === null || typeof o !== 'object') throw new TypeError('agentLoader: options must be an object');
  const base = checkBaseUrl(o.url);
  if (typeof o.key !== 'string' || o.key.trim() === '') throw new TypeError('agentLoader: key must be a project key');
  if (typeof o.agentId !== 'string' || !AGENT_ID_RE.test(o.agentId)) throw new TypeError(`agentLoader: agentId must match ${AGENT_ID_RE}`);
  if (typeof o.alias !== 'string' || !AGENT_ALIAS_RE.test(o.alias)) throw new TypeError(`agentLoader: alias must match ${AGENT_ALIAS_RE}`);
  let refreshMs = AGENT_REFRESH_DEFAULT_MS;
  if (o.refreshMs !== undefined) {
    if (typeof o.refreshMs !== 'number' || !Number.isFinite(o.refreshMs)) throw new TypeError('agentLoader: refreshMs must be a finite number of ms');
    refreshMs = Math.min(Math.max(Math.floor(o.refreshMs), AGENT_REFRESH_MIN_MS), MAX_TIMER_MS);
  }
  let fallback: AgentConfig | null = null;
  if (o.fallback !== undefined) {
    fallback = parseAgentConfig(o.fallback);
    if (fallback === null) throw new TypeError('agentLoader: fallback must be { systemPrompt, model, tools, params } within the version limits');
  }
  for (const f of ['fetchImpl', 'now', 'random', 'log'] as const) {
    if (o[f] !== undefined && typeof o[f] !== 'function') throw new TypeError(`agentLoader: ${f} must be a function`);
  }
  return { base, refreshMs, fallback };
}

/** `Retry-After` in ms (delta-seconds or an HTTP date), or null */
function retryAfter(header: string | null, now: number): number | null {
  if (!header) return null;
  const h = header.trim();
  if (/^\d+$/.test(h)) return Math.min(Number(h) * 1000, AGENT_RETRY_AFTER_MAX_MS);
  const at = Date.parse(h);
  return Number.isNaN(at) ? null : Math.min(Math.max(0, at - now), AGENT_RETRY_AFTER_MAX_MS);
}

/** the body as text, or null when it is larger than `max` bytes (the read stops there) */
async function readCapped(res: Response, max: number): Promise<string | null> {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) { await res.body?.cancel().catch(() => undefined); return null; }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel().catch(() => undefined); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

const deepFreezeSnapshot = (s: Omit<AgentSnapshot, 'agentRef'> & { agentRef: Required<AgentRef> }): AgentSnapshot => {
  Object.freeze(s.agentRef);
  return Object.freeze(s);
};

type ReadResult =
  | { kind: 'ok'; version: number; config: AgentConfig; etag: string | null }
  | { kind: 'not-modified' }
  | { kind: 'error'; cls: AgentErrorClass; status: number | null; retryAfterMs: number | null };

/** the seams tests use (the refresh timer, the request timeout); not exported from the package root */
export interface AgentLoaderInternals {
  setTimer?: (fn: () => Promise<void>, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  requestTimeoutMs?: number;
}

export function agentLoader(opts: AgentLoaderOptions): AgentLoader {
  return createAgentLoader(opts, {});
}

export function createAgentLoader(opts: AgentLoaderOptions, internals: AgentLoaderInternals): AgentLoader {
  const { base, refreshMs, fallback } = checkOptions(opts);
  const { agentId, alias, key } = opts;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const userRandom = opts.random ?? Math.random;
  /** a jitter source outside [0, 1) (NaN, 7) would make the delay NaN → 0 ms and spin the refresh loop: use the middle */
  const random = (): number => { const r = userRandom(); return Number.isFinite(r) && r >= 0 && r < 1 ? r : 0.5; };
  const userLog = opts.log ?? ((line: string) => { console.warn(line); });
  /** the app's log must not break a refresh (the next one would never be armed) or reject `ready()` */
  const log = (line: string): void => { try { userLog(line); } catch { /* ignored */ } };
  const setTimer = internals.setTimer ?? ((fn: () => Promise<void>, ms: number): unknown => {
    const t = setTimeout(() => { void fn(); }, clampMs(ms));
    t.unref?.();
    return t;
  });
  const clearTimer = internals.clearTimer ?? ((h: unknown) => { clearTimeout(h as ReturnType<typeof setTimeout>); });
  const requestTimeoutMs = internals.requestTimeoutMs ?? AGENT_REQUEST_TIMEOUT_MS;
  const url = new URL(`v1/agents/${encodeURIComponent(agentId)}/aliases/${encodeURIComponent(alias)}`, base).href;
  const label = `${agentId}@${alias}`;

  let snap: AgentSnapshot | null = null;
  let etag: string | null = null;
  let readyP: Promise<AgentSnapshot> | null = null;
  let timer: unknown = null;
  let closed = false;
  const abort = new AbortController();
  const errors: Record<AgentErrorClass, number> = { ...ZERO_ERRORS };
  const st = { loads: 0, notModified: 0, lastOkAt: null as number | null };
  /** classes logged during the current outage; a good answer clears it */
  const logged = new Set<AgentErrorClass>();
  const logOnce = (cls: AgentErrorClass, line: string): void => {
    if (logged.has(cls)) return;
    logged.add(cls);
    log(line);
  };

  const make = (version: string, config: AgentConfig, source: AgentSnapshot['source']): AgentSnapshot =>
    deepFreezeSnapshot({ agentId, alias, version, config, agentRef: { id: agentId, version }, source, loadedAt: now() });

  /** one GET; never throws */
  const read = async (): Promise<ReadResult> => {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: { authorization: `Bearer ${key}`, accept: 'application/json', ...(etag !== null ? { 'if-none-match': etag } : {}) },
        signal: AbortSignal.any([AbortSignal.timeout(requestTimeoutMs), abort.signal]),
      });
    } catch {
      return { kind: 'error', cls: 'UNREACHABLE', status: null, retryAfterMs: null };
    }
    const status = res.status;
    const wait = retryAfter(res.headers.get('retry-after'), now());
    let text: string | null;
    try { text = await readCapped(res, AGENT_ANSWER_MAX_BYTES); } catch { return { kind: 'error', cls: 'UNREACHABLE', status: null, retryAfterMs: null }; }
    const err = (cls: AgentErrorClass): ReadResult => ({ kind: 'error', cls, status, retryAfterMs: wait });
    if (status === 304) return etag !== null ? { kind: 'not-modified' } : err('INVALID_ANSWER');
    if (status === 429) return err('RATE_LIMITED');
    if (status >= 500 && status <= 599) return err('SERVER_ERROR');
    if (status === 401 || status === 403) return err('KEY_INVALID');
    if (status === 404) {
      let code: unknown;
      try { code = text !== null ? (JSON.parse(text) as { code?: unknown } | null)?.code : undefined; } catch { code = undefined; }
      if (code === 'AGENT_NOT_FOUND' || code === 'ALIAS_NOT_FOUND') return err(code);
      // §6.5/D9: a Console without the route (0.4.0's catch-all `NOT_FOUND`), or anything that is not this route
      return err('AGENTS_UNSUPPORTED');
    }
    if (status !== 200 || text === null) return err('INVALID_ANSWER');
    let body: unknown;
    try { body = JSON.parse(text); } catch { return err('INVALID_ANSWER'); }
    if (!isPlainObject(body)) return err('INVALID_ANSWER');
    const version = body['version'];
    if (body['agentId'] !== agentId || body['alias'] !== alias || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return err('INVALID_ANSWER');
    const config = parseAgentConfig(body['config']);
    if (config === null) return err('INVALID_ANSWER');
    return { kind: 'ok', version, config, etag: res.headers.get('etag') };
  };

  const ok = (): void => { st.lastOkAt = now(); logged.clear(); };

  const arm = (afterMs: number | null): void => {
    if (closed) return;
    const jittered = refreshMs * (0.9 + 0.2 * random());
    const ms = Math.floor(Math.max(jittered, afterMs ?? 0));
    timer = setTimer(refresh, clampMs(ms));
  };

  /** one refresh (D12): replace on a valid 200, keep on everything else; then arm the next */
  async function refresh(): Promise<void> {
    timer = null;
    if (closed) return;
    const r = await read();
    if (closed) return;
    let after: number | null = null;
    if (r.kind === 'ok') {
      st.loads += 1; ok();
      etag = r.etag;
      const cur = snap;
      const same = cur !== null && cur.source === 'console' && cur.version === String(r.version) && JSON.stringify(cur.config) === JSON.stringify(r.config);
      if (!same) {
        if (cur !== null && cur.source === 'fallback') log(`steward agent loader ${label}: loaded version ${r.version} from the Console (was the fallback)`);
        snap = make(String(r.version), r.config, 'console');
      }
    } else if (r.kind === 'not-modified') {
      st.notModified += 1; ok();
    } else {
      errors[r.cls] += 1;
      after = r.retryAfterMs;
      const keeping = snap === null ? 'nothing loaded' : snap.source === 'fallback' ? 'keeping the fallback' : `keeping version ${snap.version}`;
      logOnce(r.cls, `steward agent loader ${label}: refresh failed (${r.cls}${r.status !== null ? `, HTTP ${r.status}` : ''}); ${keeping}`);
    }
    arm(after);
  }

  const closedError = (): Error => new Error(`steward agent loader ${label}: closed`);
  const first = async (): Promise<AgentSnapshot> => {
    if (closed) throw closedError();
    const r = await read();
    // close() during the first read: no snapshot, no fallback, no timer (the app is shutting down)
    if (closed) throw closedError();
    if (r.kind === 'ok') {
      st.loads += 1; ok();
      etag = r.etag;
      snap = make(String(r.version), r.config, 'console');
      arm(null);
      return snap;
    }
    // a 304 to a first read (no ETag sent) is an invalid answer; `read` already classed it
    const cls: AgentErrorClass = r.kind === 'error' ? r.cls : 'INVALID_ANSWER';
    const status = r.kind === 'error' ? r.status : 304;
    errors[cls] += 1;
    const code: AgentLoadErrorCode = cls === 'SERVER_ERROR' || cls === 'RATE_LIMITED' ? 'UNREACHABLE' : cls;
    if (fallback !== null) {
      logOnce(cls, `steward agent loader ${label}: no version from the Console (${cls}${status !== null ? `, HTTP ${status}` : ''}); using the fallback`);
      snap = make('fallback', fallback, 'fallback');
      arm(r.kind === 'error' ? r.retryAfterMs : null);
      return snap;
    }
    throw new AgentLoadError(code, status, agentId, alias);
  };

  return {
    ready(): Promise<AgentSnapshot> {
      if (readyP === null) {
        readyP = first();
        readyP.catch(() => { readyP = null; }); // a rejected start may be retried by calling ready() again
      }
      return readyP;
    },
    current: () => snap,
    stats: (): AgentLoaderStats => ({ ...st, errors: { ...errors }, source: snap === null ? 'none' : snap.source }),
    async close(): Promise<void> {
      closed = true;
      if (timer !== null) { clearTimer(timer); timer = null; }
      abort.abort();
    },
  };
}
