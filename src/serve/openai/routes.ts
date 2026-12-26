/** steward serve — the OpenAI-compatible routes (plan §6.3): `GET /v1/models` and `POST /v1/responses`.
 *
 *  A Response is a run: its id is the run id, its conversation the run's session. A plain create (no `stream`, no
 *  `background`) holds until the run ends, its wall clamped to the hold maximum (§6.2a adapter row: a cut answers
 *  `incomplete`); `background` answers at once. The limits come first in the same order as the native creates, before
 *  any store work. On the adapter's paths every refusal — auth, limits, drain, the server's own — is rewritten into
 *  OpenAI's error shape, so the official clients raise their own error classes. */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServeDefinition } from '../define.ts';
import type { RunManager } from '../runs.ts';
import type { ServeLimits, Slot } from '../limits.ts';
import { canonicalSha256 } from '../store.ts';
import { IDEMPOTENCY_KEY_RE, type RunRoutesHandle } from '../routes.ts';
import { fromProblem, openaiError, type OpenAIErrorCode } from './errors.ts';
import { parseResponsesRequest } from './responses.ts';
import { responseObject } from './response-object.ts';
import { ResponseEventWriter } from './stream.ts';
import { openSse } from '../sse.ts';

export interface OpenAIRoutesOptions {
  def: Pick<ServeDefinition, 'agents'>;
  /** needed for `POST /v1/responses` (without them only `GET /v1/models` and the error rewrite are registered) */
  manager?: RunManager;
  limits?: ServeLimits;
  /** STEWARD_SERVE_HOLD_MAX_S in ms (default 540 s) */
  holdMaxMs?: number;
  /** the run routes' drain state */
  runRoutes?: RunRoutesHandle;
}

/** the adapter's paths: their refusals are OpenAI-shaped */
export function isAdapterPath(url: string): boolean {
  const p = url.split('?')[0]!;
  return p === '/v1/models' || p === '/v1/responses' || p.startsWith('/v1/responses/') || p === '/v1/conversations' || p.startsWith('/v1/conversations/');
}

const send = (reply: FastifyReply, code: OpenAIErrorCode, param: string | null = null, headers: Record<string, string> = {}, value?: string): FastifyReply => {
  const e = openaiError(code, param, value);
  return reply.code(e.status).headers(headers).header('content-type', 'application/json; charset=utf-8').send(e.body);
};

export function registerOpenAIRoutes(app: FastifyInstance, o: OpenAIRoutesOptions): void {
  // the agent names are the models; `created` is not known for an agent, so 0 (the field is required)
  const models = JSON.stringify({ object: 'list', data: Object.keys(o.def.agents).sort().map((id) => ({ id, object: 'model', created: 0, owned_by: 'steward' })) });
  app.get('/v1/models', async (_req, reply) => reply.header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store').send(models));

  // refusals made elsewhere (the auth hook, body limits, the deadline, the drain) arrive as problem bodies: rewrite them
  app.addHook('onSend', async (req, reply, payload) => {
    if (!isAdapterPath(req.url)) return payload;
    const type = String(reply.getHeader('content-type') ?? '');
    if (!type.startsWith('application/problem+json') || typeof payload !== 'string') return payload;
    let code = 'INTERNAL';
    try { code = String((JSON.parse(payload) as { code?: unknown }).code ?? 'INTERNAL'); } catch { /* keep INTERNAL */ }
    reply.header('content-type', 'application/json; charset=utf-8');
    return JSON.stringify(openaiError(fromProblem(code)).body);
  });

  if (o.manager === undefined || o.limits === undefined) return;
  const m = o.manager;
  const limits = o.limits;
  const holdMax = o.holdMaxMs ?? 540_000;
  const draining = (): boolean => o.runRoutes?.isDraining() ?? false;
  const drained = o.runRoutes?.drained ?? new Promise<'drained'>(() => {});
  const callerOf = (req: FastifyRequest): { id: string; keyId?: string } => {
    const p = req.principal ?? { id: 'local' };
    return { id: p.id, ...(p.keyId !== undefined ? { keyId: p.keyId } : {}) };
  };
  const refuse = (reply: FastifyReply, r: Exclude<Slot, { ok: true }>) => send(reply, fromProblem(r.code), null, { 'retry-after': String(r.retryAfterS) });
  const refuseDraining = (reply: FastifyReply) => send(reply, 'server_shutting_down', null, { 'retry-after': '1', connection: 'close' });

  app.post('/v1/responses', async (req, reply) => {
    const parsed = parseResponsesRequest(req.body, o.def);
    if (!parsed.ok) return send(reply, parsed.code, parsed.param, {}, parsed.value);
    const r = parsed.request;
    // the next steps (continuity, background streams: chunk C): refused until they land, never ignored
    if (r.stream && r.background) return send(reply, 'unsupported_parameter', 'background');
    if (r.previousResponseId !== undefined) return send(reply, 'unsupported_parameter', 'previous_response_id');
    if (r.conversation !== undefined) return send(reply, 'unsupported_parameter', 'conversation');
    const idem = req.headers['idempotency-key'];
    if (idem !== undefined && (typeof idem !== 'string' || !IDEMPOTENCY_KEY_RE.test(idem))) return send(reply, 'invalid_request', 'Idempotency-Key');
    if (draining()) return refuseDraining(reply);
    // limits first, in the native creates' order, before any store work
    const caller = callerOf(req);
    const rate = limits.takeRun(caller.id);
    if (!rate.ok) return refuse(reply, rate);
    const slot = limits.acquireRun(caller.id);
    if (!slot.ok) return refuse(reply, slot);
    // a stream counts against the caller's streams (like a native stream), a plain create against its waiters
    const hold: Slot = r.background ? { ok: true, release: () => {} } : r.stream ? limits.acquireStream(caller.id, `responses:${String(req.id)}`) : limits.acquireWaiter(caller.id);
    if (!hold.ok) { slot.release(); return refuse(reply, hold); }
    let started = false;
    let streaming = false;
    req.holding = !r.background;
    if (!r.background && !r.stream) {
      // the hold lasts up to holdMax: keep the socket's idle timer above it and the path alive (p8)
      req.raw.socket.setTimeout(holdMax + 10_000);
      req.raw.socket.setKeepAlive(true, 30_000);
    }
    const keyless = typeof idem !== 'string';
    try {
      const res = await m.start({
        caller, agent: r.agent, input: r.input, mode: r.background ? 'background' : r.stream ? 'stream' : 'wait', stored: r.store,
        ...(r.metadata ? { metadata: r.metadata } : {}),
        ...(!keyless ? { idempotency: { key: idem, bodySha256: canonicalSha256({ route: 'responses', body: req.body }) } } : {}),
        ...(!r.background && !r.stream ? { wallCapMs: holdMax } : {}),
        ...(r.history.length > 0 ? { history: r.history } : {}),
        ...(r.instructions !== undefined ? { instructions: r.instructions } : {}),
        ...(r.params !== undefined ? { params: r.params } : {}),
        ...(r.images !== undefined ? { images: r.images } : {}),
      });
      if (res.kind === 'mismatch') return send(reply, 'idempotency_mismatch');
      if (res.kind === 'session_busy') return send(reply, 'conversation_locked');
      if (res.kind === 'unknown_agent') return send(reply, 'model_not_found', 'model');
      if (res.kind === 'session_not_found') return send(reply, 'conversation_not_found', 'conversation');
      if (res.kind === 'agent_unavailable') return send(reply, 'model_unavailable', null, { 'retry-after': '5' });
      if (res.kind !== 'started' && res.kind !== 'attached') return send(reply, 'server_error');
      if (res.kind === 'started') {
        started = true;
        void m.waitFor(res.run.id, 2 ** 31 - 1).then(slot.release, slot.release);
      }
      const run = res.run;
      const answerOf = (row: typeof run) => responseObject(row, { answer: m.liveAnswer(run.id), previousResponseId: null, ...(!r.store && r.metadata ? { metadata: r.metadata } : {}) });
      if (r.background) return reply.send(answerOf(run));
      if (r.stream) {
        streaming = true;
        return streamResponse(req, reply, run.id, r.store, answerOf, hold.release);
      }
      let gone = false;
      let answered = false;
      reply.raw.once('close', () => {
        if (reply.raw.writableFinished) return;
        gone = true;
        hold.release();
        // a keyless caller never got the id: nobody can fetch the run, and its retry is a new run (§6.2a)
        if (keyless && !answered && res.kind === 'started') void m.cancel(run.id);
      });
      const row = await Promise.race([m.waitFor(run.id, holdMax + Math.min(10_000, holdMax)), drained]);
      answered = true;
      if (row === 'drained') return gone ? reply : refuseDraining(reply);
      if (gone) return reply;
      return reply.send(answerOf(row));
    } finally {
      if (!started) slot.release();
      if (!streaming) hold.release();
    }
  });

  /** the run's events as Responses streaming events, until the run ends (a drain does not cut it: the run finishes or
   *  is interrupted at the drain's end, and the stream says so with `response.incomplete`) */
  function streamResponse(req: FastifyRequest, reply: FastifyReply, runId: string, stored: boolean,
    answerOf: (row: Parameters<typeof responseObject>[0]) => Record<string, unknown>, release: () => void): FastifyReply {
    const s = openSse(req, reply, { headers: { 'x-request-id': String(req.id) } });
    const w = new ResponseEventWriter((type, data) => { s.send(type, data); }, runId);
    let ended = false;
    const finish = (row: Parameters<typeof responseObject>[0]): void => {
      if (w.end(answerOf(row))) { ended = true; s.end(); }
    };
    s.onClose(() => {
      release();
      // nobody can fetch an unstored run's answer later: a stream that goes away takes its run with it
      if (!ended && !stored) void m.cancel(runId);
    });
    void (async () => {
      const first = await m.waitFor(runId, 0);
      w.start({ ...answerOf(first), status: 'in_progress', output: [] });
      const unsub = m.subscribe(runId, 0, (msg) => {
        if (msg.kind === 'event' && msg.event.type === 'text.delta') w.delta(String((msg.event.data as { delta?: unknown }).delta ?? ''));
        else if (msg.kind === 'end') finish(msg.run);
      });
      if (unsub === null) {
        // an attached replay of a run that already ended here: its answer as one delta, then the end
        const row = await m.waitFor(runId, 0);
        w.delta(m.liveAnswer(runId) ?? row.answer ?? '');
        finish(row);
        return;
      }
      s.onClose(unsub);
    })().catch(() => { if (!s.closed) s.end(); });
    return reply;
  }
}
