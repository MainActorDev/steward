/** One webhook HTTP attempt (phase-5 plan D9, R2, R8, p3b, p9): `node:https` with an explicit
 *  `https.Agent({ keepAlive: false })` (so `NODE_USE_ENV_PROXY`/`HTTPS_PROXY` cannot route around the pin), a `lookup`
 *  that returns the address checked by `resolveChecked` (pinned against DNS rebinding; TLS still verifies the URL's
 *  host name), no redirect following, and a TOTAL deadline `AbortSignal.timeout(deadlineMs)` covering DNS, connect,
 *  TLS, headers and the body read (the idle `timeout` option lets a drip receiver hold the request open). The response
 *  body is read up to 4 KiB and dropped, never stored. Errors become a fixed `error_class` (§15). */

import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { GuardError, resolveChecked, systemResolver, type Resolver } from './ssrf.ts';

export type ErrorClass = 'dns' | 'blocked_address' | 'tls' | 'timeout' | 'http_4xx' | 'http_5xx' | 'redirect' | 'gone' | 'connect';

export interface AttemptResult { status: number | null; errorClass: ErrorClass | null }

export interface SendDeps {
  resolver?: Resolver;
  /** test seam: which resolved addresses may be used (default `addressAllowed`) */
  allow?: (addr: string) => boolean;
  /** test seam: extra trusted CA for a local TLS receiver */
  ca?: string | Buffer;
  deadlineMs?: number;
}

export const DEADLINE_MS = 5_000;
const BODY_CAP = 4 * 1024;

export async function sendAttempt(url: URL, headers: Record<string, string>, body: string, deps: SendDeps = {}): Promise<AttemptResult> {
  const signal = AbortSignal.timeout(deps.deadlineMs ?? DEADLINE_MS);
  let pinned;
  try {
    pinned = await Promise.race([
      resolveChecked(url.hostname.replace(/^\[|\]$/g, ''), deps.resolver ?? systemResolver, deps.allow),
      new Promise<never>((_, rej) => signal.addEventListener('abort', () => rej(new Error('timeout')), { once: true })),
    ]);
  } catch (err) {
    if (err instanceof GuardError) return { status: null, errorClass: err.reason };
    return { status: null, errorClass: 'timeout' };
  }
  const lookup: LookupFunction = (_host, opts, cb) => {
    if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: pinned.address, family: pinned.family }]);
    else cb(null, pinned.address, pinned.family);
  };
  const agent = new https.Agent({ keepAlive: false });
  return new Promise<AttemptResult>((resolve) => {
    let done = false;
    const finish = (r: AttemptResult): void => { if (!done) { done = true; agent.destroy(); resolve(r); } };
    const req = https.request({
      protocol: 'https:', hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || 443, path: `${url.pathname}${url.search}`,
      method: 'POST', agent, lookup, signal,
      headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), 'user-agent': 'steward-console-webhooks', ...headers },
      ...(deps.ca ? { ca: deps.ca } : {}),
    }, (res) => {
      const status = res.statusCode ?? 0;
      let read = 0;
      res.on('data', (chunk: Buffer) => { read += chunk.length; if (read > BODY_CAP) res.destroy(); });
      const end = (): void => finish({ status, errorClass: classify(status) });
      res.on('end', end);
      res.on('close', end);
      res.on('error', () => finish({ status: null, errorClass: signal.aborted ? 'timeout' : 'connect' }));
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (signal.aborted || err.name === 'AbortError') return finish({ status: null, errorClass: 'timeout' });
      const code = String(err.code ?? '');
      finish({ status: null, errorClass: /CERT|TLS|SSL|SELF_SIGNED|ALTNAME|DEPTH_ZERO|UNABLE_TO_VERIFY|EPROTO/.test(code) ? 'tls' : code === 'ENOTFOUND' ? 'dns' : 'connect' });
    });
    req.end(body);
  });
}

function classify(status: number): ErrorClass | null {
  if (status >= 200 && status < 300) return null;
  if (status === 410) return 'gone';
  if (status >= 300 && status < 400) return 'redirect';
  if (status >= 500) return 'http_5xx';
  return 'http_4xx';
}

/** D10: 429, 5xx, timeouts and connection failures retry; 410, other 4xx, 3xx, TLS and guard refusals do not */
export function retryable(r: AttemptResult): boolean {
  if (r.errorClass === null) return false;
  if (r.status === 429) return true;
  return r.errorClass === 'http_5xx' || r.errorClass === 'timeout' || r.errorClass === 'connect' || r.errorClass === 'dns';
}
