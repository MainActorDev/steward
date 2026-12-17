/** CSRF (design §Accounts; OWASP Fetch Metadata with its Origin fallback): a state-changing `/api` request passes only
 *  as `application/json` AND with `Sec-Fetch-Site: same-origin`, or, when that header is absent, with `Origin` equal to
 *  the configured public origin. Everything else is 403 CSRF (`none`, `same-site`, `cross-site` included). */

import type { IncomingHttpHeaders } from 'node:http';
import { HttpProblem } from './problem.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isStateChanging(method: string): boolean { return !SAFE.has(method.toUpperCase()); }

export function checkCsrf(method: string, headers: IncomingHttpHeaders, publicOrigin: string): void {
  if (!isStateChanging(method)) return;
  const type = (headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') throw new HttpProblem(403, 'CSRF', 'state-changing requests must be application/json');
  const site = headers['sec-fetch-site'];
  if (site !== undefined) {
    if (site !== 'same-origin') throw new HttpProblem(403, 'CSRF', 'cross-origin request refused (Sec-Fetch-Site)');
    return;
  }
  if (headers.origin !== publicOrigin) throw new HttpProblem(403, 'CSRF', 'cross-origin request refused (Origin does not match STEWARD_CONSOLE_PUBLIC_URL)');
}
