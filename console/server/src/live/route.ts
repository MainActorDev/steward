/** `GET /api/live` (phase-3 plan P9, P10, D9 / deviation V1): one Server-Sent Events stream per browser for every
 *  project the session can read. The cap is checked BEFORE `reply.hijack()` so the 201st stream gets a normal problem
 *  answer with `Retry-After`. A hijacked reply sends none of the headers set on it earlier, so the request id and a
 *  refreshed session cookie are copied into `writeHead`. Every `heartbeatMs` a `: ping` comment; with logins on the
 *  session is re-checked first (one indexed read) and a gone or expired session ends the stream with `bye`
 *  `signed-out`; a database error at the re-check keeps the stream and retries at the next heartbeat. `Last-Event-ID`
 *  is logged, nothing is replayed (the client re-fetches on `hello`). No `retry:` line (the web client is not
 *  `EventSource`). A client disconnect frees the slot. */

import type { OutgoingHttpHeaders } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS, sessionAlive } from '../accounts/sessions.ts';
import { HttpProblem } from '../http/problem.ts';
import type { CanRead } from './access.ts';
import type { LivePublisher, LiveStream } from './publisher.ts';

export interface LiveRouteDeps { pool: Pool; now: () => Date; live: LivePublisher; canRead: CanRead; heartbeatMs: number }

export const LIVE_RETRY_AFTER_S = 10;

const deletingProjects = async (pool: Pool): Promise<Set<string>> =>
  new Set((await pool.query<{ project_id: string }>('SELECT project_id FROM project_purge')).rows.map((r) => r.project_id));

export function liveRoute(app: FastifyInstance, d: LiveRouteDeps): void {
  app.get('/api/live', { config: { role: 'member' } }, async (req, reply) => {
    if (d.live.full()) {
      throw new HttpProblem(503, 'LIVE_STREAMS_FULL', `this Console instance holds ${d.live.maxStreams} live streams; retry later`, { 'retry-after': String(LIVE_RETRY_AFTER_S) });
    }
    const actor = req.actor!;
    const lastEventId = req.headers['last-event-id'];
    if (lastEventId !== undefined) req.log.debug({ lastEventId }, 'live stream reconnect (no replay)');

    reply.hijack();
    const raw = reply.raw;
    const headers: OutgoingHttpHeaders = { 'x-request-id': req.id };
    if (req.sessionRefresh !== null) headers['set-cookie'] = app.serializeCookie(SESSION_COOKIE, req.sessionRefresh, SESSION_COOKIE_OPTIONS as Parameters<typeof app.serializeCookie>[2]);
    headers['content-type'] = 'text/event-stream; charset=utf-8';
    headers['cache-control'] = 'no-store, no-transform';
    headers['x-accel-buffering'] = 'no';
    headers['connection'] = 'keep-alive';
    raw.writeHead(200, headers);
    raw.flushHeaders();

    let seq = 0;
    let closed = false;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    const write = (s: string): void => { if (!closed && !raw.writableEnded && !raw.destroyed) raw.write(s); };
    const cleanup = (): void => {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      d.live.remove(stream);
    };
    const stream: LiveStream = {
      readable: (projectId) => d.canRead(actor, projectId),
      send: (event, data) => write(`id: ${d.live.bootId}-${++seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
      end: (reason) => {
        if (closed) return;
        stream.send('bye', { reason });
        cleanup();
        raw.end();
      },
    };
    if (!d.live.add(stream)) { closed = true; raw.end(); return; }
    raw.on('close', cleanup);
    stream.send('hello', { bootId: d.live.bootId, heartbeatMs: d.heartbeatMs });

    const sessionId = req.sessionId;
    // phase-9 D19 (site 6): a readable project queued for the background delete since the stream opened ends it with
    // `bye` `project-deleted` at the next heartbeat (the client reconnects and re-fetches without it); the queue table is
    // empty nearly always, so the re-check is one tiny read
    const deletingAtOpen = await deletingProjects(d.pool).catch(() => new Set<string>());
    heartbeat = setInterval(() => {
      void (async () => {
        if (closed) return;
        if (sessionId !== null) {
          let alive = true;
          try { alive = await sessionAlive(d.pool, sessionId, d.now()); } catch { alive = true; }
          if (!alive) { stream.end('signed-out'); return; }
        }
        try {
          for (const p of await deletingProjects(d.pool)) {
            if (!deletingAtOpen.has(p) && d.canRead(actor, p)) { stream.end('project-deleted'); return; }
          }
        } catch { /* a database error keeps the stream; retried at the next heartbeat */ }
        write(': ping\n\n');
      })();
    }, d.heartbeatMs);
    heartbeat.unref();
  });
}
