/** steward serve — the native run API (plan §6.2, D9–D11, D15, D18, §13d) and `GET /v1/agents`.
 *
 *  Every id-bearing route answers `404 NOT_FOUND` for a run or session of another caller (D9: a 403 would confirm the
 *  id exists). Creates check, in order and before any store work: the body (fixed-text `400 VALIDATION`), the run rate
 *  (`429 RATE_LIMITED`), concurrent runs (`429 SERVE_BUSY`), then the waiter or stream cap of the mode; only then the
 *  `Idempotency-Key` claim and the run. A waiter (`wait` create, `GET …/wait`) holds its slot until it answers or its
 *  connection closes. SSE ids name stored rows only (the run manager's boundaries), so `Last-Event-ID` resumes exactly.
 *  A session remembers its agent in its `title` (set by `POST /v1/sessions` and by a stateless run's own session). */

import { bearerOf } from './auth.ts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ServeDefinition } from './define.ts';
import type { Storage } from '../memory/contract.ts';
import { problem } from './server.ts';
import type { ServeLimits, Slot } from './limits.ts';
import { newId, type RunManager, type RunMessage } from './runs.ts';
import { canonicalSha256, decodeCursor, type RunRow, type RunStore } from './store.ts';
import { openSse } from './sse.ts';
import { RUN_API_OPENAPI } from './openapi.ts';

export interface AgentListing {
  name: string;
  description?: string;
  source: 'code' | 'console';
  /** a Console agent's version runs use now (`"fallback"` while serving the app's fallback) */
  version?: string;
  /** present (true) while a Console agent serves the app's fallback */
  fallback?: true;
  /** a newer Console version refused because the provider can't serve its model (runs stay on `version`) */
  refusedVersion?: string;
}

/** per-request state of a served agent (review L5) */
export type AgentView = (name: string) => { version?: string; fallback?: true; refusedVersion?: string };

/** the agents a definition serves, in definition order, with each one's state now (review L5: built per request) */
export function agentListing(def: ServeDefinition, view?: AgentView): AgentListing[] {
  return Object.entries(def.agents).map(([name, a]) => ({
    name,
    ...(a.description !== undefined ? { description: a.description } : {}),
    source: 'console' in a ? 'console' : 'code',
    ...(view !== undefined && 'console' in a ? view(name) : {}),
  }));
}

export function registerAgentRoutes(app: FastifyInstance, def: ServeDefinition, view?: AgentView): void {
  app.get('/v1/agents', async (_req, reply) => reply.header('cache-control', 'no-store').send({ agents: agentListing(def, view) }));
}

// ---------------------------------------------------------------------------------------------------------------

export const WAIT_MAX_MS = 55_000;
export const SESSIONS_PAGE_DEFAULT = 20;
export const SESSIONS_PAGE_MAX = 100;
export const INPUT_MAX_BYTES = 262_144;
export const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,255}$/;

/** what other route sets (the OpenAI adapter) share with the run routes: the drain state */
export interface RunRoutesHandle {
  isDraining(): boolean;
  /** resolves when the drain begins */
  drained: Promise<'drained'>;
}
const ID_RE = /^(run|sess)_[0-9a-z]{26}$/;

export interface RunRoutesOptions {
  manager: RunManager;
  store: RunStore;
  sessions: Storage;
  def: ServeDefinition;
  limits: ServeLimits;
  /** stored `wait` holds and `GET …/wait` (default and maximum 55 s, §6.2a) */
  waitMaxMs?: number;
  /** unstored `wait` holds (STEWARD_SERVE_HOLD_MAX_S; default 540 s) */
  holdMaxMs?: number;
  /** operator log (one line, never a body or a key) */
  log?: (line: string) => void;
  /** STEWARD_SERVE_DRAIN_MS: on close, how long live runs may finish before they are aborted (default 30 s) */
  drainMs?: number;
  /** a live stream ends this long after its run's wall (§6.2a: wall + 60 s) */
  streamGraceMs?: number;
  /** how long an SSE backlog over the cap may wait for a drain before the stream is cut (default 2 s) */
  sseStallMs?: number;
  now?: () => number;
}

/** §6.2a storm window: a cut keyless hold retried with the same body within this */
export const STORM_WINDOW_MS = 60_000;
const STORM_MAX_TRACKED = 10_000;

const metadata = z.record(z.string().max(64), z.string().max(512)).refine((m) => Object.keys(m).length <= 16);
const runFields = {
  input: z.string().min(1).refine((s) => Buffer.byteLength(s, 'utf8') <= INPUT_MAX_BYTES),
  mode: z.enum(['wait', 'stream', 'background']),
  waitMs: z.number().int().min(0).optional(),
  store: z.boolean().optional(),
  metadata: metadata.optional(),
};
const sessionRunBody = z.strictObject(runFields);
const runBody = z.strictObject({ agent: z.string().min(1).max(64), ...runFields });
const sessionBody = z.strictObject({ agent: z.string().min(1).max(64), metadata: metadata.optional() });

const iso = (ms: number | null): string | undefined => (ms === null ? undefined : new Date(ms).toISOString());

/** the run object the API answers (§6.2); `live` adds the in-memory answer and metadata of an unstored run */
export function publicRun(r: RunRow, live?: { answer?: string | null; metadata?: Record<string, string> }): Record<string, unknown> {
  const answer = r.answer ?? live?.answer ?? null;
  const meta = r.metadata ?? live?.metadata ?? null;
  return {
    id: r.id, sessionId: r.sessionId, agent: r.agent, ...(r.agentVersion !== null ? { agentVersion: r.agentVersion } : {}),
    status: r.status, stored: r.stored, createdAt: iso(r.createdAt), ...(r.stopReason !== null ? { stopReason: r.stopReason } : {}),
    ...(r.startedAt !== null ? { startedAt: iso(r.startedAt) } : {}), ...(r.endedAt !== null ? { endedAt: iso(r.endedAt) } : {}),
    ...(answer !== null ? { answer } : {}), ...(r.redactions > 0 ? { redactions: r.redactions } : {}),
    ...(r.errorCode !== null ? { error: { code: r.errorCode, message: 'The run failed; see the code.' } } : {}),
    ...(r.usage !== null ? { usage: r.usage } : {}), ...(r.priced !== null ? { cost: { usd: r.priced ? r.costUsd : null, priced: r.priced } } : {}),
    ...(r.hops !== null ? { hops: r.hops } : {}), ...(meta !== null ? { metadata: meta } : {}),
  };
}

const ended = (r: RunRow): boolean => r.status === 'succeeded' || r.status === 'failed' || r.status === 'cancelled';

export function registerRunRoutes(app: FastifyInstance, o: RunRoutesOptions): RunRoutesHandle {
  // the API's own description: static and generic (no entry-file value), so it needs no auth (server.ts exempts it)
  const openapi = JSON.stringify(RUN_API_OPENAPI);
  app.get('/v1/openapi.json', async (_req, reply) => reply.header('content-type', 'application/json; charset=utf-8').header('cache-control', 'public, max-age=300').send(openapi));
  const waitMax = o.waitMaxMs ?? WAIT_MAX_MS;
  const holdMax = o.holdMaxMs ?? 540_000;
  const m = o.manager;
  const callerOf = (req: FastifyRequest): { id: string; keyId?: string } => {
    const p = req.principal ?? { id: 'local' };
    return { id: p.id, ...(p.keyId !== undefined ? { keyId: p.keyId } : {}) };
  };
  const refuse = (reply: FastifyReply, r: Exclude<Slot, { ok: true }>) => problem(reply, r.code, { 'retry-after': String(r.retryAfterS) });
  const log = o.log ?? ((l: string) => { console.warn(l); });
  // the drain (§12b): on close, stop admitting, answer parked waiters, end streams, let runs finish, abort the rest
  let draining = false;
  let beginDrain: () => void = () => {};
  const drained = new Promise<'drained'>((r) => { beginDrain = () => { draining = true; r('drained'); }; });
  const streams = new Set<(runId: string) => void>();
  const refuseDraining = (reply: FastifyReply) => problem(reply, 'SERVE_DRAINING', { 'retry-after': '1', connection: 'close' });
  app.addHook('preClose', async () => {
    beginDrain();
    for (const end of [...streams]) end('');
    await m.drain(o.drainMs ?? 30_000);
  });
  const now = o.now ?? Date.now;
  /** run `fn` when the client goes away before the answer was written (the response's close, not the request's:
   *  a request with a body has already emitted its own `close` once the body was read) */
  const onAbandon = (reply: FastifyReply, fn: () => void): void => {
    reply.raw.once('close', () => { if (!reply.raw.writableFinished) fn(); });
  };
  // the storm detector (§6.2a): caller → the body hashes of its cut keyless holds; one warning per caller per minute
  const cuts = new Map<string, Map<string, number>>();
  const warned = new Map<string, number>();
  const noteCut = (caller: string, hash: string): void => {
    const t = now();
    if (cuts.size >= STORM_MAX_TRACKED) for (const [c, m2] of cuts) { for (const [h, at] of m2) if (t - at > STORM_WINDOW_MS) m2.delete(h); if (m2.size === 0) cuts.delete(c); }
    if (cuts.size >= STORM_MAX_TRACKED && !cuts.has(caller)) return;
    const m2 = cuts.get(caller) ?? new Map<string, number>();
    m2.set(hash, t);
    cuts.set(caller, m2);
  };
  const checkStorm = (caller: { id: string; keyId?: string }, hash: string): void => {
    const t = now();
    const at = cuts.get(caller.id)?.get(hash);
    if (at === undefined || t - at > STORM_WINDOW_MS) return;
    const last = warned.get(caller.id);
    if (last !== undefined && t - last < STORM_WINDOW_MS) return;
    warned.set(caller.id, t);
    for (const [c, w] of warned) if (t - w >= STORM_WINDOW_MS) warned.delete(c);
    log(`serve: a long call from caller ${caller.keyId ?? caller.id} was cut before its answer and retried with the same body; a proxy idle timeout below the hold (nginx defaults to 60 s) or a client timeout is the usual cause; send Idempotency-Key to avoid paying twice`);
  };

  async function ownRun(req: FastifyRequest, id: string): Promise<RunRow | null> {
    if (!ID_RE.test(id)) return null;
    const r = await o.store.getRun(id);
    return r !== null && r.caller === callerOf(req).id ? r : null;
  }
  async function ownSession(req: FastifyRequest, id: string) {
    if (!ID_RE.test(id)) return null;
    const s = await o.sessions.getSession(id);
    return s !== null && s.user_id === callerOf(req).id && s.status !== 'ended' ? s : null;
  }

  // ---- sessions
  app.post('/v1/sessions', async (req, reply) => {
    const b = sessionBody.safeParse(req.body);
    if (!b.success) return problem(reply, 'VALIDATION');
    if (!Object.hasOwn(o.def.agents, b.data.agent)) return problem(reply, 'NOT_FOUND');
    const s = await o.sessions.createSession({ id: newId('sess'), user_id: callerOf(req).id, title: b.data.agent });
    await o.store.recordSession({ id: s.id, caller: callerOf(req).id, agent: b.data.agent, createdAt: now() });
    return reply.code(201).send({ session: { id: s.id, agent: b.data.agent, createdAt: iso(s.created_at) } });
  });
  app.get<{ Querystring: { limit?: string; cursor?: string } }>('/v1/sessions', async (req, reply) => {
    const limit = req.query.limit === undefined ? SESSIONS_PAGE_DEFAULT : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > SESSIONS_PAGE_MAX) return problem(reply, 'VALIDATION');
    const cursor = req.query.cursor;
    if (cursor !== undefined && decodeCursor(cursor) === null) return problem(reply, 'VALIDATION');
    const page = await o.store.listSessions(callerOf(req).id, { limit, ...(cursor !== undefined ? { cursor } : {}) });
    return reply.header('cache-control', 'no-store').send({
      sessions: page.sessions.map((x) => ({ id: x.id, agent: x.agent, createdAt: iso(x.createdAt) })), total: page.total, nextCursor: page.nextCursor,
    });
  });
  app.get<{ Params: { id: string } }>('/v1/sessions/:id', async (req, reply) => {
    const s = await ownSession(req, req.params.id);
    if (!s) return problem(reply, 'NOT_FOUND');
    return reply.send({ session: { id: s.id, ...(s.title !== null ? { agent: s.title } : {}), createdAt: iso(s.created_at) } });
  });
  app.delete<{ Params: { id: string } }>('/v1/sessions/:id', async (req, reply) => {
    const s = await ownSession(req, req.params.id);
    if (!s) return problem(reply, 'NOT_FOUND');
    if (m.isSessionBusy(s.id)) return problem(reply, 'RUN_ACTIVE');
    await o.sessions.updateSession(s.id, { status: 'ended' });
    await o.store.endSession(s.id, now());
    return reply.code(204).send();
  });
  app.get<{ Params: { id: string } }>('/v1/sessions/:id/messages', async (req, reply) => {
    const s = await ownSession(req, req.params.id);
    if (!s) return problem(reply, 'NOT_FOUND');
    const rows = await o.sessions.sessionMessages(s.id);
    return reply.send({
      messages: rows.filter((r) => r.role === 'user' || r.role === 'assistant')
        .map((r) => ({ role: r.role, content: r.content ?? '', createdAt: iso(r.created_at) })),
    });
  });

  // ---- creates
  async function create(req: FastifyRequest, reply: FastifyReply, agent: string, body: z.infer<typeof sessionRunBody>, sessionId?: string) {
    const caller = callerOf(req);
    const stored = body.store !== false;
    if (!stored && body.mode === 'background') return problem(reply, 'VALIDATION');
    if (body.mode === 'wait' && body.waitMs !== undefined && body.waitMs > waitMax) return problem(reply, 'VALIDATION');
    const idemHeader = req.headers['idempotency-key'];
    if (idemHeader !== undefined && (typeof idemHeader !== 'string' || !IDEMPOTENCY_KEY_RE.test(idemHeader))) return problem(reply, 'VALIDATION');
    if (!Object.hasOwn(o.def.agents, agent)) return problem(reply, 'NOT_FOUND');
    if (draining) return refuseDraining(reply);
    // budget (D16), then limits, in a fixed order, before any store work
    const over = o.limits.checkBudget(req.principal);
    if (over) return refuse(reply, over);
    const rate = o.limits.takeRun(caller.id, req.principal?.limits);
    if (!rate.ok) return refuse(reply, rate);
    const slot = o.limits.acquireRun(caller.id, req.principal?.limits);
    if (!slot.ok) return refuse(reply, slot);
    o.limits.rememberToken(caller.id, bearerOf(req.headers.authorization));
    let hold: Slot = { ok: true, release: () => {} };
    if (body.mode === 'wait') hold = o.limits.acquireWaiter(caller.id);
    else if (body.mode === 'stream') hold = o.limits.acquireStream(caller.id, `create:${String(req.id)}`);
    if (!hold.ok) { slot.release(); return refuse(reply, hold); }
    const releaseHold = hold.release;
    let started = false;
    let streaming = false;
    req.holding = body.mode !== 'background';
    const bodySha256 = canonicalSha256({ route: sessionId === undefined ? 'runs' : `sessions/${sessionId}/runs`, agent, body });
    const keyless = typeof idemHeader !== 'string';
    if (keyless && body.mode === 'wait') checkStorm(caller, bodySha256);
    if (body.mode === 'wait' && !stored) {
      // an unstored hold lasts up to holdMax: keep the socket's idle timer above it and the path alive (p8)
      req.raw.socket.setTimeout(holdMax + 10_000);
      req.raw.socket.setKeepAlive(true, 30_000);
    }
    try {
      const res = await m.start({
        caller, agent, input: body.input, mode: body.mode, stored,
        ...(body.metadata ? { metadata: body.metadata } : {}), ...(sessionId !== undefined ? { sessionId } : {}),
        ...(!keyless ? { idempotency: { key: idemHeader, bodySha256 } } : {}),
        ...(body.mode === 'wait' && !stored ? { wallCapMs: holdMax } : {}),
      });
      if (res.kind === 'mismatch') return problem(reply, 'IDEMPOTENCY_MISMATCH');
      if (res.kind === 'session_busy') return problem(reply, 'RUN_ACTIVE');
      if (res.kind === 'unknown_agent' || res.kind === 'session_not_found') return problem(reply, 'NOT_FOUND');
      if (res.kind === 'agent_unavailable') return problem(reply, 'AGENT_UNAVAILABLE', { 'retry-after': '5' });
      // pictures reach the manager from the OpenAI adapter only today (native v1 input is text); mapped for any caller
      if (res.kind === 'models_cooling') return problem(reply, 'MODEL_UNAVAILABLE', { 'retry-after': String(res.retryAfterS) });
      if (res.kind !== 'started' && res.kind !== 'attached') return problem(reply, 'INTERNAL');
      if (res.kind === 'started') {
        started = true;
        void m.waitFor(res.run.id, 2 ** 31 - 1).then(slot.release, slot.release);
      } else {
        // review L3: an attached replay is not a new run (D15 counts runs): its slot goes back now, not after its hold
        // (the waiter/stream cap still bounds the held connection; the rate token stays spent, as Stripe counts retries)
        slot.release();
        // review M5: an unstored run's answer lives in this process only; once it is gone a replay says so (never an
        // ended run without its answer)
        if (!res.run.stored && !m.isHeld(res.run.id)) return problem(reply, 'RUN_ANSWER_UNAVAILABLE');
      }
      const run = res.run;
      if (body.mode === 'background') {
        return reply.code(202).header('location', `/v1/runs/${run.id}`).send({ run: publicRun(run) });
      }
      if (body.mode === 'stream') {
        streaming = true;
        return streamRun(req, reply, run.id, 0, releaseHold);
      }
      // wait: a stored run answers 202 at waitMs; an unstored one holds until it ends (it can't be fetched later)
      let gone = false;
      let answered = false;
      onAbandon(reply, () => {
        gone = true;
        releaseHold();
        // a keyless caller never got the run id: nobody can fetch the run and its retry is a new run (§6.2a)
        if (keyless && !answered && res.kind === 'started') {
          noteCut(caller.id, bodySha256);
          void m.cancel(run.id);
        }
      });
      // an unstored hold ends with its (clamped) run; the slack only covers a run that outlives its wall
      const row = await Promise.race([m.waitFor(run.id, stored ? (body.waitMs ?? waitMax) : holdMax + Math.min(10_000, holdMax)), drained]);
      if (row === 'drained') { answered = true; return gone ? reply : refuseDraining(reply); }
      answered = true;
      if (gone) return reply;
      if (ended(row) || !stored) {
        return reply.send({ run: publicRun(row, { answer: m.liveAnswer(run.id), ...(body.metadata && !stored ? { metadata: body.metadata } : {}) }) });
      }
      return reply.code(202).headers({ location: `/v1/runs/${run.id}`, 'retry-after': '1' }).send({ run: publicRun(row) });
    } finally {
      if (!started) slot.release();
      if (!streaming) releaseHold();
    }
  }

  app.post('/v1/runs', async (req, reply) => {
    const b = runBody.safeParse(req.body);
    if (!b.success) return problem(reply, 'VALIDATION');
    const { agent, ...rest } = b.data;
    return create(req, reply, agent, rest);
  });
  app.post<{ Params: { id: string } }>('/v1/sessions/:id/runs', async (req, reply) => {
    const s = await ownSession(req, req.params.id);
    if (!s || s.title === null || !Object.hasOwn(o.def.agents, s.title)) return problem(reply, 'NOT_FOUND');
    const b = sessionRunBody.safeParse(req.body);
    if (!b.success) return problem(reply, 'VALIDATION');
    return create(req, reply, s.title, b.data, s.id);
  });

  // ---- reads
  app.get<{ Params: { id: string } }>('/v1/runs/:id', async (req, reply) => {
    const r = await ownRun(req, req.params.id);
    if (!r) return problem(reply, 'NOT_FOUND');
    return reply.header('cache-control', 'no-store').send({ run: publicRun(r) });
  });

  app.get<{ Params: { id: string }; Querystring: { timeoutMs?: string } }>('/v1/runs/:id/wait', async (req, reply) => {
    const t = req.query.timeoutMs === undefined ? waitMax : Number(req.query.timeoutMs);
    if (!Number.isInteger(t) || t < 0 || t > waitMax) return problem(reply, 'VALIDATION');
    req.holding = true;
    // the waiter cap comes first and the waiter is registered before the run is read (r3 M4)
    const w = o.limits.acquireWaiter(callerOf(req).id);
    if (!w.ok) return refuse(reply, w);
    let gone = false;
    onAbandon(reply, () => { gone = true; w.release(); });
    try {
      const r = await ownRun(req, req.params.id);
      if (!r) return problem(reply, 'NOT_FOUND');
      if (draining) return refuseDraining(reply);
      const row = ended(r) ? r : await Promise.race([m.waitFor(r.id, t), drained]);
      if (row === 'drained') return gone ? reply : refuseDraining(reply);
      if (gone) return reply;
      return reply.send({ run: publicRun(row) });
    } finally {
      w.release();
    }
  });

  app.get<{ Params: { id: string }; Querystring: { after?: string } }>('/v1/runs/:id/events', async (req, reply) => {
    req.holding = true;
    const raw = req.headers['last-event-id'] ?? req.query.after ?? '0';
    if (typeof raw !== 'string' || !/^\d{1,9}$/.test(raw)) return problem(reply, 'VALIDATION');
    if (draining) return refuseDraining(reply);
    const r = await ownRun(req, req.params.id);
    if (!r) return problem(reply, 'NOT_FOUND');
    const slot = o.limits.acquireStream(callerOf(req).id, r.id);
    if (!slot.ok) return refuse(reply, slot);
    return streamRun(req, reply, r.id, Number(raw), slot.release);
  });

  async function streamRun(req: FastifyRequest, reply: FastifyReply, runId: string, after: number, release: () => void) {
    const s = openSse(req, reply, { headers: { 'x-request-id': String(req.id) }, ...(o.sseStallMs !== undefined ? { stallMs: o.sseStallMs } : {}) });
    s.onClose(release);
    // at drain start a stream gets the run's current status and closes (the client re-joins elsewhere or later)
    const endOnDrain = (): void => { s.send('run.status', { status: m.liveStatus(runId) ?? 'running', draining: true }); s.end(); };
    streams.add(endOnDrain);
    s.onClose(() => { streams.delete(endOnDrain); });
    // a live stream lasts at most its run's wall + the grace, even if the run outlives its wall (§6.2a)
    const wallEnd = m.wallEndsAt(runId);
    if (wallEnd !== null) {
      const cap = setTimeout(() => { s.send('run.status', { status: m.liveStatus(runId) ?? 'running', capped: true }); s.end(); },
        Math.max(0, wallEnd + (o.streamGraceMs ?? 60_000) - now()));
      s.onClose(() => { clearTimeout(cap); });
    }
    if (m.isLive(runId)) {
      // a live run streams every delta; ids only on stored-row boundaries
      const unsub = m.subscribe(runId, after, (msg: RunMessage) => {
        if (msg.kind === 'event') s.send(msg.event.type, msg.event.data);
        else if (msg.kind === 'boundary') s.markId(msg.seq);
        else s.end();
      });
      s.onClose(() => unsub?.());
      return reply;
    }
    // an ended run: replay the stored rows after `after`, each with its id
    let at = after;
    for (;;) {
      const rows = await o.store.readEvents(runId, at, 500);
      for (const e of rows) {
        s.send(e.type, e.data, e.seq);
        // review M2: a large replay waits for the reader instead of filling the buffer past the cap
        if (s.backlogged()) await s.drained();
        if (s.closed) break;
      }
      const last = rows[rows.length - 1];
      if (rows.length < 500 || s.closed || last === undefined) break;
      at = last.seq;
    }
    s.end();
    return reply;
  }

  // ---- resume (OQ2): an interrupted stored run continues in its session
  app.post<{ Params: { id: string } }>('/v1/runs/:id/resume', async (req, reply) => {
    const r = await ownRun(req, req.params.id);
    if (!r) return problem(reply, 'NOT_FOUND');
    if (r.status === 'queued' || r.status === 'running' || r.status === 'waiting_approval' || m.isLive(r.id)) return problem(reply, 'RUN_ACTIVE');
    if (r.status !== 'interrupted') return problem(reply, 'RUN_FINISHED');
    const caller = callerOf(req).id;
    const over = o.limits.checkBudget(req.principal);
    if (over) return refuse(reply, over);
    const rate = o.limits.takeRun(caller, req.principal?.limits);
    if (!rate.ok) return refuse(reply, rate);
    const slot = o.limits.acquireRun(caller, req.principal?.limits);
    if (!slot.ok) return refuse(reply, slot);
    o.limits.rememberToken(caller, bearerOf(req.headers.authorization));
    const res = await m.resumeRow(r).catch((e: unknown) => { slot.release(); throw e; });
    if (res !== 'started') slot.release();
    else void m.waitFor(r.id, 2 ** 31 - 1).then(slot.release, slot.release);
    if (res === 'busy') return problem(reply, 'RUN_ACTIVE');
    if (res === 'agent_unavailable') return problem(reply, 'AGENT_UNAVAILABLE', { 'retry-after': '5' });
    if (res === 'not_resumable') return problem(reply, 'RUN_FINISHED');
    const now = (await o.store.getRun(r.id)) ?? r;
    return reply.code(202).header('location', `/v1/runs/${r.id}`).send({ run: publicRun(now) });
  });

  // ---- cancel
  app.post<{ Params: { id: string } }>('/v1/runs/:id/cancel', async (req, reply) => {
    const r = await ownRun(req, req.params.id);
    if (!r) return problem(reply, 'NOT_FOUND');
    const c = await m.cancel(r.id);
    if (c === 'finished') return problem(reply, 'RUN_FINISHED');
    if (c === 'cancelling') await m.waitFor(r.id, 5_000);
    const now = (await o.store.getRun(r.id)) ?? r;
    return reply.code(202).send({ run: publicRun(now) });
  });
  return { isDraining: () => draining, drained };
}
