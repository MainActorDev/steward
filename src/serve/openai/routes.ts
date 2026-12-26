/** steward serve — the OpenAI-compatible routes (plan §6.3): `GET /v1/models` and `POST /v1/responses`.
 *
 *  A Response is a run: its id is the run id, its conversation the run's session. A plain create (no `stream`, no
 *  `background`) holds until the run ends, its wall clamped to the hold maximum (§6.2a adapter row: a cut answers
 *  `incomplete`); `background` answers at once. The limits come first in the same order as the native creates, before
 *  any store work. On the adapter's paths every refusal — auth, limits, drain, the server's own — is rewritten into
 *  OpenAI's error shape, so the official clients raise their own error classes. */

import { bearerOf } from '../auth.ts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServeDefinition } from '../define.ts';
import type { RunManager } from '../runs.ts';
import type { ServeLimits, Slot } from '../limits.ts';
import type { RunRow, RunStore } from '../store.ts';
import type { Storage } from '../../memory/contract.ts';
import { canonicalSha256 } from '../store.ts';
import { IDEMPOTENCY_KEY_RE, type RunRoutesHandle } from '../routes.ts';
import { fromProblem, openaiError, type OpenAIErrorCode } from './errors.ts';
import { isMetadata, parseResponsesRequest, partsOf, rangeRefusal } from './responses.ts';
import { newId } from '../runs.ts';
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
  /** the run store (retrieve, cancel, continuity) */
  store?: RunStore;
  /** the session Storage (previous_response_id, conversations) */
  sessions?: Storage;
}

const RUN_ID_RE = /^run_[0-9a-z]{26}$/;

/** the adapter's paths: their refusals are OpenAI-shaped */
/** review M6: OpenAI routes serve doesn't implement (501 unsupported_endpoint, never a 404 that reads as "gone") */
export const UNSUPPORTED_OPENAI_ROUTES: readonly string[] = Object.freeze([
  '/v1/chat/completions', '/v1/completions', '/v1/embeddings', '/v1/moderations',
  '/v1/responses/input_tokens', '/v1/responses/compact', '/v1/responses/:id/input_items',
  ...['files', 'audio', 'images', 'batches', 'vector_stores', 'assistants', 'threads', 'fine_tuning', 'uploads', 'realtime', 'evals', 'containers', 'videos']
    .flatMap((r) => [`/v1/${r}`, `/v1/${r}/*`]),
]);
const UNSUPPORTED_PREFIXES = UNSUPPORTED_OPENAI_ROUTES.filter((r) => !r.includes(':')).map((r) => r.replace(/\/\*$/, ''));

export function isAdapterPath(url: string): boolean {
  const p = url.split('?')[0]!;
  return p === '/v1/models' || p.startsWith('/v1/models/') || p === '/v1/responses' || p.startsWith('/v1/responses/') || p === '/v1/conversations' || p.startsWith('/v1/conversations/')
    || UNSUPPORTED_PREFIXES.some((u) => p === u || p.startsWith(`${u}/`));
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

const send = (reply: FastifyReply, code: OpenAIErrorCode, param: string | null = null, headers: Record<string, string> = {}, value?: string | number): FastifyReply => {
  const e = openaiError(code, param, value);
  return reply.code(e.status).headers(headers).header('content-type', 'application/json; charset=utf-8').send(e.body);
};

export function registerOpenAIRoutes(app: FastifyInstance, o: OpenAIRoutesOptions): void {
  // the agent names are the models; `created` is not known for an agent, so 0 (the field is required)
  const models = JSON.stringify({ object: 'list', data: Object.keys(o.def.agents).sort().map((id) => ({ id, object: 'model', created: 0, owned_by: 'steward' })) });
  app.get('/v1/models', async (_req, reply) => reply.header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store').send(models));
  app.get<{ Params: { model: string } }>('/v1/models/:model', async (req, reply) => {
    if (!Object.hasOwn(o.def.agents, req.params.model)) return send(reply, 'model_not_found', 'model');
    return reply.header('cache-control', 'no-store').send({ id: req.params.model, object: 'model', created: 0, owned_by: 'steward' });
  });

  // review M6: OpenAI routes serve doesn't offer answer 501; a method an adapter route doesn't take answers 405 + Allow
  for (const url of UNSUPPORTED_OPENAI_ROUTES) app.route({ method: [...METHODS], url, handler: async (_req, reply) => send(reply, 'unsupported_endpoint') });
  const allowOnly = (url: string, allowed: ReadonlyArray<(typeof METHODS)[number]>): void => {
    const others = METHODS.filter((x) => !allowed.includes(x));
    if (others.length > 0) app.route({ method: others, url, handler: async (_req, reply) => send(reply, 'method_not_allowed', null, { allow: allowed.join(', ') }) });
  };
  allowOnly('/v1/models', ['GET']);
  allowOnly('/v1/models/:model', ['GET']);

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

  /** the caller's own stored response; unstored runs can't be retrieved (OpenAI: `store` is for later retrieval) */
  const ownResponse = async (req: FastifyRequest, id: string): Promise<RunRow | null> => {
    if (!RUN_ID_RE.test(id) || o.store === undefined) return null;
    const row = await o.store.getRun(id);
    return row !== null && row.stored && row.caller === callerOf(req).id ? row : null;
  };
  const view = (row: RunRow): Record<string, unknown> => responseObject(row, { answer: m.liveAnswer(row.id), previousResponseId: row.previousResponseId });

  /** `previous_response_id`: the caller's own stored response. Its conversation goes on when it is that conversation's
   *  latest response and this one is stored; otherwise (an older response: a fork, as OpenAI allows branching from any
   *  response; or a `store: false` request) the messages up to it become this run's history, in a new conversation or
   *  in memory only. Null when there is no such response. */
  const continuation = async (req: FastifyRequest, id: string, stored: boolean): Promise<{ sessionId?: string; history: Array<{ role: 'user' | 'assistant'; content: string }> } | null> => {
    const prev = await ownResponse(req, id);
    if (prev === null || prev.sessionId === null || prev.inputMessageId === null || o.sessions === undefined) return null;
    const msgs = (await o.sessions.sessionMessages(prev.sessionId)).filter((x) => (x.role === 'user' || x.role === 'assistant') && x.content !== null);
    const at = msgs.findIndex((x) => x.id === prev.inputMessageId);
    if (at < 0) return null;
    const end = msgs[at + 1]?.role === 'assistant' ? at + 1 : at;
    if (stored && end === msgs.length - 1) return { sessionId: prev.sessionId, history: [] };
    return { history: msgs.slice(0, end + 1).map((x) => ({ role: x.role as 'user' | 'assistant', content: x.content! })) };
  };

  // ---- conversations: thin aliases of sessions (plan §6.3)
  const SESSION_ID_RE = /^sess_[0-9a-z]{26}$/;
  const ownConversation = async (req: FastifyRequest, id: string) => {
    if (!SESSION_ID_RE.test(id) || o.sessions === undefined) return null;
    const s = await o.sessions.getSession(id);
    return s !== null && s.user_id === callerOf(req).id && s.status !== 'ended' ? s : null;
  };
  const conversationObject = (s: { id: string; created_at: number }, metadata: Record<string, string>) => ({ id: s.id, object: 'conversation', created_at: Math.floor(s.created_at / 1_000), metadata });
  const CONVERSATION_KEYS = new Set(['items', 'metadata']);
  /** conversation items as given (create, items create): up to 20 messages of text */
  const parseItems = (raw: unknown): Array<{ role: 'user' | 'assistant'; text: string }> | 'items' | 'unsupported' => {
    if (!Array.isArray(raw) || raw.length > 20) return 'items';
    const items: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    for (const it of raw) {
      const x = it as Record<string, unknown> | null;
      if (x === null || typeof x !== 'object' || (x['type'] !== undefined && x['type'] !== 'message')) return 'unsupported';
      if (x['role'] !== 'user' && x['role'] !== 'assistant') return 'unsupported';
      const parts = partsOf(x['content']);
      if (!parts.ok || parts.images.length > 0) return 'unsupported';
      items.push({ role: x['role'], text: parts.text });
    }
    return items;
  };
  const itemOf = (x: { id: string; role: string; content: string | null }) => ({
    type: 'message', id: x.id, status: 'completed', role: x.role,
    content: [x.role === 'user' ? { type: 'input_text', text: x.content } : { type: 'output_text', text: x.content, annotations: [], logprobs: [] }],
  });
  const transcript = async (id: string) => (await o.sessions!.sessionMessages(id)).filter((x) => (x.role === 'user' || x.role === 'assistant') && x.content !== null);

  app.post('/v1/conversations', async (req, reply) => {
    const body = (req.body ?? {}) as unknown;
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return send(reply, 'invalid_request', 'body');
    const b = body as Record<string, unknown>;
    for (const k of Object.keys(b)) if (!CONVERSATION_KEYS.has(k)) return send(reply, 'unknown_parameter', k);
    // metadata as OpenAI keeps it (16 pairs, key ≤ 64, value ≤ 512), on serve's own sessions index
    const meta = b['metadata'] ?? {};
    if (!isMetadata(meta)) return send(reply, 'invalid_request', 'metadata');
    const items = parseItems(b['items'] ?? []);
    if (items === 'items') return send(reply, 'invalid_request', 'items');
    if (items === 'unsupported') return send(reply, 'unsupported_input', 'items');
    if (o.sessions === undefined || o.store === undefined) return send(reply, 'server_error');
    const caller = callerOf(req).id;
    const s = await o.sessions.createSession({ id: newId('sess'), user_id: caller, title: null });
    await o.store.recordSession({ id: s.id, caller, agent: '', createdAt: s.created_at, metadata: meta });
    for (const it of items) await o.sessions.appendMessage({ session_id: s.id, role: it.role, content: it.text, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
    return reply.send(conversationObject(s, meta));
  });

  app.post<{ Params: { id: string } }>('/v1/conversations/:id', async (req, reply) => {
    const s = await ownConversation(req, req.params.id);
    if (s === null) return send(reply, 'conversation_not_found');
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b === null || typeof b !== 'object' || Array.isArray(b)) return send(reply, 'invalid_request', 'body');
    for (const k of Object.keys(b)) if (k !== 'metadata') return send(reply, 'unknown_parameter', k);
    // OpenAI's update replaces the metadata whole; null clears it
    const meta = b['metadata'] === null ? {} : b['metadata'];
    if (!isMetadata(meta)) return send(reply, 'invalid_request', 'metadata');
    if (!(await o.store!.setSessionMetadata(s.id, meta))) await o.store!.recordSession({ id: s.id, caller: callerOf(req).id, agent: s.title ?? '', createdAt: s.created_at, metadata: meta });
    return reply.send(conversationObject(s, meta));
  });

  app.get<{ Params: { id: string } }>('/v1/conversations/:id', async (req, reply) => {
    const s = await ownConversation(req, req.params.id);
    if (s === null) return send(reply, 'conversation_not_found');
    return reply.header('cache-control', 'no-store').send(conversationObject(s, (await o.store?.sessionMetadata(s.id)) ?? {}));
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string; order?: string; after?: string } }>('/v1/conversations/:id/items', async (req, reply) => {
    const s = await ownConversation(req, req.params.id);
    if (s === null) return send(reply, 'conversation_not_found');
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return send(reply, 'invalid_request', 'limit');
    const order = req.query.order ?? 'desc';
    if (order !== 'asc' && order !== 'desc') return send(reply, 'invalid_request', 'order');
    const msgs = await transcript(s.id);
    if (order === 'desc') msgs.reverse();
    let from = 0;
    if (req.query.after !== undefined) {
      const at = msgs.findIndex((x) => x.id === req.query.after);
      if (at < 0) return send(reply, 'invalid_request', 'after');
      from = at + 1;
    }
    const page = msgs.slice(from, from + limit);
    const data = page.map(itemOf);
    return reply.header('cache-control', 'no-store').send({ object: 'list', data, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null, has_more: from + limit < msgs.length });
  });

  // review M6: the rest of OpenAI's conversation routes
  app.delete<{ Params: { id: string } }>('/v1/conversations/:id', async (req, reply) => {
    const s = await ownConversation(req, req.params.id);
    if (s === null) return send(reply, 'conversation_not_found');
    const r = await m.deleteSessionNow(s.id);
    if (r === 'busy') return send(reply, 'conversation_locked');
    if (r === 'unsupported') return send(reply, 'unsupported_endpoint');
    return reply.send({ id: s.id, object: 'conversation.deleted', deleted: true });
  });
  app.post<{ Params: { id: string } }>('/v1/conversations/:id/items', async (req, reply) => {
    // an item create writes to the store like a run does: it takes a token from the caller's run-rate bucket (D15 has
    // no separate write bucket), before any store work, one per request (up to 20 items each)
    const rate = limits.takeRun(callerOf(req).id, req.principal?.limits);
    if (!rate.ok) return refuse(reply, rate);
    const s = await ownConversation(req, req.params.id);
    if (s === null) return send(reply, 'conversation_not_found');
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b === null || typeof b !== 'object' || Array.isArray(b)) return send(reply, 'invalid_request', 'body');
    for (const k of Object.keys(b)) if (k !== 'items') return send(reply, 'unknown_parameter', k);
    const items = parseItems(b['items']);
    if (items === 'items' || (Array.isArray(items) && items.length === 0)) return send(reply, 'invalid_request', 'items');
    if (items === 'unsupported') return send(reply, 'unsupported_input', 'items');
    // a response in progress owns the transcript's next turn: items wait for it
    if (m.isSessionBusy(s.id)) return send(reply, 'conversation_locked');
    const data = [];
    for (const it of items) {
      const msg = await o.sessions!.appendMessage({ session_id: s.id, role: it.role, content: it.text, tool_calls_json: null, tool_results_json: null, tokens_in: 0, tokens_out: 0 });
      data.push(itemOf({ id: msg.id, role: it.role, content: it.text }));
    }
    await o.store!.touchSession(s.id, Date.now());
    return reply.send({ object: 'list', data, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null, has_more: false });
  });
  app.get<{ Params: { id: string; item: string } }>('/v1/conversations/:id/items/:item', async (req, reply) => {
    const s = await ownConversation(req, req.params.id);
    if (s === null) return send(reply, 'conversation_not_found');
    const x = (await transcript(s.id)).find((y) => y.id === req.params.item);
    if (x === undefined) return send(reply, 'not_found');
    return reply.header('cache-control', 'no-store').send(itemOf(x));
  });
  // an item can't be deleted: a run's input message is what resume reads (review H1), so the transcript only grows
  allowOnly('/v1/conversations', ['POST']);
  allowOnly('/v1/conversations/:id', ['GET', 'POST', 'DELETE']);
  allowOnly('/v1/conversations/:id/items', ['GET', 'POST']);
  allowOnly('/v1/conversations/:id/items/:item', ['GET']);

  app.delete<{ Params: { id: string } }>('/v1/responses/:id', async (req, reply) => {
    const row = await ownResponse(req, req.params.id);
    if (row === null) return send(reply, 'not_found');
    const r = await m.deleteRun(row.id);
    if (r === 'open') return send(reply, 'response_in_progress');
    if (r === 'not_found') return send(reply, 'not_found');
    return reply.send({ id: row.id, object: 'response.deleted', deleted: true });
  });
  allowOnly('/v1/responses', ['POST']);
  allowOnly('/v1/responses/:id', ['GET', 'DELETE']);
  allowOnly('/v1/responses/:id/cancel', ['POST']);

  app.get<{ Params: { id: string }; Querystring: { stream?: string; starting_after?: string } }>('/v1/responses/:id', async (req, reply) => {
    const row = await ownResponse(req, req.params.id);
    if (row === null) return send(reply, 'not_found');
    if (req.query.stream !== 'true') return reply.header('cache-control', 'no-store').send(view(row));
    // only a response created with background + stream streams again (OpenAI: "You can't stream a response later if it
    // was created without streaming"; resume by starting_after is documented for background responses): its events are
    // numbered from its stored rows, the same on every read
    if (row.mode !== 'background' || !row.resumableStream) return send(reply, 'invalid_request', 'stream');
    const sa = req.query.starting_after;
    if (sa !== undefined && !/^\d{1,9}$/.test(sa)) return send(reply, 'invalid_request', 'starting_after');
    const slot = limits.acquireStream(callerOf(req).id, row.id);
    if (!slot.ok) return refuse(reply, slot);
    req.holding = true;
    return storedStream(req, reply, row.id, sa === undefined ? -1 : Number(sa), slot.release);
  });

  app.post<{ Params: { id: string } }>('/v1/responses/:id/cancel', async (req, reply) => {
    const row = await ownResponse(req, req.params.id);
    if (row === null) return send(reply, 'not_found');
    // an ended response can't be cancelled (an interrupted one can: it is not terminal, B-5)
    if (row.status === 'succeeded' || row.status === 'failed' || row.status === 'cancelled') return send(reply, 'response_finished');
    const c = await m.cancel(row.id);
    if (c === 'not_found') return send(reply, 'not_found');
    if (c === 'finished') return send(reply, 'response_finished');
    if (c === 'cancelling') await m.waitFor(row.id, 5_000);
    return reply.send(view((await o.store!.getRun(row.id)) ?? row));
  });

  app.post('/v1/responses', async (req, reply) => {
    const parsed = parseResponsesRequest(req.body, o.def);
    if (!parsed.ok) return send(reply, parsed.code, parsed.param, {}, parsed.value);
    const r = parsed.request;
    // the next steps (continuity, background streams: chunk C): refused until they land, never ignored
    const idem = req.headers['idempotency-key'];
    if (idem !== undefined && (typeof idem !== 'string' || !IDEMPOTENCY_KEY_RE.test(idem))) return send(reply, 'invalid_request', 'Idempotency-Key');
    if (draining()) return refuseDraining(reply);
    // limits first, in the native creates' order, before any store work
    const caller = callerOf(req);
    const over = limits.checkBudget(req.principal);
    if (over) return refuse(reply, over);
    const rate = limits.takeRun(caller.id, req.principal?.limits);
    if (!rate.ok) return refuse(reply, rate);
    const slot = limits.acquireRun(caller.id, req.principal?.limits);
    if (!slot.ok) return refuse(reply, slot);
    limits.rememberToken(caller.id, bearerOf(req.headers.authorization));
    // a stream counts against the caller's streams (like a native stream), a plain create against its waiters
    const hold: Slot = r.background && !r.stream ? { ok: true, release: () => {} } : r.stream ? limits.acquireStream(caller.id, `responses:${String(req.id)}`) : limits.acquireWaiter(caller.id);
    if (!hold.ok) { slot.release(); return refuse(reply, hold); }
    let started = false;
    let streaming = false;
    req.holding = !r.background || r.stream;
    if (!r.background && !r.stream) {
      // the hold lasts up to holdMax: keep the socket's idle timer above it and the path alive (p8)
      req.raw.socket.setTimeout(holdMax + 10_000);
      req.raw.socket.setKeepAlive(true, 30_000);
    }
    const keyless = typeof idem !== 'string';
    let cont: Awaited<ReturnType<typeof continuation>> = { history: [] };
    if (r.conversation !== undefined) {
      // the caller's own conversation (a session); a store: false request reads its history without writing to it
      if ((await ownConversation(req, r.conversation)) === null) { slot.release(); hold.release(); return send(reply, 'conversation_not_found', 'conversation'); }
      cont = { sessionId: r.conversation, history: [] };
    }
    if (r.previousResponseId !== undefined) {
      cont = await continuation(req, r.previousResponseId, r.store);
      if (cont === null) { slot.release(); hold.release(); return send(reply, 'previous_response_not_found', 'previous_response_id'); }
    }
    const history = [...cont.history, ...r.history];
    try {
      const res = await m.start({
        caller, agent: r.agent, input: r.input, mode: r.background ? 'background' : r.stream ? 'stream' : 'wait', stored: r.store,
        ...(r.metadata ? { metadata: r.metadata } : {}),
        ...(!keyless ? { idempotency: { key: idem, bodySha256: canonicalSha256({ route: 'responses', body: req.body }) } } : {}),
        ...(!r.background && !r.stream ? { wallCapMs: holdMax } : {}),
        ...(history.length > 0 ? { history } : {}),
        ...(cont.sessionId !== undefined ? { sessionId: cont.sessionId } : {}),
        ...(r.previousResponseId !== undefined ? { previousResponseId: r.previousResponseId } : {}),
        ...(r.background && r.stream ? { resumableStream: true } : {}),
        ...(r.instructions !== undefined ? { instructions: r.instructions } : {}),
        ...(r.params !== undefined ? { params: r.params } : {}),
        ...(r.images !== undefined ? { images: r.images } : {}),
      });
      if (res.kind === 'mismatch') return send(reply, 'idempotency_mismatch');
      if (res.kind === 'session_busy') return send(reply, 'conversation_locked');
      if (res.kind === 'unknown_agent') return send(reply, 'model_not_found', 'model');
      if (res.kind === 'session_not_found') return send(reply, 'conversation_not_found', 'conversation');
      if (res.kind === 'agent_unavailable') return send(reply, 'model_unavailable', null, { 'retry-after': '5' });
      if (res.kind === 'images_refused') return send(reply, 'image_input_unsupported', r.imagesAt ?? 'input');
      if (res.kind === 'models_cooling') return send(reply, 'image_models_unavailable', null, { 'retry-after': String(res.retryAfterS) });
      if (res.kind === 'image_detail_refused') return send(reply, 'unsupported_parameter', r.detailAt ?? 'input');
      if (res.kind === 'param_refused') {
        // the provider's names back to the caller's (max_tokens is max_output_tokens here)
        const param = res.key === 'max_tokens' ? 'max_output_tokens' : res.key;
        if (res.problem === 'unsupported') return send(reply, 'unsupported_parameter', param);
        const refused = rangeRefusal(param, res.integer ? 'integer' : 'decimal', res.problem === 'below' ? -Infinity : Infinity, res.problem === 'below' ? res.limit : undefined, res.problem === 'above' ? res.limit : undefined);
        return refused !== null && !refused.ok ? send(reply, refused.code, param, {}, refused.value) : send(reply, 'invalid_request', param);
      }
      if (res.kind !== 'started' && res.kind !== 'attached') return send(reply, 'server_error');
      if (res.kind === 'started') {
        started = true;
        void m.waitFor(res.run.id, 2 ** 31 - 1).then(slot.release, slot.release);
      }
      // review M5: an unstored answer lives in this process only; once it is gone a replay says so (never a completed
      // Response with no output)
      if (res.kind === 'attached' && !res.run.stored && !m.isHeld(res.run.id)) return send(reply, 'idempotency_answer_unavailable');
      const run = res.run;
      const answerOf = (row: typeof run) => responseObject(row, { answer: m.liveAnswer(run.id), applied: m.liveApplied(run.id), previousResponseId: r.previousResponseId ?? null, ...(!r.store && r.metadata ? { metadata: r.metadata } : {}) });
      if (r.background && r.stream) {
        streaming = true;
        return storedStream(req, reply, run.id, -1, hold.release);
      }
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

  /** a background response's events from its stored rows (see stream.ts): the same numbering on every read; follows a
   *  live run row by row (woken by each stored-row boundary) to its end */
  function storedStream(req: FastifyRequest, reply: FastifyReply, runId: string, after: number, release: () => void): FastifyReply {
    const s = openSse(req, reply, { headers: { 'x-request-id': String(req.id) } });
    const w = new ResponseEventWriter((type, data) => { s.send(type, data); }, runId, after);
    let kicked = false;
    let kick: (() => void) | null = null;
    const wake = (): void => { kicked = true; const k = kick; kick = null; k?.(); };
    let endSeen = false;
    const unsub = m.subscribe(runId, Number.MAX_SAFE_INTEGER, (msg) => {
      if (msg.kind === 'end') { endSeen = true; wake(); } else if (msg.kind === 'boundary') wake();
    });
    s.onClose(() => { release(); unsub?.(); wake(); });
    void (async () => {
      const first = await o.store!.getRun(runId);
      if (first === null) { s.end(); return; }
      w.start({ ...view(first), status: 'in_progress', output: [] });
      let cursor = 0;
      for (;;) {
        kicked = false;
        // ended: no live record here (long done, or never ran here), or its end message came (rows are final then)
        const finishing = unsub === null || endSeen;
        // a row's boundary comes when it closes, before its write lands: read once the writes so far are in
        await m.storedThrough(runId);
        for (;;) {
          const rows = await o.store!.readEvents(runId, cursor, 500);
          for (const e of rows) {
            if (e.type === 'text.delta') w.delta(String((e.data as { delta?: unknown }).delta ?? ''));
            cursor = e.seq;
            if (s.backlogged()) await s.drained();
            if (s.closed) return;
          }
          if (rows.length < 500) break;
        }
        if (finishing) {
          const row = (await o.store!.getRun(runId)) ?? first;
          if (w.end(view(row))) s.end();
          return;
        }
        if (!kicked) await new Promise<void>((r) => { kick = r; });
        if (s.closed) return;
      }
    })().catch(() => { if (!s.closed) s.end(); });
    return reply;
  }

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
