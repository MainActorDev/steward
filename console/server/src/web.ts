/** Serving the built web app (phase-3 plan P12, P13; stage 3.2). `@fastify/static` 11 serves `STEWARD_CONSOLE_WEB_DIR`
 *  (the `console/web` build) at `/` with `wildcard: false` (one route per file found at start) and no directory index;
 *  `/assets/*` (content-hashed by Vite) are `immutable` for a year, everything else `no-cache`. The not-found handler
 *  sends `index.html` (the SPA fallback) for a GET/HEAD that accepts HTML and is not under `/api`, `/v1`, `/otlp` or
 *  `/assets`; every other miss keeps the 404 problem JSON. The app shell and its assets carry the CSP and the two
 *  security headers (the server owns them, also for installs without Caddy). No `index.html` in the directory → one
 *  log line and the API only. */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';

export const CSP = "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";
export const WEB_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};
export const IMMUTABLE = 'public, max-age=31536000, immutable';
export const NO_CACHE = 'no-cache';

/** paths that never fall back to the app shell */
const NO_FALLBACK = /^\/(?:api|v1|otlp|assets)(?:\/|$|\?)/;

export function wantsShell(req: Pick<FastifyRequest, 'method' | 'url' | 'headers'>): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const path = req.url.split('?')[0]!;
  if (NO_FALLBACK.test(path)) return false;
  const accept = req.headers.accept;
  // a browser navigation asks for text/html; curl and friends send */* or nothing; a JSON-only client gets the 404 JSON
  return accept === undefined || accept === '' || /text\/html|\*\/\*/.test(accept);
}

export interface WebServing {
  /** true when the directory holds an index.html */
  enabled: boolean;
  /** sends the app shell when `wantsShell(req)`; returns false otherwise */
  fallback(req: FastifyRequest, reply: FastifyReply): boolean;
}

/** registers the static files of `dir` (when built) and returns the SPA fallback for the not-found handler */
export function webRoutes(app: FastifyInstance, dir: string | undefined, log: (msg: string) => void): WebServing {
  if (dir === undefined) return { enabled: false, fallback: () => false };
  const root = resolve(dir);
  if (!existsSync(join(root, 'index.html'))) {
    log(`the web app is not built (no index.html in ${root}): serving the API only`);
    return { enabled: false, fallback: () => false };
  }
  app.register(fastifyStatic, {
    root,
    prefix: '/',
    wildcard: false,
    index: false,
    // cache-control is ours (setHeaders): no `public, max-age=0` from the plugin
    cacheControl: false,
    // @fastify/static 11: the first argument is the reply (v10's res.setHeader would answer 500)
    setHeaders: (reply, path) => {
      const asset = path.startsWith(join(root, 'assets') + '/');
      reply.headers({ ...WEB_HEADERS, 'cache-control': asset ? IMMUTABLE : NO_CACHE });
    },
  });
  return {
    enabled: true,
    fallback(req, reply) {
      if (!wantsShell(req)) return false;
      void reply.code(200).headers({ ...WEB_HEADERS, 'cache-control': NO_CACHE }).sendFile('index.html', root, { cacheControl: false });
      return true;
    },
  };
}
